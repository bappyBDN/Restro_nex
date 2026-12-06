"""Orders (staff side), kitchen display and closed-loop service tasks."""
from datetime import timedelta

from fastapi import APIRouter, Depends, Header, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import Actor, ApiError, approve_with_pin, audit, get_owned, require, require_any
from app.core.utils import business_day, day_bounds, now_utc, taka
from app.models import (
    Customer, DiningTable, Order, OrderEvent, OrderItem, OrderItemModifier, ServiceTask, StaffUser, Station, TableSession,
    TaskEvent,
)
from app.services import orders as order_svc, tasks as task_svc
from app.services.pricing import calc_bill
from . import floor as floor_router
from .floor import active_session, open_session
from app.services.alerts import CATEGORY

GUEST_REQUESTS = frozenset(CATEGORY)  # guest-raised requests any waiter may pick up

router = APIRouter(tags=["orders"])


class LineIn(BaseModel):
    menu_item_id: str
    variant_id: str | None = None
    option_ids: list[str] = []
    qty: int = Field(default=1, ge=1, le=99)
    note: str | None = Field(default=None, max_length=200)


class OrderIn(BaseModel):
    channel: str = "POS"
    table_id: str | None = None
    lines: list[LineIn]
    note: str | None = Field(default=None, max_length=500)
    external_ref: str | None = Field(default=None, max_length=60)
    guest_label: str | None = Field(default=None, max_length=60)
    customer_id: str | None = None


def order_view(db: Session, o: Order, with_items: bool = True, branch=None) -> dict:
    d = {"id": o.id, "public_no": o.public_no, "channel": o.channel, "status": o.status, "is_paid": o.is_paid,
         "note": o.note, "external_ref": o.external_ref, "guest_label": o.guest_label,
         "created_at": o.created_at.isoformat(), "subtotal_paisa": o.subtotal_paisa,
         "table": order_svc.table_label(db, o), "table_session_id": o.table_session_id}
    if branch is not None:
        d["total_paisa"] = calc_bill(o.subtotal_paisa, 0, branch.service_charge_bp, branch.vat_rate_bp)["total"] if o.subtotal_paisa else 0
    if with_items:
        items = db.scalars(select(OrderItem).where(OrderItem.order_id == o.id).order_by(OrderItem.placed_at)).all()
        d["items"] = [{"id": i.id, "name": i.item_name, "name_bn": i.item_name_bn, "detail": i.variant_name, "qty": i.qty,
                       "unit_price_paisa": i.unit_price_paisa, "status": i.status, "note": i.note,
                       "station_id": i.station_id, "due_at": i.due_at.isoformat() if i.due_at else None,
                       "ready_at": i.ready_at.isoformat() if i.ready_at else None,
                       "cancel_reason": i.cancel_reason} for i in items]
    return d


@router.post("/orders")
def place(body: OrderIn, idempotency_key: str = Header(alias="Idempotency-Key"),
          actor: Actor = Depends(require("pos.use")), db: Session = Depends(get_db)):
    channel = body.channel.upper()
    ts = None
    if channel == "POS":
        if not body.table_id:
            raise ApiError(400, "VALIDATION_FAILED", "Choose a table for a dine-in order")
        table = get_owned(db, DiningTable, body.table_id, actor.tenant_id, "Table")
        ts = active_session(db, table.id)
        if ts and ts.state in ("SETTLED", "CLEANING"):
            raise ApiError(409, "TABLE_SESSION_INACTIVE", f"{table.code} is settled — free it first, then reopen")
        if not ts:
            ts = open_session(db, actor.branch, actor.tenant_id, table, 2, actor.user.id)
    elif channel == "DELIVERY" and not (body.external_ref or "").strip():
        raise ApiError(400, "VALIDATION_FAILED", "Enter the delivery-app order reference (prevents duplicates on import)")
    customer_id = None
    if body.customer_id:
        customer_id = get_owned(db, Customer, body.customer_id, actor.tenant_id, "Customer").id
    order, replay = order_svc.place_order(
        db, tenant_id=actor.tenant_id, branch=actor.branch, channel=channel, lines=[l.model_dump() for l in body.lines],
        idempotency_key=idempotency_key, table_session=ts, actor_id=actor.user.id, note=body.note,
        external_ref=body.external_ref, guest_label=body.guest_label, customer_id=customer_id)
    db.commit()
    return {"replayed": replay, "order": order_view(db, order, branch=actor.branch)}


