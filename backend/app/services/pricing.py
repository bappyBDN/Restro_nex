"""Deterministic bill calculator (TDD §3.3). Integer paisa throughout, same inputs → same bill.

Order of operations: lines → discount → service charge → VAT → round half-up to ৳1 (rounding stored as its own line).
"""
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.deps import ApiError
from app.models import ItemVariant, MenuItem, ModifierGroup, ModifierOption


def _pct(amount: int, bp: int) -> int:
    return (amount * bp + 5000) // 10000 if amount >= 0 else -((-amount * bp + 5000) // 10000)


def calc_bill(subtotal: int, discount: int, sc_bp: int, vat_bp: int) -> dict:
    discount = max(0, min(discount, subtotal))
    net = subtotal - discount
    sc = _pct(net, sc_bp)
    vat = _pct(net + sc, vat_bp)
    raw = net + sc + vat
    total = ((raw + 50) // 100) * 100
    return {
        "subtotal": subtotal, "discount": discount, "service_charge": sc, "vat": vat,
        "rounding": total - raw, "total": total, "vat_rate_bp": vat_bp, "service_charge_bp": sc_bp,
    }


def discount_active(item: MenuItem, now: datetime | None = None) -> bool:
    if not item.discount_kind or not item.discount_value:
        return False
    now = now or datetime.now(timezone.utc)
    if item.discount_starts_at and now < item.discount_starts_at:
        return False
    if item.discount_ends_at and now >= item.discount_ends_at:
        return False
    return True


def discounted(price: int, item: MenuItem, now: datetime | None = None) -> int:
    """Price of one dish/size after the item's discount (if running). Never below ৳0; whole paisa, half-up."""
    if not discount_active(item, now):
        return price
    if item.discount_kind == "PERCENT":
        return max(0, price - _pct(price, int(item.discount_value) * 100))
    return max(0, price - int(item.discount_value))


@dataclass
class PricedLine:
    item: MenuItem
    variant: ItemVariant | None
    options: list[tuple[ModifierGroup, ModifierOption]]
    qty: int
    note: str | None
    unit_price: int
    summary: str = ""
    extra: dict = field(default_factory=dict)

    @property
    def line_total(self) -> int:
        return self.unit_price * self.qty


def clean_note(note: str | None, limit: int) -> str | None:
    if not note:
        return None
    text = " ".join(str(note).split())
    return text[:limit] or None


def price_lines(db: Session, tenant_id: uuid.UUID, lines: list[dict]) -> list[PricedLine]:
    """Validate a cart against the live menu and snapshot prices (FR-012 mandatory modifiers, FR-023 86)."""
    if not lines:
        raise ApiError(400, "VALIDATION_FAILED", "The cart is empty")
    out: list[PricedLine] = []
    for raw in lines:
        try:
            item_id = uuid.UUID(str(raw["menu_item_id"]))
        except (KeyError, ValueError):
            raise ApiError(400, "VALIDATION_FAILED", "Invalid menu item")
        qty = int(raw.get("qty") or 1)
        if qty < 1 or qty > 99:
            raise ApiError(400, "VALIDATION_FAILED", "Quantity must be between 1 and 99")
        item = db.get(MenuItem, item_id)
        if not item or item.tenant_id != tenant_id or item.is_archived:
            raise ApiError(400, "VALIDATION_FAILED", "An item in the cart is no longer on the menu")
        if not item.is_available:
            raise ApiError(409, "ITEM_SOLD_OUT", f"{item.name_en} is sold out — please remove it", {"menu_item_id": str(item.id)})

        variants = db.scalars(select(ItemVariant).where(ItemVariant.item_id == item.id, ItemVariant.is_active.is_(True))
                              .order_by(ItemVariant.sort)).all()
        variant = None
        if variants:
            vid = raw.get("variant_id")
            variant = next((v for v in variants if str(v.id) == str(vid)), None) if vid else variants[0]
            if variant is None:
                raise ApiError(400, "VALIDATION_FAILED", f"Choose a valid size for {item.name_en}")

        groups = db.scalars(select(ModifierGroup).where(ModifierGroup.item_id == item.id).order_by(ModifierGroup.sort)).all()
        chosen_ids = {str(o) for o in (raw.get("option_ids") or [])}
        chosen: list[tuple[ModifierGroup, ModifierOption]] = []
        for g in groups:
            opts = db.scalars(select(ModifierOption).where(ModifierOption.group_id == g.id, ModifierOption.is_active.is_(True))
                              .order_by(ModifierOption.sort)).all()
            sel = [o for o in opts if str(o.id) in chosen_ids]
            limit = 1 if g.selection == "single" else max(1, g.max_select)
            if g.is_required and not sel:
                raise ApiError(400, "MODIFIER_REQUIRED", f"Choose {g.name_en} for {item.name_en}")
            if len(sel) > limit:
                raise ApiError(400, "VALIDATION_FAILED", f"Too many choices for {g.name_en}")
            chosen += [(g, o) for o in sel]

        list_price = variant.price_paisa if variant else item.base_price_paisa
        unit = discounted(list_price, item) + sum(o.price_delta_paisa for _, o in chosen)
        parts = []
        if variant and len(variants) > 1:
            parts.append(variant.name)
        for g, o in chosen:
            parts.append(f"{g.name_en}: {o.name}" if g.selection == "single" else f"+ {o.name}")
        out.append(PricedLine(item=item, variant=variant, options=chosen, qty=qty,
                              note=clean_note(raw.get("note"), 200), unit_price=unit, summary=" · ".join(parts)))
    return out
