"""Finance & audit: expense heads, expenses with four-eyes approval, append-only audit log."""
import uuid
from datetime import date, datetime

from sqlalchemy import BigInteger, Date, DateTime, Index, String, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from .base import TenantMixin, fk, utcnow, uuid_pk


class ExpenseCategory(TenantMixin, Base):
    __tablename__ = "expense_categories"
    __table_args__ = (UniqueConstraint("tenant_id", "name"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    name: Mapped[str] = mapped_column(String(60), nullable=False)


class Expense(TenantMixin, Base):
    __tablename__ = "expenses"
    id: Mapped[uuid.UUID] = uuid_pk()
    branch_id: Mapped[uuid.UUID] = fk("branches.id")
    category_id: Mapped[uuid.UUID] = fk("expense_categories.id")
    description: Mapped[str] = mapped_column(String(200), nullable=False)
    amount_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)
    paid_from: Mapped[str] = mapped_column(String(20), default="Cash", nullable=False)
    expense_date: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[str] = mapped_column(String(12), default="SUBMITTED", nullable=False)
    submitted_by: Mapped[uuid.UUID] = fk("staff_users.id", index=False)
    approved_by: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)


class AuditLog(TenantMixin, Base):
    __tablename__ = "audit_logs"
    __table_args__ = (Index("ix_audit_logs_tenant_at", "tenant_id", "at"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    actor_id: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)
    actor_name: Mapped[str | None] = mapped_column(String(120))
    action: Mapped[str] = mapped_column(String(60), nullable=False)
    object_type: Mapped[str | None] = mapped_column(String(40))
    object_id: Mapped[str | None] = mapped_column(String(60))
    summary: Mapped[str] = mapped_column(String(300), nullable=False)
    data: Mapped[dict | None] = mapped_column(JSONB)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
