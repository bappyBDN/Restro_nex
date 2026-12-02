"""Inventory (FR-035–038): ingredients, recipes, suppliers, goods receiving, waste, counts, stock ledger."""
import uuid
from decimal import Decimal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import Actor, ApiError, approve_with_pin, audit, get_owned, require, require_any
from app.core.utils import taka
from app.models import Ingredient, InventoryEntry, MenuItem, Purchase, PurchaseLine, RecipeLine, StaffUser, Supplier
from app.services.inventory import cost_of, stock_levels

router = APIRouter(prefix="/inventory", tags=["inventory"])


def _f(d) -> float:
    return float(d) if d is not None else 0.0


@router.get("/ingredients")
def ingredients(actor: Actor = Depends(require_any("inventory.view", "menu.edit")), db: Session = Depends(get_db)):
    levels = stock_levels(db, actor.tenant_id, actor.branch_id)
    rows = db.scalars(select(Ingredient).where(Ingredient.tenant_id == actor.tenant_id, Ingredient.is_active.is_(True))
                      .order_by(Ingredient.name)).all()
    last_sup: dict = {}
    for ing_id, sname, at in db.execute(select(PurchaseLine.ingredient_id, Supplier.name, Purchase.purchased_at)
                                       .join(Purchase, Purchase.id == PurchaseLine.purchase_id)
                                       .outerjoin(Supplier, Supplier.id == Purchase.supplier_id)
                                       .where(Purchase.tenant_id == actor.tenant_id).order_by(Purchase.purchased_at)).all():
        last_sup[ing_id] = {"supplier": sname or "Market", "at": at.isoformat()}
    out = []
    for i in rows:
        stock = levels.get(i.id, Decimal(0))
        out.append({"id": i.id, "name": i.name, "unit": i.unit, "unit_cost_paisa": i.unit_cost_paisa,
                    "min_stock": _f(i.min_stock), "stock": _f(stock), "value_paisa": cost_of(i, max(stock, Decimal(0))),
                    "low": stock < i.min_stock, "last_purchase": last_sup.get(i.id)})
    return out


class IngredientIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    unit: str = "g"
    unit_cost_paisa: int = Field(ge=0)
    min_stock: float = Field(default=0, ge=0)


@router.post("/ingredients")
def create_ingredient(body: IngredientIn, actor: Actor = Depends(require("inventory.manage")), db: Session = Depends(get_db)):
    if body.unit not in ("g", "ml", "pcs"):
        raise ApiError(400, "VALIDATION_FAILED", "Unit must be g, ml or pcs")
    if db.scalar(select(Ingredient.id).where(Ingredient.tenant_id == actor.tenant_id, Ingredient.name == body.name.strip())):
        raise ApiError(409, "DUPLICATE", "Ingredient already exists")
    i = Ingredient(tenant_id=actor.tenant_id, name=body.name.strip(), unit=body.unit, unit_cost_paisa=body.unit_cost_paisa,
                   min_stock=Decimal(str(body.min_stock)))
    db.add(i)
    db.commit()
    return {"id": i.id}


@router.put("/ingredients/{ing_id}")
def update_ingredient(ing_id: str, body: IngredientIn, actor: Actor = Depends(require("inventory.manage")), db: Session = Depends(get_db)):
    i = get_owned(db, Ingredient, ing_id, actor.tenant_id, "Ingredient")
    i.name, i.min_stock = body.name.strip(), Decimal(str(body.min_stock))
    if i.unit_cost_paisa != body.unit_cost_paisa:
        audit(db, actor.tenant_id, actor.user, "inventory.cost", f"{i.name} cost {taka(i.unit_cost_paisa)} → {taka(body.unit_cost_paisa)}")
        i.unit_cost_paisa = body.unit_cost_paisa
    db.commit()
    return {"ok": True}