STATUS_FILTER = {"new": ("PLACED",), "preparing": ("IN_PROGRESS",), "ready": ("PARTIALLY_READY",),
                 "completed": ("FULFILLED", "CLOSED"), "cancelled": ("CANCELLED",)}


@router.get("/orders")
def list_orders(scope: str = Query("active"), q: str | None = None, status: str | None = None, limit: int = Query(100, le=300),
                actor: Actor = Depends(require("orders.view")), db: Session = Depends(get_db)):
    qry = select(Order).where(Order.tenant_id == actor.tenant_id, Order.branch_id == actor.branch_id)
    if scope == "active":
        qry = qry.where(Order.status.notin_(("CLOSED", "CANCELLED")))
    elif scope == "today":
        s, e = day_bounds(business_day())
        qry = qry.where(Order.created_at >= s, Order.created_at < e)
    if status in STATUS_FILTER:
        qry = qry.where(Order.status.in_(STATUS_FILTER[status]))
    if q:
        qry = qry.where(Order.public_no.ilike(f"%{q.strip()}%") | Order.guest_label.ilike(f"%{q.strip()}%"))
    rows = db.scalars(qry.order_by(Order.created_at.desc()).limit(limit)).all()
    cids = [o.customer_id for o in rows if o.customer_id]
    cust = dict(db.execute(select(Customer.id, Customer.full_name).where(Customer.id.in_(cids))).all()) if cids else {}
    labels = table_labels(db, rows)
    items: dict = {}
    for i in db.scalars(select(OrderItem).where(OrderItem.order_id.in_([o.id for o in rows] or [None])).order_by(OrderItem.placed_at)).all():
        items.setdefault(i.order_id, []).append({"id": i.id, "name": i.item_name, "qty": i.qty, "status": i.status,
                                                 "unit_price_paisa": i.unit_price_paisa})
    b = actor.branch
    return [{"id": o.id, "public_no": o.public_no, "channel": o.channel, "status": o.status, "is_paid": o.is_paid,
             "guest_label": o.guest_label, "external_ref": o.external_ref, "created_at": o.created_at.isoformat(),
             "customer": cust.get(o.customer_id) or o.guest_label,
             "table": labels.get(o.id), "table_session_id": o.table_session_id, "subtotal_paisa": o.subtotal_paisa,
             "total_paisa": calc_bill(o.subtotal_paisa, 0, b.service_charge_bp, b.vat_rate_bp)["total"] if o.subtotal_paisa else 0,
             "items": items.get(o.id, [])} for o in rows]


@router.get("/orders/{order_id}")
def order_detail(order_id: str, actor: Actor = Depends(require("orders.view")), db: Session = Depends(get_db)):
    o = get_owned(db, Order, order_id, actor.tenant_id, "Order")
    d = order_view(db, o, branch=actor.branch)
    for it in d["items"]:
        it["modifiers"] = [{"group": m.group_name, "option": m.option_name, "price_delta_paisa": m.price_delta_paisa}
                           for m in db.scalars(select(OrderItemModifier).where(OrderItemModifier.order_item_id == it["id"])).all()]
    names = {u.id: u.full_name for u in db.scalars(select(StaffUser).where(StaffUser.tenant_id == actor.tenant_id)).all()}
    d["events"] = [{"type": e.event_type, "at": e.occurred_at.isoformat(), "actor": names.get(e.actor_id), "data": e.data}
                   for e in db.scalars(select(OrderEvent).where(OrderEvent.order_id == o.id).order_by(OrderEvent.occurred_at)).all()]
    return d


