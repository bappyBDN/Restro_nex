"""Menu manager (FR-012, FR-023): categories, items, sizes, add-ons, tags, quick price edits, 86, history."""
import uuid

from fastapi import APIRouter, Depends, File, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import Actor, ApiError, audit, get_owned, require, require_any
from app.core.utils import taka
from app.models import (
    MenuImage, Branch, ItemVariant, MenuCategory, MenuItem, MenuItemTag, MenuTag, ModifierGroup, ModifierOption, Order, OrderItem,
    PriceChange, StaffUser, Station, TableSession,
)
from app.services import images as image_svc, mailer, tasks
from app.services.inventory import recipe_costs
from app.services.pricing import discount_active, discounted
from datetime import datetime

router = APIRouter(prefix="/menu", tags=["menu"])


def bump_menu(db: Session, actor: Actor) -> int:
    b = db.get(Branch, actor.branch_id)
    b.menu_version += 1
    return b.menu_version


def serialize_menu(db: Session, tenant_id: uuid.UUID, *, public: bool = False, include_archived: bool = False) -> dict:
    cats = db.scalars(select(MenuCategory).where(MenuCategory.tenant_id == tenant_id).order_by(MenuCategory.sort, MenuCategory.name_en)).all()
    tags = db.scalars(select(MenuTag).where(MenuTag.tenant_id == tenant_id).order_by(MenuTag.key)).all()
    tag_by_id = {t.id: t for t in tags}
    q = select(MenuItem).where(MenuItem.tenant_id == tenant_id)
    if not include_archived:
        q = q.where(MenuItem.is_archived.is_(False))
    items = db.scalars(q.order_by(MenuItem.sort, MenuItem.name_en)).all()
    ids = [i.id for i in items]
    variants, groups, options, item_tags = {}, {}, {}, {}
    if ids:
        for v in db.scalars(select(ItemVariant).where(ItemVariant.item_id.in_(ids), ItemVariant.is_active.is_(True)).order_by(ItemVariant.sort)).all():
            variants.setdefault(v.item_id, []).append(v)
        gs = db.scalars(select(ModifierGroup).where(ModifierGroup.item_id.in_(ids)).order_by(ModifierGroup.sort)).all()
        for g in gs:
            groups.setdefault(g.item_id, []).append(g)
        if gs:
            for o in db.scalars(select(ModifierOption).where(ModifierOption.group_id.in_([g.id for g in gs]),
                                                             ModifierOption.is_active.is_(True)).order_by(ModifierOption.sort)).all():
                options.setdefault(o.group_id, []).append(o)
        for it in db.scalars(select(MenuItemTag).where(MenuItemTag.item_id.in_(ids))).all():
            item_tags.setdefault(it.item_id, []).append(it.tag_id)
    costs = {} if public else recipe_costs(db, tenant_id)
    stations = {s.id: s for s in db.scalars(select(Station).where(Station.tenant_id == tenant_id)).all()}
    img_ids = [i.image_id for i in items if i.image_id]
    credits = dict(db.execute(select(MenuImage.id, MenuImage.credit).where(MenuImage.id.in_(img_ids))).all()) if img_ids else {}

    def item_view(m: MenuItem) -> dict:
        vs = variants.get(m.id, [])
        price_from = min([v.price_paisa for v in vs] or [m.base_price_paisa])
        on = discount_active(m)
        d = {
            "id": m.id, "category_id": m.category_id, "name_en": m.name_en, "name_bn": m.name_bn,
            "description_en": m.description_en, "description_bn": m.description_bn, "emoji": m.emoji,
            "image_url": m.image_url, "image_credit": credits.get(m.image_id), "allergens": m.allergens, "base_price_paisa": m.base_price_paisa,
            "price_from_paisa": price_from, "is_available": m.is_available, "prep_minutes": m.prep_minutes,
            "tags": [tag_by_id[t].key for t in item_tags.get(m.id, []) if t in tag_by_id],
            "variants": [{"id": v.id, "name": v.name, "price_paisa": v.price_paisa, "final_price_paisa": discounted(v.price_paisa, m)} for v in vs],
            # what the guest pays now (equals the list price when no discount is running)
            "final_price_paisa": discounted(m.base_price_paisa, m), "price_from_final_paisa": discounted(price_from, m),
            "discount": ({"kind": m.discount_kind, "value": m.discount_value, "ends_at": m.discount_ends_at} if on else None),
            "groups": [{"id": g.id, "name_en": g.name_en, "name_bn": g.name_bn, "selection": g.selection,
                        "is_required": g.is_required, "max_select": g.max_select,
                        "options": [{"id": o.id, "name": o.name, "price_delta_paisa": o.price_delta_paisa}
                                    for o in options.get(g.id, [])]} for g in groups.get(m.id, [])],
        }
        if not public:
            st = stations.get(m.station_id)
            d["discount_setting"] = ({"kind": m.discount_kind, "value": m.discount_value, "starts_at": m.discount_starts_at,
                                      "ends_at": m.discount_ends_at, "active": on} if m.discount_kind else None)
            d.update({"station_id": m.station_id, "station_name": st.name if st else None, "sku": m.sku,
                      "sort": m.sort, "is_archived": m.is_archived, "cost_paisa": costs.get(m.id, 0)})
        return d

    out = {
        "categories": [{"id": c.id, "name_en": c.name_en, "name_bn": c.name_bn, "sort": c.sort, "is_active": c.is_active}
                       for c in cats if c.is_active or not public],
        "tags": [{"key": t.key, "label": t.label, "color": t.color} for t in tags],
        "items": [item_view(m) for m in items],
    }
    if not public:
        out["stations"] = [{"id": s.id, "code": s.code, "name": s.name} for s in sorted(stations.values(), key=lambda s: s.sort)]
    return out


