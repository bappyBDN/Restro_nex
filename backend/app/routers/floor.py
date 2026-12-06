"""Floor & tables (FR-025): table sessions are the single source of truth for table status."""
import uuid

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import get_db
from app.core.deps import Actor, ApiError, approve_with_pin, audit, get_owned, require, require_any
from app.core.security import new_opaque_token
from app.core.utils import now_utc, taka
from app.models import (
    DiningTable, FloorArea, GuestSession, Order, OrderItem, ServiceTask, StaffUser, TableSession,
)
from app.services.pricing import calc_bill

router = APIRouter(prefix="/floor", tags=["floor"])

STATUS = {"SEATED": "seated", "ACTIVE": "dining", "BILLING": "billing", "SETTLED": "cleaning", "CLEANING": "cleaning"}


def active_session(db: Session, table_id) -> TableSession | None:
    return db.scalars(select(TableSession).where(TableSession.table_id == table_id, TableSession.state != "CLOSED")).first()


def session_money(db: Session, ts: TableSession, branch) -> dict:
    orders = db.scalars(select(Order).where(Order.table_session_id == ts.id)).all()
    unpaid = [o for o in orders if not o.is_paid]
    items = db.scalars(select(OrderItem).where(OrderItem.order_id.in_([o.id for o in unpaid] or [uuid.uuid4()]))).all()
    live = [i for i in items if i.status != "CANCELLED"]
    sub = sum(i.unit_price_paisa * i.qty for i in live)
    bill = calc_bill(sub, 0, branch.service_charge_bp, branch.vat_rate_bp)
    pending = sum(1 for i in live if i.status not in ("SERVED", "COLLECTED"))
    return {"orders": len(orders), "unpaid_orders": len(unpaid), "bill_total_paisa": bill["total"] if sub else 0,
            "pending_items": pending, "all_paid": not unpaid}


def qr_url(t: DiningTable) -> str:
    return f"{settings.PUBLIC_APP_URL.rstrip('/')}/m/{t.qr_token}"


@router.get("")
def floor(actor: Actor = Depends(require_any("floor.view", "pos.use")), db: Session = Depends(get_db)):
    areas = db.scalars(select(FloorArea).where(FloorArea.branch_id == actor.branch_id).order_by(FloorArea.sort, FloorArea.name)).all()
    tables = db.scalars(select(DiningTable).where(DiningTable.branch_id == actor.branch_id, DiningTable.is_active.is_(True))
                        .order_by(DiningTable.sort, DiningTable.code)).all()
    # batched: 4 queries total regardless of table count (no N+1 over the WAN)
    sessions = {s.table_id: s for s in db.scalars(select(TableSession).where(
        TableSession.branch_id == actor.branch_id, TableSession.state != "CLOSED")).all()}
    sids = [s.id for s in sessions.values()] or [uuid.uuid4()]
    orders = db.scalars(select(Order).where(Order.table_session_id.in_(sids))).all()
    items = db.scalars(select(OrderItem).where(OrderItem.order_id.in_([o.id for o in orders if not o.is_paid] or [uuid.uuid4()]),
                                               OrderItem.status != "CANCELLED")).all()
    task_counts = dict(db.execute(select(ServiceTask.table_session_id, func.count()).where(
        ServiceTask.table_session_id.in_(sids), ServiceTask.state.notin_(("COMPLETED", "CANCELLED")))
        .group_by(ServiceTask.table_session_id)).all())
    order_session = {o.id: o.table_session_id for o in orders}
    out = []
    for t in tables:
        ts = sessions.get(t.id)
        row = {"id": t.id, "code": t.code, "capacity": t.capacity, "area_id": t.area_id, "qr_url": qr_url(t),
               "status": STATUS.get(ts.state, "free") if ts else "free", "session": None}
        if ts:
            s_orders = [o for o in orders if o.table_session_id == ts.id]
            unpaid = [o for o in s_orders if not o.is_paid]
            live = [i for i in items if order_session.get(i.order_id) == ts.id]
            sub = sum(i.unit_price_paisa * i.qty for i in live)
            row["session"] = {"id": ts.id, "state": ts.state, "guests": ts.guests, "opened_at": ts.opened_at.isoformat(),
                              "opened_via": ts.opened_via, "open_tasks": int(task_counts.get(ts.id, 0)),
                              "orders": len(s_orders), "unpaid_orders": len(unpaid), "all_paid": not unpaid,
                              "bill_total_paisa": calc_bill(sub, 0, actor.branch.service_charge_bp, actor.branch.vat_rate_bp)["total"] if sub else 0,
                              "pending_items": sum(1 for i in live if i.status not in ("SERVED", "COLLECTED"))}
        out.append(row)
    return {"areas": [{"id": a.id, "name": a.name} for a in areas], "tables": out}