class TransitionIn(BaseModel):
    to: str


@router.post("/orders/{order_id}/items/{item_id}/transition")
def transition(order_id: str, item_id: str, body: TransitionIn,
               actor: Actor = Depends(require_any("kitchen.use", "tasks.use")), db: Session = Depends(get_db)):
    o = get_owned(db, Order, order_id, actor.tenant_id, "Order")
    item = get_owned(db, OrderItem, item_id, actor.tenant_id, "Item")
    if item.order_id != o.id:
        raise ApiError(404, "NOT_FOUND", "Item not found")
    to = body.to.upper()
    if to in ("PREPARING", "READY") and not actor.can("kitchen.use"):
        raise ApiError(403, "PERMISSION_DENIED", "Only the kitchen can start or finish cooking")
    order_svc.transition_item(db, o, item, to, actor.user.id)
    db.commit()
    return {"ok": True, "order_status": o.status}


class CancelIn(BaseModel):
    reason: str = Field(min_length=2, max_length=200)
    approver_pin: str | None = None


@router.post("/orders/{order_id}/items/{item_id}/cancel")
def cancel(order_id: str, item_id: str, body: CancelIn, actor: Actor = Depends(require("orders.cancel")),
           db: Session = Depends(get_db)):
    o = get_owned(db, Order, order_id, actor.tenant_id, "Order")
    item = get_owned(db, OrderItem, item_id, actor.tenant_id, "Item")
    if item.order_id != o.id:
        raise ApiError(404, "NOT_FOUND", "Item not found")
    approver = None
    if item.status in ("PREPARING", "READY"):
        approver = approve_with_pin(db, actor, body.approver_pin, "orders.cancel_started")
    waste = order_svc.cancel_item(db, o, item, body.reason, actor.user.id, approver.id if approver else None)
    audit(db, actor.tenant_id, actor.user, "order.item.void",
          f"Voided {item.qty}× {item.item_name} on {o.public_no}: {body.reason}" + (f" · waste {taka(waste)}" if waste else "")
          + (f" · approved by {approver.full_name}" if approver and approver.id != actor.user.id else ""), "order_item", item.id)
    db.commit()
    return {"ok": True, "waste_paisa": waste}