@router.get("")
def get_menu(include_archived: bool = False, actor: Actor = Depends(require_any("menu.view", "pos.use", "kitchen.use")),
             db: Session = Depends(get_db)):
    data = serialize_menu(db, actor.tenant_id, include_archived=include_archived)
    data["menu_version"] = actor.branch.menu_version
    if not actor.can("menu.view"):
        for i in data["items"]:
            i.pop("cost_paisa", None)
    return data


# ---------- categories ----------
class CategoryIn(BaseModel):
    name_en: str = Field(min_length=1, max_length=80)
    name_bn: str | None = None
    sort: int | None = None
    is_active: bool = True


@router.post("/categories")
def create_category(body: CategoryIn, actor: Actor = Depends(require("menu.edit")), db: Session = Depends(get_db)):
    if db.scalar(select(MenuCategory.id).where(MenuCategory.tenant_id == actor.tenant_id, MenuCategory.name_en == body.name_en.strip())):
        raise ApiError(409, "DUPLICATE", "A category with this name already exists")
    sort = body.sort if body.sort is not None else (db.scalar(select(func.max(MenuCategory.sort)).where(MenuCategory.tenant_id == actor.tenant_id)) or 0) + 1
    c = MenuCategory(tenant_id=actor.tenant_id, name_en=body.name_en.strip(), name_bn=body.name_bn, sort=sort, is_active=body.is_active)
    db.add(c)
    bump_menu(db, actor)
    db.commit()
    return {"id": c.id}


@router.patch("/categories/{cat_id}")
def update_category(cat_id: str, body: CategoryIn, actor: Actor = Depends(require("menu.edit")), db: Session = Depends(get_db)):
    c = get_owned(db, MenuCategory, cat_id, actor.tenant_id, "Category")
    c.name_en, c.name_bn, c.is_active = body.name_en.strip(), body.name_bn, body.is_active
    if body.sort is not None:
        c.sort = body.sort
    bump_menu(db, actor)
    db.commit()
    return {"ok": True}


@router.delete("/categories/{cat_id}")
def delete_category(cat_id: str, actor: Actor = Depends(require("menu.edit")), db: Session = Depends(get_db)):
    c = get_owned(db, MenuCategory, cat_id, actor.tenant_id, "Category")
    used = db.scalar(select(func.count()).select_from(MenuItem).where(MenuItem.category_id == c.id))
    if used:
        raise ApiError(409, "CATEGORY_NOT_EMPTY", "Move or delete the items in this category first")
    db.delete(c)
    bump_menu(db, actor)
    db.commit()
    return {"ok": True}


