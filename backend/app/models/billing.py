"""Billing & settlement: immutable hash-chained invoices, lines, adjustments, payments, shifts."""
import uuid
from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, DateTime, Index, Integer, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from .base import TenantMixin, fk, utcnow, uuid_pk

PAYMENT_METHODS = ("CASH", "BKASH", "NAGAD", "BANGLA_QR", "CARD", "AGGREGATOR")


class Invoice(TenantMixin, Base):
    __tablename__ = "invoices"
    __table_args__ = (
        UniqueConstraint("branch_id", "serial"),
        CheckConstraint("total_paisa >= 0", name="ck_invoices_total_nonneg"),
        Index("ix_invoices_branch_finalized", "tenant_id", "branch_id", "finalized_at"),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    branch_id: Mapped[uuid.UUID] = fk("branches.id", index=False)
    serial: Mapped[str] = mapped_column(String(30), nullable=False)  # gapless per branch
    table_session_id: Mapped[uuid.UUID | None] = fk("table_sessions.id", nullable=True)
    customer_id: Mapped[uuid.UUID | None] = fk("customers.id", nullable=True)
    shift_id: Mapped[uuid.UUID | None] = fk("shifts.id", nullable=True)
    channel: Mapped[str] = mapped_column(String(12), nullable=False)
    table_label: Mapped[str | None] = mapped_column(String(20))
    subtotal_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)
    discount_paisa: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    service_charge_paisa: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    vat_paisa: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    rounding_paisa: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    total_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)
    cogs_paisa: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    vat_rate_bp: Mapped[int] = mapped_column(Integer, nullable=False)
    service_charge_bp: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(12), default="FINALIZED", nullable=False)
    hash: Mapped[str] = mapped_column(String(64), nullable=False)
    prev_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    finalized_by: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)
    finalized_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)


class InvoiceOrder(Base):
    __tablename__ = "invoice_orders"
    invoice_id: Mapped[uuid.UUID] = fk("invoices.id", primary_key=True)
    order_id: Mapped[uuid.UUID] = fk("orders.id", primary_key=True)


class InvoiceLine(Base):
    __tablename__ = "invoice_lines"
    id: Mapped[uuid.UUID] = uuid_pk()
    invoice_id: Mapped[uuid.UUID] = fk("invoices.id")
    order_item_id: Mapped[uuid.UUID | None] = fk("order_items.id", nullable=True, index=False)
    menu_item_id: Mapped[uuid.UUID | None] = fk("menu_items.id", nullable=True)
    description: Mapped[str] = mapped_column(String(200), nullable=False)
    qty: Mapped[int] = mapped_column(Integer, nullable=False)
    unit_price_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)
    line_total_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)


class InvoiceAdjustment(Base):
    """Discounts, loyalty point redemptions and offer discounts applied to an invoice."""

    __tablename__ = "invoice_adjustments"
    id: Mapped[uuid.UUID] = uuid_pk()
    invoice_id: Mapped[uuid.UUID] = fk("invoices.id")
    kind: Mapped[str] = mapped_column(String(20), nullable=False)  # MANUAL_DISCOUNT | LOYALTY_POINTS | OFFER
    description: Mapped[str] = mapped_column(String(200), nullable=False)
    amount_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)
    approved_by: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)


class Payment(TenantMixin, Base):
    __tablename__ = "payments"
    __table_args__ = (CheckConstraint("amount_paisa > 0", name="ck_payments_amount_pos"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    invoice_id: Mapped[uuid.UUID] = fk("invoices.id")
    shift_id: Mapped[uuid.UUID | None] = fk("shifts.id", nullable=True)
    method: Mapped[str] = mapped_column(String(12), nullable=False)
    amount_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)
    tendered_paisa: Mapped[int | None] = mapped_column(BigInteger)
    change_paisa: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    reference: Mapped[str | None] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(12), default="CONFIRMED", nullable=False)
    received_by: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)


class Shift(TenantMixin, Base):
    __tablename__ = "shifts"
    id: Mapped[uuid.UUID] = uuid_pk()
    branch_id: Mapped[uuid.UUID] = fk("branches.id")
    opened_by: Mapped[uuid.UUID] = fk("staff_users.id", index=False)
    opened_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
    opening_float_paisa: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    closed_by: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expected_cash_paisa: Mapped[int | None] = mapped_column(BigInteger)
    counted_cash_paisa: Mapped[int | None] = mapped_column(BigInteger)
    variance_paisa: Mapped[int | None] = mapped_column(BigInteger)
    note: Mapped[str | None] = mapped_column(String(300))


class CashPayout(TenantMixin, Base):
    __tablename__ = "cash_payouts"
    id: Mapped[uuid.UUID] = uuid_pk()
    shift_id: Mapped[uuid.UUID] = fk("shifts.id")
    amount_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)
    reason: Mapped[str] = mapped_column(String(200), nullable=False)
    by_user: Mapped[uuid.UUID] = fk("staff_users.id", index=False)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