@router.get("/ledger")
def ledger(ingredient_id: str | None = None, limit: int = Query(150, le=500),
           actor: Actor = Depends(require("inventory.view")), db: Session = Depends(get_db)):
    q = select(InventoryEntry, Ingredient).join(Ingredient, Ingredient.id == InventoryEntry.ingredient_id).where(
        InventoryEntry.tenant_id == actor.tenant_id, InventoryEntry.branch_id == actor.branch_id)
    if ingredient_id:
        q = q.where(InventoryEntry.ingredient_id == uuid.UUID(ingredient_id))
    rows = db.execute(q.order_by(InventoryEntry.occurred_at.desc()).limit(limit)).all()
    names = {u.id: u.full_name for u in db.scalars(select(StaffUser).where(StaffUser.tenant_id == actor.tenant_id)).all()}
    return [{"id": e.id, "at": e.occurred_at.isoformat(), "ingredient": i.name, "unit": i.unit, "kind": e.kind,
             "qty": _f(e.qty_delta), "value_paisa": cost_of(i, abs(e.qty_delta)) * (1 if e.qty_delta >= 0 else -1),
             "reason": e.reason, "by": names.get(e.actor_id)} for e, i in rows]


# ---------- suppliers & purchases ----------
@router.get("/suppliers")
def suppliers(actor: Actor = Depends(require("inventory.view")), db: Session = Depends(get_db)):
    rows = db.scalars(select(Supplier).where(Supplier.tenant_id == actor.tenant_id).order_by(Supplier.name)).all()
    dues = {}
    for p in db.scalars(select(Purchase).where(Purchase.tenant_id == actor.tenant_id, Purchase.is_paid.is_(False))).all():
        dues[p.supplier_id] = dues.get(p.supplier_id, 0) + p.total_paisa
    return [{"id": s.id, "name": s.name, "phone": s.phone, "bin_no": s.bin_no, "address": s.address,
             "due_paisa": dues.get(s.id, 0)} for s in rows]


class SupplierIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    phone: str | None = None
    bin_no: str | None = None
    address: str | None = None


@router.post("/suppliers")
def create_supplier(body: SupplierIn, actor: Actor = Depends(require("inventory.manage")), db: Session = Depends(get_db)):
    s = Supplier(tenant_id=actor.tenant_id, **body.model_dump())
    db.add(s)
    db.commit()
    return {"id": s.id}


@router.get("/purchases")
def purchases(actor: Actor = Depends(require("inventory.view")), db: Session = Depends(get_db)):
    rows = db.execute(select(Purchase, Supplier.name).outerjoin(Supplier, Supplier.id == Purchase.supplier_id)
                      .where(Purchase.tenant_id == actor.tenant_id).order_by(Purchase.purchased_at.desc()).limit(100)).all()
    out = []
    for p, sname in rows:
        lines = db.execute(select(PurchaseLine, Ingredient).join(Ingredient, Ingredient.id == PurchaseLine.ingredient_id)
                           .where(PurchaseLine.purchase_id == p.id)).all()
        out.append({"id": p.id, "at": p.purchased_at.isoformat(), "supplier": sname or "Market (no supplier)",
                    "total_paisa": p.total_paisa, "is_paid": p.is_paid, "note": p.note,
                    "lines": [{"ingredient": i.name, "unit": i.unit, "qty": _f(l.qty), "unit_cost_paisa": l.unit_cost_paisa,
                               "line_total_paisa": l.line_total_paisa} for l, i in lines]})
    return out


class PurchaseLineIn(BaseModel):
    ingredient_id: str
    qty: float = Field(gt=0)
    unit_cost_paisa: int = Field(ge=0)  # per kg / L / pc


class PurchaseIn(BaseModel):
    supplier_id: str | None = None
    is_paid: bool = True
    note: str | None = None
    lines: list[PurchaseLineIn] = Field(min_length=1)