# ---------- items ----------
class OptionIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    price_delta_paisa: int = Field(default=0, ge=0)


class GroupIn(BaseModel):
    name_en: str = Field(min_length=1, max_length=60)
    name_bn: str | None = None
    selection: str = "single"
    is_required: bool = False
    max_select: int = 1
    options: list[OptionIn] = []


class VariantIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    price_paisa: int = Field(gt=0)


class ItemIn(BaseModel):
    category_id: str
    station_id: str | None = None
    name_en: str = Field(min_length=1, max_length=120)
    name_bn: str | None = None
    description_en: str | None = None
    description_bn: str | None = None
    emoji: str | None = None
    image_url: str | None = None
    allergens: str | None = None
    base_price_paisa: int = Field(gt=0)
    prep_minutes: int = Field(default=10, ge=0, le=240)
    is_available: bool = True
    tags: list[str] = []
    variants: list[VariantIn] = []
    groups: list[GroupIn] = []
    announce: bool = False


def _apply_item(db: Session, actor: Actor, m: MenuItem, body: ItemIn) -> list[str]:
    get_owned(db, MenuCategory, body.category_id, actor.tenant_id, "Category")
    if body.station_id:
        get_owned(db, Station, body.station_id, actor.tenant_id, "Station")
    for g in body.groups:
        if g.selection not in ("single", "multi"):
            raise ApiError(400, "VALIDATION_FAILED", "Group selection must be single or multi")
        if not g.options:
            raise ApiError(400, "VALIDATION_FAILED", f"“{g.name_en}” needs at least one option")
    if body.image_url and len(body.image_url) > 1_500_000:
        raise ApiError(400, "VALIDATION_FAILED", "Image is too large — use a photo under 1 MB")

    changes: list[str] = []
    old_vars = {v.name: v for v in db.scalars(select(ItemVariant).where(ItemVariant.item_id == m.id)).all()} if m.id else {}
    if m.id and m.base_price_paisa != body.base_price_paisa:
        changes.append(f"{m.name_en}: {taka(m.base_price_paisa)} → {taka(body.base_price_paisa)}")
        db.add(PriceChange(tenant_id=actor.tenant_id, item_id=m.id, label=m.name_en, old_price_paisa=m.base_price_paisa,
                           new_price_paisa=body.base_price_paisa, changed_by=actor.user.id))
    m.category_id = uuid.UUID(body.category_id)
    m.station_id = uuid.UUID(body.station_id) if body.station_id else None
    m.name_en, m.name_bn = body.name_en.strip(), (body.name_bn or None)
    m.description_en, m.description_bn = body.description_en, body.description_bn
    m.emoji, m.image_url, m.allergens = body.emoji, body.image_url, body.allergens
    m.image_id = None
    if body.image_url and body.image_url.startswith("/api/public/images/"):
        try:
            iid = uuid.UUID(body.image_url.rsplit("/", 1)[1])
            img = db.get(MenuImage, iid)
            if img and img.tenant_id == actor.tenant_id:
                m.image_id = img.id
        except ValueError:
            pass
    m.base_price_paisa = body.variants[0].price_paisa if body.variants else body.base_price_paisa
    m.prep_minutes, m.is_available = body.prep_minutes, body.is_available
    db.flush()

    # variants: deactivate removed (order history keeps references), upsert by name
    keep = set()
    for i, v in enumerate(body.variants):
        ex = old_vars.get(v.name)
        if ex:
            if ex.price_paisa != v.price_paisa:
                changes.append(f"{m.name_en} ({v.name}): {taka(ex.price_paisa)} → {taka(v.price_paisa)}")
                db.add(PriceChange(tenant_id=actor.tenant_id, item_id=m.id, variant_id=ex.id, label=f"{m.name_en} · {v.name}",
                                   old_price_paisa=ex.price_paisa, new_price_paisa=v.price_paisa, changed_by=actor.user.id))
            ex.price_paisa, ex.sort, ex.is_active = v.price_paisa, i, True
            keep.add(ex.id)
        else:
            nv = ItemVariant(item_id=m.id, name=v.name, price_paisa=v.price_paisa, sort=i)
            db.add(nv)
            db.flush()
            keep.add(nv.id)
    for v in old_vars.values():
        if v.id not in keep:
            v.is_active = False

    # add-on groups are replaced wholesale; order lines keep name/price snapshots (FK is SET NULL)
    for g in db.scalars(select(ModifierGroup).where(ModifierGroup.item_id == m.id)).all():
        db.delete(g)
    db.flush()
    for gi, g in enumerate(body.groups):
        ng = ModifierGroup(item_id=m.id, name_en=g.name_en, name_bn=g.name_bn, selection=g.selection,
                           is_required=g.is_required, max_select=1 if g.selection == "single" else max(1, min(g.max_select, len(g.options))),
                           sort=gi)
        db.add(ng)
        db.flush()
        for oi, o in enumerate(g.options):
            db.add(ModifierOption(group_id=ng.id, name=o.name, price_delta_paisa=o.price_delta_paisa, sort=oi))

    # tags (normalized m2m)
    for t in db.scalars(select(MenuItemTag).where(MenuItemTag.item_id == m.id)).all():
        db.delete(t)
    db.flush()
    tag_ids = db.scalars(select(MenuTag.id).where(MenuTag.tenant_id == actor.tenant_id, MenuTag.key.in_(body.tags or ["-"]))).all()
    for tid in tag_ids:
        db.add(MenuItemTag(item_id=m.id, tag_id=tid))
    return changes