@router.get("/sessions/{session_id}")
def session_detail(session_id: str, actor: Actor = Depends(require_any("floor.view", "pos.use")), db: Session = Depends(get_db)):
    ts = get_owned(db, TableSession, session_id, actor.tenant_id, "Table session")
    t = db.get(DiningTable, ts.table_id)
    orders = db.scalars(select(Order).where(Order.table_session_id == ts.id).order_by(Order.created_at)).all()
    res = []
    for o in orders:
        items = db.scalars(select(OrderItem).where(OrderItem.order_id == o.id).order_by(OrderItem.placed_at)).all()
        res.append({"id": o.id, "public_no": o.public_no, "channel": o.channel, "status": o.status, "is_paid": o.is_paid,
                    "created_at": o.created_at.isoformat(),
                    "items": [{"id": i.id, "name": i.item_name, "detail": i.variant_name, "qty": i.qty, "status": i.status,
                               "note": i.note, "line_total_paisa": i.unit_price_paisa * i.qty} for i in items]})
    guests = db.scalar(select(func.count()).select_from(GuestSession).where(GuestSession.table_session_id == ts.id)) or 0
    return {"id": ts.id, "table": {"id": t.id, "code": t.code, "capacity": t.capacity}, "state": ts.state,
            "guests": ts.guests, "opened_at": ts.opened_at.isoformat(), "qr_devices": guests, "orders": res,
            **session_money(db, ts, actor.branch)}


class OpenIn(BaseModel):
    guests: int = Field(default=2, ge=1, le=50)


def open_session(db: Session, actor_branch, tenant_id, table: DiningTable, guests: int, opened_by=None, via="STAFF") -> TableSession:
    if active_session(db, table.id):
        raise ApiError(409, "TABLE_OCCUPIED", f"Table {table.code} is already open")
    ts = TableSession(tenant_id=tenant_id, branch_id=actor_branch.id, table_id=table.id, guests=guests,
                      opened_by=opened_by, opened_via=via, state="SEATED")
    db.add(ts)
    try:
        db.flush()  # partial unique index stops two hosts seating the same table (FR-029)
    except IntegrityError:
        db.rollback()
        raise ApiError(409, "TABLE_OCCUPIED", f"Table {table.code} was just opened by someone else")
    return ts


@router.post("/tables/{table_id}/open")
def open_table(table_id: str, body: OpenIn, actor: Actor = Depends(require("floor.manage")), db: Session = Depends(get_db)):
    t = get_owned(db, DiningTable, table_id, actor.tenant_id, "Table")
    db.scalars(select(DiningTable).where(DiningTable.id == t.id).with_for_update()).one()
    ts = open_session(db, actor.branch, actor.tenant_id, t, body.guests, actor.user.id)
    audit(db, actor.tenant_id, actor.user, "table.open", f"{t.code} seated · {body.guests} guests", "table_session", ts.id)
    db.commit()
    return {"session_id": ts.id}


def _revoke_guests(db: Session, ts: TableSession):
    for g in db.scalars(select(GuestSession).where(GuestSession.table_session_id == ts.id, GuestSession.revoked_at.is_(None))).all():
        g.revoked_at = now_utc()


class CloseIn(BaseModel):
    reason: str | None = None
    approver_pin: str | None = None


def free_table(db: Session, actor: Actor, ts: TableSession, reason: str | None = None) -> None:
    """Table cleaned: close its session so it shows as free, revoke guest access, cancel leftover tasks."""
    t = db.get(DiningTable, ts.table_id)
    ts.state, ts.closed_at, ts.closed_by, ts.close_reason = "CLOSED", now_utc(), actor.user.id, reason
    ts.version += 1
    _revoke_guests(db, ts)
    for task in db.scalars(select(ServiceTask).where(ServiceTask.table_session_id == ts.id,
                                                     ServiceTask.state.notin_(("COMPLETED", "CANCELLED")))).all():
        task.state = "CANCELLED"
    if not reason:
        audit(db, actor.tenant_id, actor.user, "table.close", f"{t.code} cleaned and freed", "table_session", ts.id)