@router.post("/purchases")
def receive_goods(body: PurchaseIn, actor: Actor = Depends(require("inventory.manage")), db: Session = Depends(get_db)):
    sup = get_owned(db, Supplier, body.supplier_id, actor.tenant_id, "Supplier") if body.supplier_id else None
    levels = stock_levels(db, actor.tenant_id, actor.branch_id)
    p = Purchase(tenant_id=actor.tenant_id, branch_id=actor.branch_id, supplier_id=sup.id if sup else None, total_paisa=0,
                 is_paid=body.is_paid, note=body.note, created_by=actor.user.id)
    db.add(p)
    db.flush()
    total = 0
    for ln in body.lines:
        ing = get_owned(db, Ingredient, ln.ingredient_id, actor.tenant_id, "Ingredient")
        qty = Decimal(str(ln.qty))
        line_total = int(qty * Decimal(ln.unit_cost_paisa) / (1 if ing.unit == "pcs" else 1000))
        db.add(PurchaseLine(purchase_id=p.id, ingredient_id=ing.id, qty=qty, unit_cost_paisa=ln.unit_cost_paisa,
                            line_total_paisa=line_total))
        # weighted-average cost, never retroactive (FR-035)
        old = max(levels.get(ing.id, Decimal(0)), Decimal(0))
        if old + qty > 0:
            ing.unit_cost_paisa = int((old * ing.unit_cost_paisa + qty * ln.unit_cost_paisa) / (old + qty))
        db.add(InventoryEntry(tenant_id=actor.tenant_id, branch_id=actor.branch_id, ingredient_id=ing.id, kind="RECEIPT",
                              qty_delta=qty, unit_cost_paisa=ln.unit_cost_paisa, source_type="purchase", source_id=p.id,
                              reason=f"Purchase{' from ' + sup.name if sup else ''}", actor_id=actor.user.id))
        total += line_total
    p.total_paisa = total
    audit(db, actor.tenant_id, actor.user, "inventory.receive", f"Received goods {taka(total)}" + (f" from {sup.name}" if sup else ""),
          "purchase", p.id)
    db.commit()
    return {"id": p.id, "total_paisa": total}


@router.post("/purchases/{purchase_id}/pay")
def pay_purchase(purchase_id: str, actor: Actor = Depends(require("inventory.manage")), db: Session = Depends(get_db)):
    p = get_owned(db, Purchase, purchase_id, actor.tenant_id, "Purchase")
    p.is_paid = True
    audit(db, actor.tenant_id, actor.user, "inventory.supplier_pay", f"Paid purchase {taka(p.total_paisa)}", "purchase", p.id)
    db.commit()
    return {"ok": True}


# ---------- waste & counts ----------
class WasteIn(BaseModel):
    ingredient_id: str
    qty: float = Field(gt=0)
    reason: str = Field(min_length=2, max_length=100)


@router.post("/waste")
def record_waste(body: WasteIn, actor: Actor = Depends(require("inventory.manage")), db: Session = Depends(get_db)):
    ing = get_owned(db, Ingredient, body.ingredient_id, actor.tenant_id, "Ingredient")
    qty = Decimal(str(body.qty))
    eid = uuid.uuid4()
    db.add(InventoryEntry(tenant_id=actor.tenant_id, branch_id=actor.branch_id, ingredient_id=ing.id, kind="WASTE",
                          qty_delta=-qty, unit_cost_paisa=ing.unit_cost_paisa, source_type="waste", source_id=eid,
                          reason=body.reason, actor_id=actor.user.id))
    audit(db, actor.tenant_id, actor.user, "inventory.waste", f"Waste {body.qty:g} {ing.unit} {ing.name} ({taka(cost_of(ing, qty))}): {body.reason}")
    db.commit()
    return {"ok": True, "cost_paisa": cost_of(ing, qty)}


class CountLine(BaseModel):
    ingredient_id: str
    physical_qty: float = Field(ge=0)


class CountIn(BaseModel):
    lines: list[CountLine] = Field(min_length=1)
    approver_pin: str | None = None