# ---------------- kitchen display ----------------
@router.get("/kitchen")
def kitchen(station_id: str | None = None, actor: Actor = Depends(require("kitchen.use")), db: Session = Depends(get_db)):
    stations = db.scalars(select(Station).where(Station.branch_id == actor.branch_id, Station.is_active.is_(True)).order_by(Station.sort)).all()
    since = now_utc() - timedelta(hours=18)
    rows = db.execute(
        select(OrderItem, Order).join(Order, Order.id == OrderItem.order_id)
        .where(Order.tenant_id == actor.tenant_id, Order.branch_id == actor.branch_id, OrderItem.placed_at > since,
               OrderItem.status.in_(("PLACED", "PREPARING", "READY")))
        .order_by(OrderItem.due_at)).all()
    tables = {}
    mods: dict = {}
    item_ids = [i.id for i, _ in rows]
    if item_ids:
        for m in db.scalars(select(OrderItemModifier).where(OrderItemModifier.order_item_id.in_(item_ids))).all():
            mods.setdefault(m.order_item_id, []).append(m.option_name)
    run_tasks = {}
    if item_ids:
        from app.models import ServiceTaskItem
        for link, task in db.execute(select(ServiceTaskItem, ServiceTask).join(ServiceTask, ServiceTask.id == ServiceTaskItem.task_id)
                                     .where(ServiceTaskItem.order_item_id.in_(item_ids))).all():
            run_tasks[link.order_item_id] = task
    names = {u.id: u.full_name for u in db.scalars(select(StaffUser).where(StaffUser.tenant_id == actor.tenant_id)).all()}
    tables = table_labels(db, list({o.id: o for _, o in rows}.values()))

    def tlabel(o: Order):
        return tables.get(o.id)

    cols = []
    ready = []
    for st in stations:
        if station_id and str(st.id) != station_id:
            continue
        tickets: dict = {}
        active = 0
        for i, o in rows:
            if i.station_id != st.id:
                continue
            if i.status == "READY":
                continue
            active += 1
            t = tickets.setdefault(o.id, {"order_id": o.id, "public_no": o.public_no, "channel": o.channel,
                                          "table": tlabel(o), "placed_at": o.created_at.isoformat(), "note": o.note,
                                          "items": []})
            t["items"].append({"id": i.id, "name": i.item_name, "name_bn": i.item_name_bn, "detail": i.variant_name,
                               "qty": i.qty, "note": i.note, "status": i.status, "due_at": i.due_at.isoformat() if i.due_at else None})
        cols.append({"id": st.id, "name": st.name, "capacity": st.capacity, "active": active,
                     "ready": sum(1 for i, _ in rows if i.station_id == st.id and i.status == "READY"),
                     "tickets": sorted(tickets.values(), key=lambda t: min(x["due_at"] or "" for x in t["items"]))})
    for i, o in rows:
        if i.status == "READY":
            task = run_tasks.get(i.id)
            ready.append({"item_id": i.id, "order_id": o.id, "name": i.item_name, "qty": i.qty, "public_no": o.public_no,
                          "table": tlabel(o), "channel": o.channel, "ready_at": i.ready_at.isoformat() if i.ready_at else None,
                          "runner": names.get(task.assignee_id) if task else None, "task_state": task.state if task else None})
    tickets: dict = {}
    for i, o in rows:
        if station_id and str(i.station_id) != station_id:
            continue
        if i.station_id is None:
            continue
        t = tickets.setdefault(o.id, {"order_id": o.id, "public_no": o.public_no, "channel": o.channel, "table": tlabel(o),
                                      "guest_label": o.guest_label, "placed_at": o.created_at.isoformat(), "note": o.note, "items": []})
        task = run_tasks.get(i.id)
        t["items"].append({"id": i.id, "name": i.item_name, "name_bn": i.item_name_bn, "detail": i.variant_name, "qty": i.qty,
                           "note": i.note, "status": i.status, "station_id": i.station_id,
                           "due_at": i.due_at.isoformat() if i.due_at else None,
                           "ready_at": i.ready_at.isoformat() if i.ready_at else None,
                           "runner": names.get(task.assignee_id) if task else None})
    for t in tickets.values():
        sts = {x["status"] for x in t["items"]}
        t["lane"] = "new" if sts == {"PLACED"} else "ready" if sts == {"READY"} else "preparing"
        t["due_at"] = min((x["due_at"] for x in t["items"] if x["due_at"]), default=None)
    return {"stations": cols, "ready": ready, "tickets": sorted(tickets.values(), key=lambda t: t["placed_at"]),
            "all_stations": [{"id": s.id, "name": s.name} for s in stations]}


# ---------------- service tasks ----------------
def task_view(db: Session, t: ServiceTask, names: dict) -> dict:
    table = db.get(DiningTable, t.table_id) if t.table_id else None
    items = task_svc.items_of(db, t.id)
    order = db.get(Order, t.order_id) if t.order_id else None
    hist = db.scalars(select(TaskEvent).where(TaskEvent.task_id == t.id).order_by(TaskEvent.at)).all()
    return {"id": t.id, "type": t.type, "state": t.state, "table": table.code if table else None, "table_id": t.table_id,
            "table_session_id": t.table_session_id, "order_no": order.public_no if order else None,
            "assignee_id": t.assignee_id, "assignee": names.get(t.assignee_id), "repeat_count": t.repeat_count,
            "note": t.note, "created_at": t.created_at.isoformat(),
            "ack_deadline_at": t.ack_deadline_at.isoformat() if t.ack_deadline_at else None,
            "items": [{"id": i.id, "name": i.item_name, "qty": i.qty, "status": i.status} for i in items],
            "history": [{"type": h.event_type, "at": h.at.isoformat(), "who": names.get(h.assignee_id) or names.get(h.actor_id),
                         "note": h.note} for h in hist]}