@router.post("/items")
def create_item(body: ItemIn, actor: Actor = Depends(require("menu.edit")), db: Session = Depends(get_db)):
    m = MenuItem(tenant_id=actor.tenant_id, category_id=uuid.UUID(body.category_id), name_en=body.name_en,
                 base_price_paisa=body.base_price_paisa)
    db.add(m)
    db.flush()
    _apply_item(db, actor, m, body)
    ver = bump_menu(db, actor)
    audit(db, actor.tenant_id, actor.user, "menu.item.create", f"Added {m.name_en} at {taka(m.base_price_paisa)} (menu v{ver})", "menu_item", m.id)
    sent = 0
    if body.announce:
        db.flush()
        sent = mailer.broadcast(db, actor.tenant_id, "NEW_ITEM",
                                {"item": m.name_en, "item_desc": m.description_en or "", "price": taka(m.base_price_paisa)},
                                str(m.id), actor.user.id)
    db.commit()
    return {"id": m.id, "menu_version": ver, "announced_to": sent}


@router.put("/items/{item_id}")
def update_item(item_id: str, body: ItemIn, actor: Actor = Depends(require("menu.edit")), db: Session = Depends(get_db)):
    m = get_owned(db, MenuItem, item_id, actor.tenant_id, "Menu item")
    changes = _apply_item(db, actor, m, body)
    if changes and not actor.can("menu.price"):
        raise ApiError(403, "PERMISSION_DENIED", "Your role can edit dishes but not prices")
    ver = bump_menu(db, actor)
    audit(db, actor.tenant_id, actor.user, "menu.item.update", f"Updated {m.name_en} (menu v{ver})" + (" · " + "; ".join(changes) if changes else ""),
          "menu_item", m.id)
    db.commit()
    return {"ok": True, "menu_version": ver}


class DiscountIn(BaseModel):
    kind: str  # PERCENT | FLAT
    value: int = Field(gt=0)  # percent (1–90) or paisa off per unit
    starts_at: datetime | None = None
    ends_at: datetime | None = None


DISCOUNT_ROLES = ("owner", "manager")


def _discount_actor(actor: Actor) -> None:
    if actor.role.key not in DISCOUNT_ROLES:
        raise ApiError(403, "PERMISSION_DENIED", "Only an owner or manager can set item discounts")


