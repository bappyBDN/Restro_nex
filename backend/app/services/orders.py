"""One order engine for QR, POS, takeaway and delivery (G06). Atomic + idempotent placement (FR-014)."""
import uuid
from datetime import timedelta

from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.deps import ApiError
from app.core.utils import business_day, now_utc
from app.models import (
    Branch, DiningTable, Order, OrderEvent, OrderItem, OrderItemModifier, ServiceTask, ServiceTaskItem, TableSession,
)
from . import alerts, inventory, tasks
from .pricing import clean_note, price_lines

TERMINAL_ITEM = ("SERVED", "COLLECTED", "CANCELLED")
READYISH = ("READY", "SERVED", "COLLECTED")


def allocate_public_no(db: Session, branch: Branch) -> tuple[str, object]:
    day = business_day()
    seq = db.execute(text(
        "INSERT INTO order_counters (branch_id, order_day, last_seq) VALUES (:b, :d, 1) "
        "ON CONFLICT (branch_id, order_day) DO UPDATE SET last_seq = order_counters.last_seq + 1 RETURNING last_seq"
    ), {"b": branch.id, "d": day}).scalar_one()
    return f"{branch.code}-{day.strftime('%m%d')}-{seq:04d}", day


def derive_status(items: list[OrderItem], is_paid: bool) -> str:
    """Order status is derived from item statuses so it can never drift from the kitchen (FR-021)."""
    live = [i for i in items if i.status != "CANCELLED"]
    if not live:
        return "CANCELLED"
    if all(i.status in ("SERVED", "COLLECTED") for i in live):
        return "CLOSED" if is_paid else "FULFILLED"
    if any(i.status in READYISH for i in live):
        return "PARTIALLY_READY"
    if any(i.status == "PREPARING" for i in live):
        return "IN_PROGRESS"
    return "PLACED"


def refresh_status(db: Session, order: Order) -> None:
    items = db.scalars(select(OrderItem).where(OrderItem.order_id == order.id)).all()
    new = derive_status(items, order.is_paid)
    if new != order.status:
        order.status = new
        order.version += 1


def event(db: Session, order: Order, kind: str, item: OrderItem | None = None, actor_id=None, data: dict | None = None):
    db.add(OrderEvent(tenant_id=order.tenant_id, order_id=order.id, order_item_id=item.id if item else None,
                      event_type=kind, actor_id=actor_id, data=data))


def place_order(db: Session, *, tenant_id: uuid.UUID, branch: Branch, channel: str, lines: list[dict],
                idempotency_key: str, table_session: TableSession | None = None, guest_session_id=None,
                customer_id=None, actor_id=None, note: str | None = None, external_ref: str | None = None,
                guest_label: str | None = None) -> tuple[Order, bool]:
    """Returns (order, replayed). Ten retries with the same key produce one order (AT-03)."""
    if not idempotency_key or len(idempotency_key) > 80:
        raise ApiError(400, "VALIDATION_FAILED", "Idempotency-Key is required")
    existing = db.scalars(select(Order).where(Order.tenant_id == tenant_id, Order.branch_id == branch.id,
                                              Order.idempotency_key == idempotency_key)).first()
    if existing:
        return existing, True
    if channel not in ("QR", "POS", "TAKEAWAY", "DELIVERY"):
        raise ApiError(400, "VALIDATION_FAILED", "Unknown channel")
    if table_session and table_session.state in ("SETTLED", "CLEANING", "CLOSED"):
        raise ApiError(409, "TABLE_SESSION_INACTIVE", "This table's bill is already settled — ask staff to reopen")

    priced = price_lines(db, tenant_id, lines)
    public_no, day = allocate_public_no(db, branch)
    now = now_utc()
    order = Order(
        tenant_id=tenant_id, branch_id=branch.id, table_session_id=table_session.id if table_session else None,
        guest_session_id=guest_session_id, customer_id=customer_id, public_no=public_no, order_day=day,
        channel=channel, status="PLACED", idempotency_key=idempotency_key, note=clean_note(note, 500),
        external_ref=external_ref, guest_label=guest_label, menu_version=branch.menu_version,
        subtotal_paisa=sum(p.line_total for p in priced), created_by=actor_id,
    )
    db.add(order)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        again = db.scalars(select(Order).where(Order.tenant_id == tenant_id, Order.branch_id == branch.id,
                                               Order.idempotency_key == idempotency_key)).first()
        if again:
            return again, True
        raise

    ready_now: list[OrderItem] = []
    for p in priced:
        item = OrderItem(
            tenant_id=tenant_id, order_id=order.id, menu_item_id=p.item.id, variant_id=p.variant.id if p.variant else None,
            station_id=p.item.station_id, item_name=p.item.name_en, item_name_bn=p.item.name_bn,
            variant_name=p.summary or None, unit_price_paisa=p.unit_price, qty=p.qty, note=p.note,
            status="PLACED", placed_at=now, due_at=now + timedelta(minutes=p.item.prep_minutes + 2),
        )
        if p.item.station_id is None:  # counter items (bottled water) need no kitchen
            item.status, item.ready_at = "READY", now
            ready_now.append(item)
        db.add(item)
        db.flush()
        for g, o in p.options:
            db.add(OrderItemModifier(order_item_id=item.id, modifier_option_id=o.id, group_name=g.name_en,
                                     option_name=o.name, price_delta_paisa=o.price_delta_paisa))
    event(db, order, "order.placed", actor_id=actor_id, data={"channel": channel, "lines": len(priced)})
    kitchen_items = sum(1 for p in priced if p.item.station_id is not None)
    table_code = None
    if table_session:
        tbl = db.get(DiningTable, table_session.table_id)
        table_code = tbl.code if tbl else None
    alerts.kitchen_alert(db, order, branch, table=table_code, items=kitchen_items)

    if table_session and table_session.state == "SEATED":
        table_session.state = "ACTIVE"
        table_session.version += 1
    for it in ready_now:
        inventory.post_sale(db, it, branch.id, actor_id)
        if table_session:
            tasks.create_task(db, tenant_id=tenant_id, branch=branch, type_="RUN_FOOD", table_session=table_session,
                              order_id=order.id, item_ids=[it.id])
    if ready_now:
        refresh_status(db, order)
    return order, False