def tasks_view(db: Session, rows: list[ServiceTask], names: dict) -> list[dict]:
    """Batched version of task_view: a fixed number of queries for any number of tasks."""
    from app.models import ServiceTaskItem
    if not rows:
        return []
    ids = [t.id for t in rows]
    tables = {t.id: t.code for t in db.scalars(select(DiningTable).where(DiningTable.id.in_([r.table_id for r in rows if r.table_id] or [ids[0]]))).all()}
    orders_ = {o.id: o.public_no for o in db.scalars(select(Order).where(Order.id.in_([r.order_id for r in rows if r.order_id] or [ids[0]]))).all()}
    items: dict = {}
    for link, it in db.execute(select(ServiceTaskItem, OrderItem).join(OrderItem, OrderItem.id == ServiceTaskItem.order_item_id)
                               .where(ServiceTaskItem.task_id.in_(ids))).all():
        items.setdefault(link.task_id, []).append({"id": it.id, "name": it.item_name, "qty": it.qty, "status": it.status})
    hist: dict = {}
    for h in db.scalars(select(TaskEvent).where(TaskEvent.task_id.in_(ids)).order_by(TaskEvent.at)).all():
        hist.setdefault(h.task_id, []).append({"type": h.event_type, "at": h.at.isoformat(),
                                               "who": names.get(h.assignee_id) or names.get(h.actor_id), "note": h.note})
    return [{"id": t.id, "type": t.type, "state": t.state, "table": tables.get(t.table_id), "table_id": t.table_id, "table_session_id": t.table_session_id,
             "order_no": orders_.get(t.order_id), "assignee_id": t.assignee_id, "assignee": names.get(t.assignee_id),
             "repeat_count": t.repeat_count, "note": t.note, "created_at": t.created_at.isoformat(),
             "ack_deadline_at": t.ack_deadline_at.isoformat() if t.ack_deadline_at else None,
             "items": items.get(t.id, []), "history": hist.get(t.id, [])} for t in rows]


def table_labels(db: Session, orders: list[Order]) -> dict:
    sids = {o.table_session_id for o in orders if o.table_session_id}
    if not sids:
        return {}
    rows = db.execute(select(TableSession.id, DiningTable.code).join(DiningTable, DiningTable.id == TableSession.table_id)
                      .where(TableSession.id.in_(sids))).all()
    by_s = dict(rows)
    return {o.id: by_s.get(o.table_session_id) for o in orders}


@router.get("/tasks")
def list_tasks(mine: bool = False, actor: Actor = Depends(require("tasks.use")), db: Session = Depends(get_db)):
    q = select(ServiceTask).where(ServiceTask.tenant_id == actor.tenant_id, ServiceTask.branch_id == actor.branch_id,
                                  ServiceTask.state.in_(task_svc.OPEN_STATES))
    rows = db.scalars(q.order_by(ServiceTask.created_at)).all()
    if mine or not actor.can("tasks.manage"):
        # guest requests (waiter, water, cleaning, bill) are visible to every waiter — whoever is free can go;
        # internal tasks (food running) stay with their assignee
        rows = [t for t in rows if t.assignee_id in (actor.user.id, None) or (not mine and t.type in GUEST_REQUESTS)]
    names = {u.id: u.full_name for u in db.scalars(select(StaffUser).where(StaffUser.tenant_id == actor.tenant_id)).all()}
    recent = db.scalars(select(TaskEvent).where(TaskEvent.tenant_id == actor.tenant_id).order_by(TaskEvent.at.desc()).limit(12)).all()
    return {"tasks": tasks_view(db, rows, names),
            "recent_events": [{"type": e.event_type, "at": e.at.isoformat(), "note": e.note,
                               "who": names.get(e.assignee_id) or names.get(e.actor_id)} for e in recent]}