# Managers and waiters both mark a table clean & free; closing an UNPAID table still needs a manager's PIN (FR-025)
@router.post("/sessions/{session_id}/close")
def close_session(session_id: str, body: CloseIn, actor: Actor = Depends(require_any("floor.manage", "tasks.use")), db: Session = Depends(get_db)):
    ts = get_owned(db, TableSession, session_id, actor.tenant_id, "Table session")
    if ts.state == "CLOSED":
        return {"ok": True}
    money = session_money(db, ts, actor.branch)
    t = db.get(DiningTable, ts.table_id)
    approver = None
    if not money["all_paid"] and money["bill_total_paisa"] > 0:
        # Unpaid table cannot be freed without authorised override + reason (FR-025)
        if not (body.reason or "").strip():
            raise ApiError(400, "REASON_REQUIRED", "Give a reason for closing an unpaid table")
        approver = approve_with_pin(db, actor, body.approver_pin, "table.unpaid_close")
    free_table(db, actor, ts, body.reason if approver else None)
    if approver:
        audit(db, actor.tenant_id, actor.user, "table.unpaid_close",
              f"{t.code} closed unpaid ({taka(money['bill_total_paisa'])}) · approved by {approver.full_name}: {body.reason}",
              "table_session", ts.id)
    db.commit()
    return {"ok": True}


class MoveIn(BaseModel):
    to_table_id: str


@router.post("/sessions/{session_id}/move")
def move_session(session_id: str, body: MoveIn, actor: Actor = Depends(require("floor.manage")), db: Session = Depends(get_db)):
    ts = get_owned(db, TableSession, session_id, actor.tenant_id, "Table session")
    to = get_owned(db, DiningTable, body.to_table_id, actor.tenant_id, "Table")
    if active_session(db, to.id):
        raise ApiError(409, "TABLE_OCCUPIED", f"Table {to.code} is not free")
    frm = db.get(DiningTable, ts.table_id)
    ts.table_id, ts.version = to.id, ts.version + 1
    for task in db.scalars(select(ServiceTask).where(ServiceTask.table_session_id == ts.id)).all():
        task.table_id = to.id
    audit(db, actor.tenant_id, actor.user, "table.move", f"{frm.code} moved to {to.code}", "table_session", ts.id)
    db.commit()
    return {"ok": True}


class AreaIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)


@router.post("/areas")
def create_area(body: AreaIn, actor: Actor = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    a = FloorArea(tenant_id=actor.tenant_id, branch_id=actor.branch_id, name=body.name.strip())
    db.add(a)
    db.commit()
    return {"id": a.id}


class TableIn(BaseModel):
    code: str = Field(min_length=1, max_length=20)
    capacity: int = Field(default=4, ge=1, le=40)
    area_id: str | None = None


@router.post("/tables")
def create_table(body: TableIn, actor: Actor = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    if db.scalar(select(DiningTable.id).where(DiningTable.branch_id == actor.branch_id, DiningTable.code == body.code.strip().upper())):
        raise ApiError(409, "DUPLICATE", "A table with this code already exists")
    sort = (db.scalar(select(func.max(DiningTable.sort)).where(DiningTable.branch_id == actor.branch_id)) or 0) + 1
    t = DiningTable(tenant_id=actor.tenant_id, branch_id=actor.branch_id, code=body.code.strip().upper(), capacity=body.capacity,
                    area_id=uuid.UUID(body.area_id) if body.area_id else None, qr_token=new_opaque_token(12), sort=sort)
    db.add(t)
    db.commit()
    return {"id": t.id, "qr_url": qr_url(t)}


@router.patch("/tables/{table_id}")
def update_table(table_id: str, body: TableIn, actor: Actor = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    t = get_owned(db, DiningTable, table_id, actor.tenant_id, "Table")
    t.code, t.capacity = body.code.strip().upper(), body.capacity
    t.area_id = uuid.UUID(body.area_id) if body.area_id else None
    db.commit()
    return {"ok": True}


@router.delete("/tables/{table_id}")
def remove_table(table_id: str, actor: Actor = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    t = get_owned(db, DiningTable, table_id, actor.tenant_id, "Table")
    if active_session(db, t.id):
        raise ApiError(409, "TABLE_OCCUPIED", "Close the table before removing it")
    t.is_active = False
    db.commit()
    return {"ok": True}


@router.post("/tables/{table_id}/rotate-qr")
def rotate_qr(table_id: str, actor: Actor = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    """Invalidate a leaked/photographed QR: old stickers stop working immediately."""
    t = get_owned(db, DiningTable, table_id, actor.tenant_id, "Table")
    t.qr_token = new_opaque_token(12)
    audit(db, actor.tenant_id, actor.user, "table.qr_rotate", f"QR for {t.code} replaced", "table", t.id)
    db.commit()
    return {"qr_url": qr_url(t)}


@router.get("/waiters")
def waiters(actor: Actor = Depends(require_any("tasks.manage", "floor.view")), db: Session = Depends(get_db)):
    from app.models import Role
    rows = db.scalars(select(StaffUser).join(Role, Role.id == StaffUser.role_id)
                      .where(StaffUser.tenant_id == actor.tenant_id, StaffUser.is_active.is_(True), Role.key == "waiter")
                      .order_by(StaffUser.full_name)).all()
    return [{"id": u.id, "name": u.full_name} for u in rows]