ALLOWED = {
    "PLACED": {"PREPARING", "READY"},
    "ACCEPTED": {"PREPARING", "READY"},
    "PREPARING": {"READY"},
    "READY": {"SERVED", "COLLECTED"},
}


def transition_item(db: Session, order: Order, item: OrderItem, to: str, actor_id=None) -> None:
    if item.status == to:
        return  # idempotent
    if to not in ALLOWED.get(item.status, set()):
        raise ApiError(409, "ITEM_TRANSITION_INVALID", f"Cannot move item from {item.status} to {to}")
    now = now_utc()
    item.status = to
    if to == "PREPARING":
        item.started_at = now
    elif to == "READY":
        item.started_at = item.started_at or now
        item.ready_at = now
        branch = db.get(Branch, order.branch_id)
        inventory.post_sale(db, item, branch.id, actor_id)
        if order.table_session_id:
            ts = db.get(TableSession, order.table_session_id)
            tasks.create_task(db, tenant_id=order.tenant_id, branch=branch, type_="RUN_FOOD", table_session=ts,
                              order_id=order.id, item_ids=[item.id])
    elif to in ("SERVED", "COLLECTED"):
        item.served_at = now
    event(db, order, f"item.{to.lower()}", item, actor_id)
    refresh_status(db, order)


def serve_task_items(db: Session, task: ServiceTask, actor_id=None) -> None:
    for item in tasks.items_of(db, task.id):
        if item.status == "READY":
            order = db.get(Order, item.order_id)
            transition_item(db, order, item, "SERVED", actor_id)


def cancel_item(db: Session, order: Order, item: OrderItem, reason: str, actor_id, approved_by=None) -> int:
    """Returns waste cost in paisa. Never silently modifies a started item (FR-016)."""
    if order.is_paid:
        raise ApiError(409, "ORDER_PAID", "This order is already paid — use a refund instead")
    if item.status in ("SERVED", "COLLECTED", "CANCELLED"):
        raise ApiError(409, "ITEM_TRANSITION_INVALID", f"Item is already {item.status.lower()}")
    waste = 0
    if item.status in ("PREPARING", "READY"):
        waste = inventory.post_item_waste(db, item, order.branch_id, f"Cancelled: {reason}", actor_id)
    item.status = "CANCELLED"
    item.cancelled_at = now_utc()
    item.cancel_reason = reason[:200]
    # drop it from any open runner task
    for link in db.scalars(select(ServiceTaskItem).where(ServiceTaskItem.order_item_id == item.id)).all():
        db.delete(link)
    event(db, order, "item.cancelled", item, actor_id, {"reason": reason, "waste_paisa": waste,
                                                        "approved_by": str(approved_by) if approved_by else None})
    refresh_status(db, order)
    order.subtotal_paisa = sum(i.unit_price_paisa * i.qty for i in
                               db.scalars(select(OrderItem).where(OrderItem.order_id == order.id)).all()
                               if i.status != "CANCELLED")
    return waste


def table_label(db: Session, order: Order) -> str | None:
    if not order.table_session_id:
        return None
    ts = db.get(TableSession, order.table_session_id)
    t = db.get(DiningTable, ts.table_id) if ts else None
    return t.code if t else None
