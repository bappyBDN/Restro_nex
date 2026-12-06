"""Mailbox & marketing: campaigns, automation rules, and the message outbox (email / WhatsApp)."""
import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, Index, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from .base import TenantMixin, TimestampMixin, fk, utcnow, uuid_pk


class Campaign(TenantMixin, TimestampMixin, Base):
    __tablename__ = "campaigns"
    id: Mapped[uuid.UUID] = uuid_pk()
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    subject: Mapped[str] = mapped_column(String(200), nullable=False)
    body_html: Mapped[str] = mapped_column(Text, nullable=False)
    audience: Mapped[str] = mapped_column(String(20), default="ALL_OPTED_IN", nullable=False)  # ALL_OPTED_IN TIER INACTIVE MIN_POINTS
    audience_param: Mapped[str | None] = mapped_column(String(60))
    trigger: Mapped[str] = mapped_column(String(20), default="MANUAL", nullable=False)  # MANUAL NEW_ITEM NEW_OFFER WIN_BACK
    status: Mapped[str] = mapped_column(String(12), default="DRAFT", nullable=False)  # DRAFT SENDING SENT
    recipients: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)


class AutomationRule(TenantMixin, TimestampMixin, Base):
    __tablename__ = "automation_rules"
    __table_args__ = (UniqueConstraint("tenant_id", "trigger"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    trigger: Mapped[str] = mapped_column(String(20), nullable=False)  # WELCOME POINTS_EARNED NEW_ITEM NEW_OFFER WIN_BACK
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    subject: Mapped[str] = mapped_column(String(200), nullable=False)
    body_html: Mapped[str] = mapped_column(Text, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    param_days: Mapped[int] = mapped_column(Integer, default=30, nullable=False)  # WIN_BACK inactivity window
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Message(TenantMixin, Base):
    """Outbox: every email / WhatsApp message the system sends, with delivery state."""

    __tablename__ = "messages"
    __table_args__ = (Index("ix_messages_status_created", "status", "created_at"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    customer_id: Mapped[uuid.UUID | None] = fk("customers.id", nullable=True)
    campaign_id: Mapped[uuid.UUID | None] = fk("campaigns.id", nullable=True)
    channel: Mapped[str] = mapped_column(String(10), nullable=False)  # EMAIL | WHATSAPP
    kind: Mapped[str] = mapped_column(String(16), nullable=False)  # OTP WELCOME POINTS CAMPAIGN NEW_ITEM NEW_OFFER WIN_BACK
    to_address: Mapped[str] = mapped_column(String(160), nullable=False)
    subject: Mapped[str] = mapped_column(String(200), nullable=False)
    body_html: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(12), default="QUEUED", nullable=False)  # QUEUED SENT SIMULATED FAILED
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    error: Mapped[str | None] = mapped_column(String(300))
    dedupe_key: Mapped[str | None] = mapped_column(String(120), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