@router.post("/tasks/{task_id}/ack")
def ack(task_id: str, actor: Actor = Depends(require("tasks.use")), db: Session = Depends(get_db)):
    t = get_owned(db, ServiceTask, task_id, actor.tenant_id, "Task")
    if t.assignee_id not in (None, actor.user.id) and not actor.can("tasks.manage") and t.state != "ESCALATED"             and t.type not in GUEST_REQUESTS:
        raise ApiError(403, "PERMISSION_DENIED", "This task is assigned to someone else")
    task_svc.acknowledge(db, t, actor.user)  # takes ownership
    db.commit()
    return {"ok": True}


@router.post("/tasks/{task_id}/complete")
def complete(task_id: str, actor: Actor = Depends(require("tasks.use")), db: Session = Depends(get_db)):
    t = get_owned(db, ServiceTask, task_id, actor.tenant_id, "Task")
    if t.assignee_id not in (None, actor.user.id) and not actor.can("tasks.manage") and t.type not in GUEST_REQUESTS:
        raise ApiError(403, "PERMISSION_DENIED", "This task is assigned to someone else")
    freed = None
    if t.type == "CLEAN_TABLE" and t.table_session_id:
        # cleaning confirmed: once the bill is settled the table becomes free; mid-meal it just completes the task
        ts = db.get(TableSession, t.table_session_id)
        if ts and ts.state in ("SETTLED", "CLEANING"):
            t.assignee_id = actor.user.id
            task_svc.complete(db, t, actor.user)
            floor_router.free_table(db, actor, ts)
            freed = db.get(DiningTable, ts.table_id).code
    if t.type == "RUN_FOOD":
        order_svc.serve_task_items(db, t, actor.user.id)
    if t.type == "BILL_REQUEST" and t.table_session_id:
        ts = db.get(TableSession, t.table_session_id)
        if ts and ts.state in ("SEATED", "ACTIVE"):
            ts.state = "BILLING"
    if t.type in GUEST_REQUESTS:
        t.assignee_id = actor.user.id  # credit whoever actually went
    task_svc.complete(db, t, actor.user)
    db.commit()
    return {"ok": True, "freed_table": freed}


class ReassignIn(BaseModel):
    to_user_id: str | None = None


@router.post("/tasks/{task_id}/reassign")
def reassign(task_id: str, body: ReassignIn, actor: Actor = Depends(require("tasks.manage")), db: Session = Depends(get_db)):
    t = get_owned(db, ServiceTask, task_id, actor.tenant_id, "Task")
    to = get_owned(db, StaffUser, body.to_user_id, actor.tenant_id, "Staff") if body.to_user_id else None
    task_svc.reassign(db, t, to, actor.user.id)
    db.commit()
    return {"ok": True}


class RequestIn(BaseModel):
    table_id: str
    type: str = "CALL_WAITER"
    note: str | None = None


@router.post("/tasks")
def create_request(body: RequestIn, actor: Actor = Depends(require("tasks.use")), db: Session = Depends(get_db)):
    table = get_owned(db, DiningTable, body.table_id, actor.tenant_id, "Table")
    ts = active_session(db, table.id)
    t = task_svc.create_task(db, tenant_id=actor.tenant_id, branch=actor.branch, type_=body.type.upper(), table_session=ts,
                             table_id=table.id, note=body.note, actor_id=actor.user.id)
    db.commit()
    return {"id": t.id}


@router.post("/floor/sessions/{session_id}/request-bill")
def staff_request_bill(session_id: str, actor: Actor = Depends(require_any("billing.collect", "floor.manage")),
                       db: Session = Depends(get_db)):
    ts = get_owned(db, TableSession, session_id, actor.tenant_id, "Table session")
    if ts.state in ("SEATED", "ACTIVE"):
        ts.state = "BILLING"
        ts.version += 1
    db.commit()
    return {"ok": True}