@router.put("/items/{item_id}/discount")
def set_discount(item_id: str, body: DiscountIn, actor: Actor = Depends(require("menu.price")), db: Session = Depends(get_db)):
    """Put a running or scheduled discount on one dish. Orders already placed keep the price they were placed at."""
    _discount_actor(actor)
    m = get_owned(db, MenuItem, item_id, actor.tenant_id, "Menu item")
    kind = body.kind.upper()
    if kind not in ("PERCENT", "FLAT"):
        raise ApiError(400, "VALIDATION_FAILED", "Discount must be a percentage or a fixed amount")
    if kind == "PERCENT" and not 1 <= body.value <= 90:
        raise ApiError(400, "VALIDATION_FAILED", "A percentage discount must be between 1% and 90%")
    vs = db.scalars(select(ItemVariant.price_paisa).where(ItemVariant.item_id == m.id, ItemVariant.is_active.is_(True))).all()
    lowest = min(list(vs) or [m.base_price_paisa])
    if kind == "FLAT" and body.value >= lowest:
        raise ApiError(400, "VALIDATION_FAILED", f"The amount off must be less than the lowest price ({taka(lowest)})")
    for d in (body.starts_at, body.ends_at):
        if d is not None and d.tzinfo is None:
            raise ApiError(400, "VALIDATION_FAILED", "Dates must include a time zone")
    if body.starts_at and body.ends_at and body.ends_at <= body.starts_at:
        raise ApiError(400, "VALIDATION_FAILED", "The end must be after the start")
    m.discount_kind, m.discount_value, m.discount_starts_at, m.discount_ends_at = kind, body.value, body.starts_at, body.ends_at
    ver = bump_menu(db, actor)
    what = f"{body.value}%" if kind == "PERCENT" else taka(body.value)
    audit(db, actor.tenant_id, actor.user, "menu.discount", f"{m.name_en}: {what} off", "menu_item", m.id)
    db.commit()
    return {"ok": True, "menu_version": ver}


@router.delete("/items/{item_id}/discount")
def clear_discount(item_id: str, actor: Actor = Depends(require("menu.price")), db: Session = Depends(get_db)):
    _discount_actor(actor)
    m = get_owned(db, MenuItem, item_id, actor.tenant_id, "Menu item")
    if not m.discount_kind:
        return {"ok": True, "unchanged": True}
    m.discount_kind = m.discount_value = m.discount_starts_at = m.discount_ends_at = None
    ver = bump_menu(db, actor)
    audit(db, actor.tenant_id, actor.user, "menu.discount", f"{m.name_en}: discount removed", "menu_item", m.id)
    db.commit()
    return {"ok": True, "menu_version": ver}


class PriceIn(BaseModel):
    price_paisa: int = Field(gt=0, le=10_000_000_00)
    variant_id: str | None = None


@router.patch("/items/{item_id}/price")
def quick_price(item_id: str, body: PriceIn, actor: Actor = Depends(require("menu.price")), db: Session = Depends(get_db)):
    """One-tap price change from the menu card. Open orders keep the price the guest saw."""
    m = get_owned(db, MenuItem, item_id, actor.tenant_id, "Menu item")
    if body.variant_id:
        v = db.get(ItemVariant, uuid.UUID(body.variant_id))
        if not v or v.item_id != m.id:
            raise ApiError(404, "NOT_FOUND", "Size not found")
        old, label = v.price_paisa, f"{m.name_en} · {v.name}"
        v.price_paisa = body.price_paisa
        first = db.scalars(select(ItemVariant).where(ItemVariant.item_id == m.id, ItemVariant.is_active.is_(True)).order_by(ItemVariant.sort)).first()
        if first and first.id == v.id:
            m.base_price_paisa = body.price_paisa
    else:
        old, label = m.base_price_paisa, m.name_en
        m.base_price_paisa = body.price_paisa
    if old == body.price_paisa:
        return {"ok": True, "unchanged": True}
    db.add(PriceChange(tenant_id=actor.tenant_id, item_id=m.id, variant_id=uuid.UUID(body.variant_id) if body.variant_id else None,
                       label=label, old_price_paisa=old, new_price_paisa=body.price_paisa, changed_by=actor.user.id))
    ver = bump_menu(db, actor)
    audit(db, actor.tenant_id, actor.user, "menu.price", f"{label}: {taka(old)} → {taka(body.price_paisa)}", "menu_item", m.id)
    db.commit()
    return {"ok": True, "menu_version": ver}


