"""Guest identity & loyalty: customers, verified identities (email / WhatsApp), OTP challenges,
membership cards, tiers, versioned earn/burn rules, append-only points ledger, offers and redemptions."""
import uuid
from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, Index, Integer, String, Text, UniqueConstraint, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from .base import TenantMixin, TimestampMixin, fk, utcnow, uuid_pk


class Customer(TenantMixin, TimestampMixin, Base):
    __tablename__ = "customers"
    id: Mapped[uuid.UUID] = uuid_pk()
    public_code: Mapped[str] = mapped_column(String(12), unique=True, nullable=False)  # random Crockford base32
    full_name: Mapped[str | None] = mapped_column(String(120))
    birthday: Mapped[str | None] = mapped_column(String(5))  # MM-DD, optional
    marketing_opt_in: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    status: Mapped[str] = mapped_column(String(12), default="ACTIVE", nullable=False)
    last_visit_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class CustomerIdentity(TenantMixin, Base):
    """One verified identifier maps to exactly one customer within a tenant (FR-007)."""

    __tablename__ = "customer_identities"
    __table_args__ = (
        Index(
            "uq_verified_identity",
            "tenant_id", "kind", "value_normalized",
            unique=True,
            postgresql_where=text("verified_at IS NOT NULL"),
        ),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    customer_id: Mapped[uuid.UUID] = fk("customers.id")
    kind: Mapped[str] = mapped_column(String(10), nullable=False)  # EMAIL | WHATSAPP
    value_normalized: Mapped[str] = mapped_column(String(160), nullable=False)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_primary: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)


class OtpChallenge(TenantMixin, Base):
    __tablename__ = "otp_challenges"
    id: Mapped[uuid.UUID] = uuid_pk()
    kind: Mapped[str] = mapped_column(String(10), nullable=False)
    value_normalized: Mapped[str] = mapped_column(String(160), nullable=False, index=True)
    code_hash: Mapped[str] = mapped_column(String(64), nullable=False)  # salted SHA-256, never the code
    guest_session_id: Mapped[uuid.UUID | None] = fk("guest_sessions.id", nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)


class LoyaltyRule(TenantMixin, Base):
    """Versioned earn/burn policy. Baseline (PRD §7): 1 point per ৳100 paid, 1 point = ৳1."""

    __tablename__ = "loyalty_rules"
    id: Mapped[uuid.UUID] = uuid_pk()
    earn_spend_paisa: Mapped[int] = mapped_column(BigInteger, default=10000, nullable=False)  # spend per 1 point
    point_value_paisa: Mapped[int] = mapped_column(BigInteger, default=100, nullable=False)  # value of 1 point
    min_redeem_points: Mapped[int] = mapped_column(Integer, default=50, nullable=False)
    max_redeem_pct: Mapped[int] = mapped_column(Integer, default=50, nullable=False)  # % of bill payable by points
    welcome_bonus_points: Mapped[int] = mapped_column(Integer, default=20, nullable=False)
    points_expiry_days: Mapped[int] = mapped_column(Integer, default=365, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    effective_from: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
    created_by: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)


class LoyaltyTier(TenantMixin, TimestampMixin, Base):
    __tablename__ = "loyalty_tiers"
    __table_args__ = (UniqueConstraint("tenant_id", "name"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    name: Mapped[str] = mapped_column(String(40), nullable=False)
    min_lifetime_points: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    earn_multiplier_pct: Mapped[int] = mapped_column(Integer, default=100, nullable=False)  # 150 = 1.5x
    color: Mapped[str] = mapped_column(String(20), default="#6D28D9", nullable=False)
    perks: Mapped[str | None] = mapped_column(String(300))
    sort: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class LoyaltyAccount(TenantMixin, TimestampMixin, Base):
    """The membership card. Balance is never stored — it is the sum of the ledger (PRD §6)."""

    __tablename__ = "loyalty_accounts"
    id: Mapped[uuid.UUID] = uuid_pk()
    customer_id: Mapped[uuid.UUID] = fk("customers.id")
    card_number: Mapped[str] = mapped_column(String(20), unique=True, nullable=False)
    tier_id: Mapped[uuid.UUID | None] = fk("loyalty_tiers.id", nullable=True)
    status: Mapped[str] = mapped_column(String(12), default="ACTIVE", nullable=False)
    __table_args__ = (UniqueConstraint("tenant_id", "customer_id"),)


class LoyaltyEntry(TenantMixin, Base):
    """Append-only points ledger. `source_key` is unique so replays never double-post."""

    __tablename__ = "loyalty_entries"
    __table_args__ = (Index("ix_loyalty_entries_account_time", "account_id", "created_at"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    account_id: Mapped[uuid.UUID] = fk("loyalty_accounts.id", index=False)
    kind: Mapped[str] = mapped_column(String(12), nullable=False)  # EARN REDEEM BONUS ADJUST REVERSAL EXPIRE
    points: Mapped[int] = mapped_column(Integer, nullable=False)  # signed
    invoice_id: Mapped[uuid.UUID | None] = fk("invoices.id", nullable=True)
    offer_id: Mapped[uuid.UUID | None] = fk("offers.id", nullable=True)
    related_entry_id: Mapped[uuid.UUID | None] = fk("loyalty_entries.id", nullable=True, index=False)
    source_key: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    note: Mapped[str | None] = mapped_column(String(200))
    created_by: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)


class Offer(TenantMixin, TimestampMixin, Base):
    """POINTS_REWARD: spend points for a discount. PERCENT_OFF / FLAT_OFF: member offers by tier."""

    __tablename__ = "offers"
    id: Mapped[uuid.UUID] = uuid_pk()
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    percent_off: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    flat_off_paisa: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    max_discount_paisa: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)  # 0 = no cap
    points_cost: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    min_order_paisa: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    min_tier_id: Mapped[uuid.UUID | None] = fk("loyalty_tiers.id", nullable=True)
    max_uses_per_customer: Mapped[int] = mapped_column(Integer, default=0, nullable=False)  # 0 = unlimited
    starts_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class OfferRedemption(TenantMixin, Base):
    __tablename__ = "offer_redemptions"
    id: Mapped[uuid.UUID] = uuid_pk()
    offer_id: Mapped[uuid.UUID] = fk("offers.id")
    customer_id: Mapped[uuid.UUID] = fk("customers.id")
    invoice_id: Mapped[uuid.UUID] = fk("invoices.id")
    points_spent: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    discount_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
