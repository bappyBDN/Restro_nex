"""Inventory & costing: ingredients, recipes, suppliers, purchases, append-only stock ledger."""
import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import BigInteger, Boolean, DateTime, Index, Numeric, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from .base import TenantMixin, TimestampMixin, fk, utcnow, uuid_pk

UNITS = ("g", "ml", "pcs")


class Ingredient(TenantMixin, TimestampMixin, Base):
    __tablename__ = "ingredients"
    __table_args__ = (UniqueConstraint("tenant_id", "name"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    unit: Mapped[str] = mapped_column(String(4), nullable=False)  # base unit g | ml | pcs
    # weighted-average cost per 1 kg / 1 L / 1 pc, in paisa
    unit_cost_paisa: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    min_stock: Mapped[Decimal] = mapped_column(Numeric(18, 3), default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class RecipeLine(Base):
    __tablename__ = "recipe_lines"
    __table_args__ = (UniqueConstraint("menu_item_id", "ingredient_id"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    menu_item_id: Mapped[uuid.UUID] = fk("menu_items.id", ondelete="CASCADE")
    ingredient_id: Mapped[uuid.UUID] = fk("ingredients.id")
    qty: Mapped[Decimal] = mapped_column(Numeric(18, 3), nullable=False)  # base units per portion


class Supplier(TenantMixin, TimestampMixin, Base):
    __tablename__ = "suppliers"
    id: Mapped[uuid.UUID] = uuid_pk()
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(30))
    bin_no: Mapped[str | None] = mapped_column(String(40))
    address: Mapped[str | None] = mapped_column(String(200))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class Purchase(TenantMixin, Base):
    __tablename__ = "purchases"
    id: Mapped[uuid.UUID] = uuid_pk()
    branch_id: Mapped[uuid.UUID] = fk("branches.id")
    supplier_id: Mapped[uuid.UUID | None] = fk("suppliers.id", nullable=True)
    total_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)
    is_paid: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    note: Mapped[str | None] = mapped_column(String(200))
    created_by: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)
    purchased_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)


class PurchaseLine(Base):
    __tablename__ = "purchase_lines"
    id: Mapped[uuid.UUID] = uuid_pk()
    purchase_id: Mapped[uuid.UUID] = fk("purchases.id", ondelete="CASCADE")
    ingredient_id: Mapped[uuid.UUID] = fk("ingredients.id")
    qty: Mapped[Decimal] = mapped_column(Numeric(18, 3), nullable=False)
    unit_cost_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)  # per kg / L / pc
    line_total_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)


class InventoryEntry(TenantMixin, Base):
    """Single append-only stock ledger. Unique source key makes postings idempotent (TDD §4.3)."""

    __tablename__ = "inventory_entries"
    __table_args__ = (
        UniqueConstraint("tenant_id", "source_type", "source_id", "ingredient_id", "kind"),
        Index("ix_inventory_entries_branch_ing_time", "branch_id", "ingredient_id", "occurred_at"),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    branch_id: Mapped[uuid.UUID] = fk("branches.id", index=False)
    ingredient_id: Mapped[uuid.UUID] = fk("ingredients.id", index=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)  # RECEIPT SALE WASTE COUNT_ADJUST REVERSAL
    qty_delta: Mapped[Decimal] = mapped_column(Numeric(18, 3), nullable=False)
    unit_cost_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)
    source_type: Mapped[str] = mapped_column(String(20), nullable=False)
    source_id: Mapped[uuid.UUID] = mapped_column(nullable=False)
    reason: Mapped[str | None] = mapped_column(String(200))
    actor_id: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
