"""Floor: areas, dining tables (with printed QR token), table sessions, guest sessions."""
import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, Index, Integer, String, UniqueConstraint, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from .base import TenantMixin, TimestampMixin, fk, utcnow, uuid_pk

ACTIVE_SESSION_STATES = ("SEATED", "ACTIVE", "BILLING", "SETTLED", "CLEANING")


class FloorArea(TenantMixin, TimestampMixin, Base):
    __tablename__ = "floor_areas"
    __table_args__ = (UniqueConstraint("branch_id", "name"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    branch_id: Mapped[uuid.UUID] = fk("branches.id")
    name: Mapped[str] = mapped_column(String(60), nullable=False)
    sort: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class DiningTable(TenantMixin, TimestampMixin, Base):
    __tablename__ = "dining_tables"
    __table_args__ = (UniqueConstraint("branch_id", "code"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    branch_id: Mapped[uuid.UUID] = fk("branches.id")
    area_id: Mapped[uuid.UUID | None] = fk("floor_areas.id", nullable=True, ondelete="SET NULL")
    code: Mapped[str] = mapped_column(String(20), nullable=False)
    capacity: Mapped[int] = mapped_column(Integer, default=4, nullable=False)
    # opaque token printed in the table QR; identifies a location, not presence (FR-005)
    qr_token: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    sort: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class TableSession(TenantMixin, Base):
    """A table's open service period. One active session per table (partial unique index)."""

    __tablename__ = "table_sessions"
    __table_args__ = (
        Index(
            "uq_active_table_session",
            "table_id",
            unique=True,
            postgresql_where=text("state <> 'CLOSED'"),
        ),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    branch_id: Mapped[uuid.UUID] = fk("branches.id")
    table_id: Mapped[uuid.UUID] = fk("dining_tables.id")
    state: Mapped[str] = mapped_column(String(20), default="SEATED", nullable=False)
    guests: Mapped[int] = mapped_column(Integer, default=2, nullable=False)
    opened_by: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True)
    opened_via: Mapped[str] = mapped_column(String(10), default="STAFF", nullable=False)  # STAFF | QR
    opened_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closed_by: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True)
    close_reason: Mapped[str | None] = mapped_column(String(200))
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)


class GuestSession(TenantMixin, Base):
    """One guest browser's capability inside a table session. Token is stored only as a SHA-256 hash."""

    __tablename__ = "guest_sessions"
    id: Mapped[uuid.UUID] = uuid_pk()
    branch_id: Mapped[uuid.UUID] = fk("branches.id")
    table_session_id: Mapped[uuid.UUID | None] = fk("table_sessions.id", nullable=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    customer_id: Mapped[uuid.UUID | None] = fk("customers.id", nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Reservation(TenantMixin, Base):
    """A table booking. Guests request from the QR page (REQUESTED); staff confirm, seat, cancel or mark no-show."""

    __tablename__ = "reservations"
    __table_args__ = (Index("ix_reservations_branch_time", "branch_id", "reserved_for"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    branch_id: Mapped[uuid.UUID] = fk("branches.id", index=False)
    table_id: Mapped[uuid.UUID | None] = fk("dining_tables.id", nullable=True, ondelete="SET NULL")
    customer_id: Mapped[uuid.UUID | None] = fk("customers.id", nullable=True)
    table_session_id: Mapped[uuid.UUID | None] = fk("table_sessions.id", nullable=True, index=False)
    code: Mapped[str] = mapped_column(String(10), unique=True, nullable=False)  # reference shown to the guest
    guest_name: Mapped[str] = mapped_column(String(80), nullable=False)
    phone: Mapped[str] = mapped_column(String(20), nullable=False)  # E.164 +8801XXXXXXXXX
    guests: Mapped[int] = mapped_column(Integer, nullable=False)
    reserved_for: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    duration_minutes: Mapped[int] = mapped_column(Integer, default=120, nullable=False)
    status: Mapped[str] = mapped_column(String(12), default="REQUESTED", nullable=False)  # REQUESTED CONFIRMED SEATED CANCELLED NO_SHOW
    source: Mapped[str] = mapped_column(String(10), default="QR", nullable=False)  # QR | STAFF
    note: Mapped[str | None] = mapped_column(String(200))
    handled_by: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, onupdate=utcnow, nullable=False)