class BulkPriceIn(BaseModel):
    category_id: str | None = None
    item_ids: list[str] | None = Field(default=None, max_length=500)  # pick individual dishes (overrides category)
    mode: str = "percent"  # percent | flat
    value: float
    round_to: int = Field(default=5, ge=1, le=100)  # round new prices to nearest ৳N
    apply: bool = False


@router.post("/bulk-price")
def bulk_price(body: BulkPriceIn, actor: Actor = Depends(require("menu.price")), db: Session = Depends(get_db)):
    """Raise or cut prices for a whole category (or the whole menu) — preview first, then apply."""
    q = select(MenuItem).where(MenuItem.tenant_id == actor.tenant_id, MenuItem.is_archived.is_(False))
    if body.item_ids is not None:
        try:
            ids = [uuid.UUID(x) for x in body.item_ids]
        except ValueError:
            raise ApiError(400, "VALIDATION_FAILED", "Invalid dish")
        q = q.where(MenuItem.id.in_(ids or [uuid.uuid4()]))
    elif body.category_id:
        q = q.where(MenuItem.category_id == uuid.UUID(body.category_id))
    items = db.scalars(q.order_by(MenuItem.name_en)).all()
    step = body.round_to * 100

    def new_price(p: int) -> int:
        raw = p * (1 + body.value / 100) if body.mode == "percent" else p + body.value * 100
        return max(step, int(round(raw / step)) * step)

    preview = []
    for m in items:
        vs = db.scalars(select(ItemVariant).where(ItemVariant.item_id == m.id, ItemVariant.is_active.is_(True)).order_by(ItemVariant.sort)).all()
        targets = [(v, f"{m.name_en} · {v.name}", v.price_paisa) for v in vs] if vs else [(None, m.name_en, m.base_price_paisa)]
        for v, label, old in targets:
            np = new_price(old)
            preview.append({"label": label, "old_price_paisa": old, "new_price_paisa": np})
            if body.apply and np != old:
                if v:
                    v.price_paisa = np
                    if v.sort == vs[0].sort:
                        m.base_price_paisa = np
                else:
                    m.base_price_paisa = np
                db.add(PriceChange(tenant_id=actor.tenant_id, item_id=m.id, variant_id=v.id if v else None, label=label,
                                   old_price_paisa=old, new_price_paisa=np, changed_by=actor.user.id))
    if body.apply:
        ver = bump_menu(db, actor)
        audit(db, actor.tenant_id, actor.user, "menu.bulk_price",
              f"Bulk price {'+' if body.value >= 0 else ''}{body.value}{'%' if body.mode == 'percent' else ' Tk'} on {len(preview)} prices (menu v{ver})")
        db.commit()
    return {"applied": body.apply, "changes": preview}


class AvailIn(BaseModel):
    is_available: bool


@router.patch("/items/{item_id}/availability")
def set_availability(item_id: str, body: AvailIn, actor: Actor = Depends(require_any("kitchen.86", "menu.edit")),
                     db: Session = Depends(get_db)):
    m = get_owned(db, MenuItem, item_id, actor.tenant_id, "Menu item")
    m.is_available = body.is_available
    resolved = 0
    if not body.is_available:
        # already-placed but not started items need a waiter decision: substitute / remove (FR-023, AT-08)
        rows = db.execute(select(OrderItem, Order).join(Order, Order.id == OrderItem.order_id)
                          .where(OrderItem.menu_item_id == m.id, OrderItem.status == "PLACED", Order.tenant_id == actor.tenant_id)).all()
        for oi, o in rows:
            ts = db.get(TableSession, o.table_session_id) if o.table_session_id else None
            if ts:
                tasks.create_task(db, tenant_id=actor.tenant_id, branch=actor.branch, type_="RESOLVE_86", table_session=ts,
                                  order_id=o.id, note=f"{oi.qty}× {oi.item_name} is sold out — offer a substitute or remove it",
                                  actor_id=actor.user.id)
                resolved += 1
    bump_menu(db, actor)
    audit(db, actor.tenant_id, actor.user, "menu.86" if not body.is_available else "menu.un86",
          f"{m.name_en} {'sold out (86)' if not body.is_available else 'available again'}", "menu_item", m.id)
    db.commit()
    return {"ok": True, "resolve_tasks": resolved}


