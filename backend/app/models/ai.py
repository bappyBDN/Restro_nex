"""RestroNex AI Copilot (খবর নিন): conversations, usage ledger, quota counters, MCP tool audit.

These tables hold AI bookkeeping only. Business figures are never copied here as a source of truth:
answers are re-derived from the business tables on every question.
"""
import uuid
from datetime import datetime

from sqlalchemy import BigInteger, DateTime, ForeignKey, Index, Integer, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from .base import TenantMixin, fk, utcnow, uuid_pk


class AIConversation(TenantMixin, Base):
    __tablename__ = "ai_conversations"
    __table_args__ = (Index("ix_ai_conversations_owner", "tenant_id", "user_id", "updated_at"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = fk("staff_users.id", index=False)
    branch_id: Mapped[uuid.UUID | None] = fk("branches.id", nullable=True, index=False)
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    language: Mapped[str] = mapped_column(String(2), default="bn", nullable=False)
    context: Mapped[dict | None] = mapped_column(JSONB)  # last metric + period for follow-ups (no figures)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, onupdate=utcnow, nullable=False)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AIMessage(TenantMixin, Base):
    __tablename__ = "ai_messages"
    __table_args__ = (Index("ix_ai_messages_conv_time", "conversation_id", "created_at"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    conversation_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("ai_conversations.id", ondelete="CASCADE"), nullable=False)
    user_id: Mapped[uuid.UUID] = fk("staff_users.id", index=False)
    role: Mapped[str] = mapped_column(String(10), nullable=False)  # user | assistant
    text: Mapped[str] = mapped_column(Text, nullable=False)
    payload: Mapped[dict | None] = mapped_column(JSONB)  # structured, validated response (assistant only)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)


class AIUsage(TenantMixin, Base):
    """One row per AI request (chat, speech-to-text or text-to-speech). `request_id` makes retries idempotent."""

    __tablename__ = "ai_usage_ledger"
    __table_args__ = (Index("ix_ai_usage_tenant_time", "tenant_id", "created_at"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)
    request_id: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    kind: Mapped[str] = mapped_column(String(8), nullable=False)  # chat | stt | tts
    provider: Mapped[str | None] = mapped_column(String(20))
    model: Mapped[str | None] = mapped_column(String(80))
    input_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    audio_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    tts_chars: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    tool_calls: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    est_cost_micro_usd: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(12), default="reserved", nullable=False)  # reserved completed failed released
    detail: Mapped[str | None] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, onupdate=utcnow, nullable=False)


class AIQuotaCounter(Base):
    """Atomic request counters per tenant and period ('d:2026-12-04', 'm:2026-12'); reserved with one UPDATE ... WHERE used < limit."""

    __tablename__ = "ai_quota_counters"
    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True)
    period_key: Mapped[str] = mapped_column(String(12), primary_key=True)
    used: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    cost_micro_usd: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)


class AIToolCall(TenantMixin, Base):
    """Audit of every MCP tool execution: who, which tool, validated arguments, outcome, timing."""

    __tablename__ = "ai_tool_calls"
    __table_args__ = (Index("ix_ai_tool_calls_tenant_time", "tenant_id", "created_at"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)
    request_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    tool: Mapped[str] = mapped_column(String(60), nullable=False)
    arguments: Mapped[dict | None] = mapped_column(JSONB)
    status: Mapped[str] = mapped_column(String(16), nullable=False)  # ok empty partial unsupported denied invalid error
    duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    record_count: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