@router.post("/counts")
def post_count(body: CountIn, actor: Actor = Depends(require("inventory.manage")), db: Session = Depends(get_db)):
    """Blind count → variance per SKU in units and taka; big differences need a second approver (FR-038, AT-17)."""
    levels = stock_levels(db, actor.tenant_id, actor.branch_id)
    count_id = uuid.uuid4()
    result, big = [], 0
    for ln in body.lines:
        ing = get_owned(db, Ingredient, ln.ingredient_id, actor.tenant_id, "Ingredient")
        book = levels.get(ing.id, Decimal(0))
        diff = Decimal(str(ln.physical_qty)) - book
        value = cost_of(ing, abs(diff)) * (1 if diff >= 0 else -1)
        if abs(value) > 50000:
            big += 1
        result.append((ing, book, diff, value))
    approver = approve_with_pin(db, actor, body.approver_pin, "finance.approve") if big else None
    for ing, book, diff, value in result:
        if diff != 0:
            db.add(InventoryEntry(tenant_id=actor.tenant_id, branch_id=actor.branch_id, ingredient_id=ing.id, kind="COUNT_ADJUST",
                                  qty_delta=diff, unit_cost_paisa=ing.unit_cost_paisa, source_type="count", source_id=count_id,
                                  reason="Stock count" + (f" · approved by {approver.full_name}" if approver else ""),
                                  actor_id=actor.user.id))
    total = sum(v for *_, v in result)
    audit(db, actor.tenant_id, actor.user, "inventory.count", f"Stock count posted · {len(result)} items · variance {taka(total)}",
          "count", count_id)
    db.commit()
    return {"lines": [{"ingredient": i.name, "unit": i.unit, "book": _f(b), "variance": _f(d), "value_paisa": v} for i, b, d, v in result],
            "total_variance_paisa": total}


# ---------- recipes ----------
@router.get("/recipes/{menu_item_id}")
def get_recipe(menu_item_id: str, actor: Actor = Depends(require_any("inventory.view", "menu.edit")), db: Session = Depends(get_db)):
    m = get_owned(db, MenuItem, menu_item_id, actor.tenant_id, "Menu item")
    rows = db.execute(select(RecipeLine, Ingredient).join(Ingredient, Ingredient.id == RecipeLine.ingredient_id)
                      .where(RecipeLine.menu_item_id == m.id).order_by(Ingredient.name)).all()
    lines = [{"ingredient_id": i.id, "ingredient": i.name, "unit": i.unit, "qty": _f(r.qty), "cost_paisa": cost_of(i, r.qty)}
             for r, i in rows]
    cost = sum(l["cost_paisa"] for l in lines)
    return {"menu_item_id": m.id, "name": m.name_en, "price_paisa": m.base_price_paisa, "lines": lines, "cost_paisa": cost,
            "food_cost_pct": round(100 * cost / m.base_price_paisa, 1) if m.base_price_paisa else 0}


class RecipeLineIn(BaseModel):
    ingredient_id: str
    qty: float = Field(gt=0)


class RecipeIn(BaseModel):
    lines: list[RecipeLineIn]


@router.put("/recipes/{menu_item_id}")
def set_recipe(menu_item_id: str, body: RecipeIn, actor: Actor = Depends(require_any("inventory.manage", "menu.edit")),
               db: Session = Depends(get_db)):
    m = get_owned(db, MenuItem, menu_item_id, actor.tenant_id, "Menu item")
    for r in db.scalars(select(RecipeLine).where(RecipeLine.menu_item_id == m.id)).all():
        db.delete(r)
    db.flush()
    seen = set()
    for ln in body.lines:
        ing = get_owned(db, Ingredient, ln.ingredient_id, actor.tenant_id, "Ingredient")
        if ing.id in seen:
            continue
        seen.add(ing.id)
        db.add(RecipeLine(menu_item_id=m.id, ingredient_id=ing.id, qty=Decimal(str(ln.qty))))
    audit(db, actor.tenant_id, actor.user, "inventory.recipe", f"Recipe for {m.name_en} updated ({len(seen)} ingredients)", "menu_item", m.id)
    db.commit()
    return get_recipe(menu_item_id, actor, db)
