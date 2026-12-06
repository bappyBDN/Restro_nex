"""Stock ledger postings. Theoretical consumption posts when an item reaches READY (TDD ADR-09)."""
import uuid
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Ingredient, InventoryEntry, MenuItem, OrderItem, RecipeLine


def cost_of(ing: Ingredient, qty: Decimal | float) -> int:
    """Paisa value of `qty` base units (g/ml/pcs) at the ingredient's per-kg/L/pc cost."""
    q = Decimal(str(qty))
    per = Decimal(ing.unit_cost_paisa) / (Decimal(1) if ing.unit == "pcs" else Decimal(1000))
    return int((q * per).to_integral_value())


def recipe_cost(db: Session, menu_item_id: uuid.UUID) -> int:
    rows = db.execute(
        select(RecipeLine.qty, Ingredient).join(Ingredient, Ingredient.id == RecipeLine.ingredient_id)
        .where(RecipeLine.menu_item_id == menu_item_id)
    ).all()
    return sum(cost_of(ing, q) for q, ing in rows)


def recipe_costs(db: Session, tenant_id: uuid.UUID) -> dict[uuid.UUID, int]:
    rows = db.execute(
        select(RecipeLine.menu_item_id, RecipeLine.qty, Ingredient)
        .join(Ingredient, Ingredient.id == RecipeLine.ingredient_id)
        .where(Ingredient.tenant_id == tenant_id)
    ).all()
    out: dict[uuid.UUID, int] = {}
    for mid, q, ing in rows:
        out[mid] = out.get(mid, 0) + cost_of(ing, q)
    return out


def _post(db: Session, *, tenant_id, branch_id, ing: Ingredient, kind: str, qty: Decimal, source_type: str,
          source_id: uuid.UUID, reason: str | None = None, actor_id=None) -> bool:
    exists = db.scalar(select(InventoryEntry.id).where(
        InventoryEntry.tenant_id == tenant_id, InventoryEntry.source_type == source_type,
        InventoryEntry.source_id == source_id, InventoryEntry.ingredient_id == ing.id, InventoryEntry.kind == kind))
    if exists:
        return False  # idempotent replay
    db.add(InventoryEntry(tenant_id=tenant_id, branch_id=branch_id, ingredient_id=ing.id, kind=kind, qty_delta=qty,
                          unit_cost_paisa=ing.unit_cost_paisa, source_type=source_type, source_id=source_id,
                          reason=reason, actor_id=actor_id))
    return True


def _recipe(db: Session, menu_item_id: uuid.UUID):
    return db.execute(
        select(RecipeLine.qty, Ingredient).join(Ingredient, Ingredient.id == RecipeLine.ingredient_id)
        .where(RecipeLine.menu_item_id == menu_item_id)
    ).all()


def post_sale(db: Session, item: OrderItem, branch_id: uuid.UUID, actor_id=None) -> None:
    for q, ing in _recipe(db, item.menu_item_id):
        _post(db, tenant_id=item.tenant_id, branch_id=branch_id, ing=ing, kind="SALE", qty=-(q * item.qty),
              source_type="order_item", source_id=item.id, reason=item.item_name, actor_id=actor_id)


def post_item_waste(db: Session, item: OrderItem, branch_id: uuid.UUID, reason: str, actor_id=None) -> int:
    """Food was made (or started) and thrown away. If its sale usage was already posted, reclassify it."""
    already = db.scalar(select(func.count()).select_from(InventoryEntry).where(
        InventoryEntry.source_type == "order_item", InventoryEntry.source_id == item.id, InventoryEntry.kind == "SALE"))
    total = 0
    for q, ing in _recipe(db, item.menu_item_id):
        qty = q * item.qty
        if already:
            _post(db, tenant_id=item.tenant_id, branch_id=branch_id, ing=ing, kind="REVERSAL", qty=qty,
                  source_type="order_item", source_id=item.id, reason="Reclassified as waste", actor_id=actor_id)
        _post(db, tenant_id=item.tenant_id, branch_id=branch_id, ing=ing, kind="WASTE", qty=-qty,
              source_type="order_item_waste", source_id=item.id, reason=reason, actor_id=actor_id)
        total += cost_of(ing, qty)
    return total


def stock_levels(db: Session, tenant_id: uuid.UUID, branch_id: uuid.UUID) -> dict[uuid.UUID, Decimal]:
    rows = db.execute(
        select(InventoryEntry.ingredient_id, func.coalesce(func.sum(InventoryEntry.qty_delta), 0))
        .where(InventoryEntry.tenant_id == tenant_id, InventoryEntry.branch_id == branch_id)
        .group_by(InventoryEntry.ingredient_id)
    ).all()
    return {r[0]: Decimal(r[1]) for r in rows}


def menu_item_name(db: Session, menu_item_id) -> str:
    m = db.get(MenuItem, menu_item_id)
    return m.name_en if m else "item"