@router.delete("/items/{item_id}")
def archive_item(item_id: str, actor: Actor = Depends(require("menu.edit")), db: Session = Depends(get_db)):
    m = get_owned(db, MenuItem, item_id, actor.tenant_id, "Menu item")
    m.is_archived = True
    bump_menu(db, actor)
    audit(db, actor.tenant_id, actor.user, "menu.item.archive", f"Archived {m.name_en}", "menu_item", m.id)
    db.commit()
    return {"ok": True}


@router.post("/items/{item_id}/restore")
def restore_item(item_id: str, actor: Actor = Depends(require("menu.edit")), db: Session = Depends(get_db)):
    m = get_owned(db, MenuItem, item_id, actor.tenant_id, "Menu item")
    m.is_archived = False
    bump_menu(db, actor)
    db.commit()
    return {"ok": True}


@router.get("/items/{item_id}/history")
def price_history(item_id: str, actor: Actor = Depends(require("menu.view")), db: Session = Depends(get_db)):
    m = get_owned(db, MenuItem, item_id, actor.tenant_id, "Menu item")
    rows = db.execute(select(PriceChange, StaffUser.full_name).outerjoin(StaffUser, StaffUser.id == PriceChange.changed_by)
                      .where(PriceChange.item_id == m.id).order_by(PriceChange.changed_at.desc()).limit(50)).all()
    return [{"label": p.label, "old_price_paisa": p.old_price_paisa, "new_price_paisa": p.new_price_paisa,
             "changed_by": name, "changed_at": p.changed_at.isoformat()} for p, name in rows]


@router.get("/price-changes")
def recent_price_changes(actor: Actor = Depends(require("menu.view")), db: Session = Depends(get_db)):
    rows = db.execute(select(PriceChange, StaffUser.full_name).outerjoin(StaffUser, StaffUser.id == PriceChange.changed_by)
                      .where(PriceChange.tenant_id == actor.tenant_id).order_by(PriceChange.changed_at.desc()).limit(30)).all()
    return [{"label": p.label, "old_price_paisa": p.old_price_paisa, "new_price_paisa": p.new_price_paisa,
             "changed_by": name, "changed_at": p.changed_at.isoformat()} for p, name in rows]


class StationIn(BaseModel):
    code: str = Field(min_length=1, max_length=20)
    name: str = Field(min_length=1, max_length=80)
    capacity: int = 8


@router.post("/stations")
def create_station(body: StationIn, actor: Actor = Depends(require("menu.edit")), db: Session = Depends(get_db)):
    sort = (db.scalar(select(func.max(Station.sort)).where(Station.branch_id == actor.branch_id)) or 0) + 1
    s = Station(tenant_id=actor.tenant_id, branch_id=actor.branch_id, code=body.code.upper(), name=body.name,
                capacity=body.capacity, sort=sort)
    db.add(s)
    db.commit()
    return {"id": s.id}


@router.post("/images")
async def upload_image(file: UploadFile = File(...), actor: Actor = Depends(require("menu.edit")), db: Session = Depends(get_db)):
    """Upload a dish photo; it is re-encoded and stored in the database. Returns the URL to save on the item."""
    raw = await file.read()
    img = image_svc.store(db, actor.tenant_id, raw, credit=None, uploaded_by=actor.user.id)
    db.commit()
    return {"image_id": img.id, "url": image_svc.url_for(img.id), "width": img.width, "height": img.height}


@router.post("/images/import-sample")
def import_sample_photos(actor: Actor = Depends(require("menu.edit")), db: Session = Depends(get_db)):
    """Fill missing photos for the demo dishes from Wikimedia Commons (stored in the database with credit)."""
    n = image_svc.import_commons_photos(db, actor.tenant_id)
    if n:
        bump_menu(db, actor)
    db.commit()
    return {"imported": n}
