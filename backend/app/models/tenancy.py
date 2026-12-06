"""Tenancy & configuration: tenants, branches, per-day order counters."""
import uuid
from datetime import date

from sqlalchemy import BigInteger, Boolean, Date, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from .base import TenantMixin, TimestampMixin, uuid_pk


class Tenant(TimestampMixin, Base):
    __tablename__ = "tenants"
    id: Mapped[uuid.UUID] = uuid_pk()
    slug: Mapped[str] = mapped_column(String(60), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    legal_name: Mapped[str | None] = mapped_column(String(200))
    bin_no: Mapped[str | None] = mapped_column(String(40))  # NBR Business Identification Number
    phone: Mapped[str | None] = mapped_column(String(30))
    email: Mapped[str | None] = mapped_column(String(160))
    plan: Mapped[str] = mapped_column(String(30), default="growth", nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="ACTIVE", nullable=False)


class Branch(TenantMixin, TimestampMixin, Base):
    __tablename__ = "branches"
    __table_args__ = (UniqueConstraint("tenant_id", "code"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    code: Mapped[str] = mapped_column(String(10), nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    address: Mapped[str | None] = mapped_column(Text)
    phone: Mapped[str | None] = mapped_column(String(30))
    timezone: Mapped[str] = mapped_column(String(40), default="Asia/Dhaka", nullable=False)
    # Bangladesh VAT outlet category; rate in basis points (500 = 5%)
    outlet_category: Mapped[str] = mapped_column(String(20), default="AC", nullable=False)
    vat_rate_bp: Mapped[int] = mapped_column(Integer, default=500, nullable=False)
    service_charge_bp: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    qr_auto_open: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    task_ack_seconds: Mapped[int] = mapped_column(Integer, default=60, nullable=False)
    # manager-controlled staff alerts (notification + sound), all on by default
    alert_waiter: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true", nullable=False)
    alert_cleaning: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true", nullable=False)
    alert_billing: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true", nullable=False)
    alert_kitchen: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true", nullable=False)
    payment_methods: Mapped[str] = mapped_column(String(120), default="CASH,BKASH,NAGAD,BANGLA_QR,CARD", server_default="CASH,BKASH,NAGAD,BANGLA_QR,CARD", nullable=False)
    receipt_footer: Mapped[str | None] = mapped_column(String(200))
    menu_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    invoice_seq: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    last_invoice_hash: Mapped[str] = mapped_column(String(64), default="0" * 16, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class OrderCounter(Base):
    """Per-branch, per-business-day public order number allocator (row-locked)."""

    __tablename__ = "order_counters"
    branch_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("branches.id", ondelete="RESTRICT"), primary_key=True)
    order_day: Mapped[date] = mapped_column(Date, primary_key=True)
    last_seq: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
