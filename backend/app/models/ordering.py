"""Ordering, kitchen and service tasks: orders, items (with snapshots), modifiers, events, tasks."""
import uuid
from datetime import date, datetime

from sqlalchemy import BigInteger, CheckConstraint, Date, DateTime, Index, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from .base import TenantMixin, fk, utcnow, uuid_pk

ORDER_CHANNELS = ("QR", "POS", "TAKEAWAY", "DELIVERY")
ITEM_ACTIVE = ("PLACED", "ACCEPTED", "PREPARING")


class Order(TenantMixin, Base):
    __tablename__ = "orders"
    __table_args__ = (
        UniqueConstraint("tenant_id", "branch_id", "order_day", "public_no"),
        UniqueConstraint("tenant_id", "branch_id", "idempotency_key"),
        CheckConstraint("channel IN ('QR','POS','TAKEAWAY','DELIVERY')", name="ck_orders_channel"),
        Index("ix_orders_branch_created", "tenant_id", "branch_id", "created_at"),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    branch_id: Mapped[uuid.UUID] = fk("branches.id")
    table_session_id: Mapped[uuid.UUID | None] = fk("table_sessions.id", nullable=True)
    guest_session_id: Mapped[uuid.UUID | None] = fk("guest_sessions.id", nullable=True)
    customer_id: Mapped[uuid.UUID | None] = fk("customers.id", nullable=True)
    public_no: Mapped[str] = mapped_column(String(30), nullable=False)
    order_day: Mapped[date] = mapped_column(Date, nullable=False)
    channel: Mapped[str] = mapped_column(String(12), nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="PLACED", nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(80), nullable=False)
    note: Mapped[str | None] = mapped_column(String(500))
    external_ref: Mapped[str | None] = mapped_column(String(60))
    guest_label: Mapped[str | None] = mapped_column(String(60))
    menu_version: Mapped[int] = mapped_column(Integer, nullable=False)
    subtotal_paisa: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    is_paid: Mapped[bool] = mapped_column(default=False, nullable=False)
    created_by: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)


class OrderItem(TenantMixin, Base):
    """Price, name and station are snapshotted at placement so later menu edits never change a bill."""

    __tablename__ = "order_items"
    __table_args__ = (
        CheckConstraint("qty > 0", name="ck_order_items_qty"),
        Index("ix_order_items_station_status", "station_id", "status"),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    order_id: Mapped[uuid.UUID] = fk("orders.id")
    menu_item_id: Mapped[uuid.UUID] = fk("menu_items.id")
    variant_id: Mapped[uuid.UUID | None] = fk("item_variants.id", nullable=True, ondelete="SET NULL")
    station_id: Mapped[uuid.UUID | None] = fk("stations.id", nullable=True, index=False)
    item_name: Mapped[str] = mapped_column(String(120), nullable=False)
    item_name_bn: Mapped[str | None] = mapped_column(String(120))
    variant_name: Mapped[str | None] = mapped_column(String(60))
    unit_price_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)  # base/variant + modifiers
    qty: Mapped[int] = mapped_column(Integer, nullable=False)
    note: Mapped[str | None] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(20), default="PLACED", nullable=False)
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    placed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ready_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    served_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancel_reason: Mapped[str | None] = mapped_column(String(200))


class OrderItemModifier(Base):
    __tablename__ = "order_item_modifiers"
    id: Mapped[uuid.UUID] = uuid_pk()
    order_item_id: Mapped[uuid.UUID] = fk("order_items.id", ondelete="CASCADE")
    modifier_option_id: Mapped[uuid.UUID | None] = fk("modifier_options.id", nullable=True, ondelete="SET NULL")
    group_name: Mapped[str] = mapped_column(String(60), nullable=False)
    option_name: Mapped[str] = mapped_column(String(60), nullable=False)
    price_delta_paisa: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)


class OrderEvent(TenantMixin, Base):
    """Append-only order timeline (audit + analytics: queue/prep/handoff latency)."""

    __tablename__ = "order_events"
    __table_args__ = (Index("ix_order_events_order_time", "order_id", "occurred_at"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    order_id: Mapped[uuid.UUID] = fk("orders.id", index=False)
    order_item_id: Mapped[uuid.UUID | None] = fk("order_items.id", nullable=True, index=False)
    event_type: Mapped[str] = mapped_column(String(40), nullable=False)
    actor_id: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)
    data: Mapped[dict | None] = mapped_column(JSONB)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)


class ServiceTask(TenantMixin, Base):
    """Closed-loop work: OPEN → ASSIGNED → ACKNOWLEDGED → COMPLETED, with REASSIGNED / ESCALATED."""

    __tablename__ = "service_tasks"
    __table_args__ = (Index("ix_service_tasks_branch_state_deadline", "branch_id", "state", "ack_deadline_at"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    branch_id: Mapped[uuid.UUID] = fk("branches.id", index=False)
    table_session_id: Mapped[uuid.UUID | None] = fk("table_sessions.id", nullable=True)
    table_id: Mapped[uuid.UUID | None] = fk("dining_tables.id", nullable=True)
    order_id: Mapped[uuid.UUID | None] = fk("orders.id", nullable=True)
    type: Mapped[str] = mapped_column(String(20), nullable=False)  # RUN_FOOD CALL_WAITER TAKE_ORDER WATER CLEAN_TABLE BILL_REQUEST RESOLVE_86
    state: Mapped[str] = mapped_column(String(20), default="ASSIGNED", nullable=False)
    assignee_id: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True)
    repeat_count: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    note: Mapped[str | None] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
    ack_deadline_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    escalated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)


class ServiceTaskItem(Base):
    """Which order items a RUN_FOOD task covers (item-level proof of delivery)."""

    __tablename__ = "service_task_items"
    task_id: Mapped[uuid.UUID] = fk("service_tasks.id", ondelete="CASCADE", primary_key=True)
    order_item_id: Mapped[uuid.UUID] = fk("order_items.id", ondelete="CASCADE", primary_key=True)


class TaskEvent(TenantMixin, Base):
    __tablename__ = "task_events"
    id: Mapped[uuid.UUID] = uuid_pk()
    task_id: Mapped[uuid.UUID] = fk("service_tasks.id")
    event_type: Mapped[str] = mapped_column(String(20), nullable=False)
    actor_id: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)
    assignee_id: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)
    note: Mapped[str | None] = mapped_column(Text)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
