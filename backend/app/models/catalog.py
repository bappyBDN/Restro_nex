"""Catalog: kitchen stations, categories, menu items, sizes, add-on groups, tags, price history."""
import uuid
from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, Integer, LargeBinary, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from .base import TenantMixin, TimestampMixin, fk, utcnow, uuid_pk


class Station(TenantMixin, TimestampMixin, Base):
    __tablename__ = "stations"
    __table_args__ = (UniqueConstraint("branch_id", "code"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    branch_id: Mapped[uuid.UUID] = fk("branches.id")
    code: Mapped[str] = mapped_column(String(20), nullable=False)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    capacity: Mapped[int] = mapped_column(Integer, default=8, nullable=False)
    sort: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class MenuCategory(TenantMixin, TimestampMixin, Base):
    __tablename__ = "menu_categories"
    __table_args__ = (UniqueConstraint("tenant_id", "name_en"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    name_en: Mapped[str] = mapped_column(String(80), nullable=False)
    name_bn: Mapped[str | None] = mapped_column(String(80))
    sort: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class MenuTag(TenantMixin, Base):
    __tablename__ = "menu_tags"
    __table_args__ = (UniqueConstraint("tenant_id", "key"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    key: Mapped[str] = mapped_column(String(30), nullable=False)
    label: Mapped[str] = mapped_column(String(40), nullable=False)
    color: Mapped[str] = mapped_column(String(20), default="#EDE9FE", nullable=False)


class MenuItem(TenantMixin, TimestampMixin, Base):
    __tablename__ = "menu_items"
    id: Mapped[uuid.UUID] = uuid_pk()
    category_id: Mapped[uuid.UUID] = fk("menu_categories.id")
    station_id: Mapped[uuid.UUID | None] = fk("stations.id", nullable=True)
    sku: Mapped[str | None] = mapped_column(String(40))
    name_en: Mapped[str] = mapped_column(String(120), nullable=False)
    name_bn: Mapped[str | None] = mapped_column(String(120))
    description_en: Mapped[str | None] = mapped_column(Text)
    description_bn: Mapped[str | None] = mapped_column(Text)
    emoji: Mapped[str | None] = mapped_column(String(8))
    image_url: Mapped[str | None] = mapped_column(Text)
    image_id: Mapped[uuid.UUID | None] = fk("menu_images.id", nullable=True, ondelete="SET NULL")
    allergens: Mapped[str | None] = mapped_column(String(200))
    base_price_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)
    prep_minutes: Mapped[int] = mapped_column(Integer, default=10, nullable=False)
    sort: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_available: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Item discount (set by owner/manager). PERCENT: value is whole percent 1–90. FLAT: value is paisa off each unit.
    # Applies to the dish/size price (not add-ons) while now is inside [starts_at, ends_at); open-ended when a bound is null.
    discount_kind: Mapped[str | None] = mapped_column(String(8))
    discount_value: Mapped[int | None] = mapped_column(BigInteger)
    discount_starts_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    discount_ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class MenuItemTag(Base):
    __tablename__ = "menu_item_tags"
    item_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("menu_items.id", ondelete="CASCADE"), primary_key=True)
    tag_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("menu_tags.id", ondelete="CASCADE"), primary_key=True)


class ItemVariant(Base):
    """Sizes (Regular / Large / Family). When present, the variant price replaces the base price."""

    __tablename__ = "item_variants"
    id: Mapped[uuid.UUID] = uuid_pk()
    item_id: Mapped[uuid.UUID] = fk("menu_items.id", ondelete="CASCADE")
    name: Mapped[str] = mapped_column(String(60), nullable=False)
    price_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sort: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class ModifierGroup(Base):
    __tablename__ = "modifier_groups"
    id: Mapped[uuid.UUID] = uuid_pk()
    item_id: Mapped[uuid.UUID] = fk("menu_items.id", ondelete="CASCADE")
    name_en: Mapped[str] = mapped_column(String(60), nullable=False)
    name_bn: Mapped[str | None] = mapped_column(String(60))
    selection: Mapped[str] = mapped_column(String(10), default="single", nullable=False)  # single | multi
    is_required: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    max_select: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    sort: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class ModifierOption(Base):
    __tablename__ = "modifier_options"
    id: Mapped[uuid.UUID] = uuid_pk()
    group_id: Mapped[uuid.UUID] = fk("modifier_groups.id", ondelete="CASCADE")
    name: Mapped[str] = mapped_column(String(60), nullable=False)
    price_delta_paisa: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    sort: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class PriceChange(TenantMixin, Base):
    """Append-only price history (FR-004: price changes never alter past receipts)."""

    __tablename__ = "price_changes"
    id: Mapped[uuid.UUID] = uuid_pk()
    item_id: Mapped[uuid.UUID] = fk("menu_items.id", ondelete="CASCADE")
    variant_id: Mapped[uuid.UUID | None] = fk("item_variants.id", nullable=True, ondelete="SET NULL")
    label: Mapped[str] = mapped_column(String(160), nullable=False)
    old_price_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)
    new_price_paisa: Mapped[int] = mapped_column(BigInteger, nullable=False)
    changed_by: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True)
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)


class MenuImage(TenantMixin, Base):
    """Dish photos stored in the database (bytes + attribution), served by /api/public/images/{id}."""

    __tablename__ = "menu_images"
    id: Mapped[uuid.UUID] = uuid_pk()
    content_type: Mapped[str] = mapped_column(String(40), default="image/jpeg", nullable=False)
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    width: Mapped[int] = mapped_column(Integer, nullable=False)
    height: Mapped[int] = mapped_column(Integer, nullable=False)
    bytes_size: Mapped[int] = mapped_column(Integer, nullable=False)
    source_url: Mapped[str | None] = mapped_column(Text)
    credit: Mapped[str | None] = mapped_column(String(300))  # author · licence (required for CC BY / BY-SA)
    uploaded_by: Mapped[uuid.UUID | None] = fk("staff_users.id", nullable=True, index=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
