"""Customers & loyalty administration: card holders, points ledger, rules (versioned), tiers and offers."""
import uuid
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import Actor, ApiError, audit, get_owned, require
from app.core.utils import mask_identity, now_utc, taka
from app.models import (
    Customer, CustomerIdentity, Invoice, LoyaltyAccount, LoyaltyEntry, LoyaltyRule, LoyaltyTier, Offer, OfferRedemption,
)
from app.services import loyalty, mailer

router = APIRouter(tags=["customers"])


def _agg(db: Session, tenant_id) -> dict:
    rows = db.execute(select(Invoice.customer_id, func.count(), func.sum(Invoice.total_paisa))
                      .where(Invoice.tenant_id == tenant_id, Invoice.customer_id.is_not(None))
                      .group_by(Invoice.customer_id)).all()
    return {r[0]: (int(r[1]), int(r[2] or 0)) for r in rows}


def _balances(db: Session, tenant_id) -> dict:
    rows = db.execute(select(LoyaltyEntry.account_id, func.sum(LoyaltyEntry.points))
                      .where(LoyaltyEntry.tenant_id == tenant_id).group_by(LoyaltyEntry.account_id)).all()
    return {r[0]: int(r[1] or 0) for r in rows}


@router.get("/customers")
def list_customers(q: str | None = None, segment: str | None = None, limit: int = Query(200, le=1000),
                   actor: Actor = Depends(require("customers.view")), db: Session = Depends(get_db)):
    custs = db.scalars(select(Customer).where(Customer.tenant_id == actor.tenant_id).order_by(Customer.created_at.desc())).all()
    accts = {a.customer_id: a for a in db.scalars(select(LoyaltyAccount).where(LoyaltyAccount.tenant_id == actor.tenant_id)).all()}
    tiers = {t.id: t for t in loyalty.tiers(db, actor.tenant_id)}
    idents: dict = {}
    for i in db.scalars(select(CustomerIdentity).where(CustomerIdentity.tenant_id == actor.tenant_id,
                                                       CustomerIdentity.verified_at.is_not(None))).all():
        idents.setdefault(i.customer_id, []).append(i)
    agg, bal = _agg(db, actor.tenant_id), _balances(db, actor.tenant_id)
    full = actor.can("customers.manage")
    out = []
    ql = (q or "").strip().lower()
    for c in custs:
        a = accts.get(c.id)
        ids = idents.get(c.id, [])
        contact = [{"kind": i.kind, "value": i.value_normalized if full else mask_identity(i.kind, i.value_normalized)} for i in ids]
        visits, spent = agg.get(c.id, (0, 0))
        row = {"id": c.id, "public_code": c.public_code, "name": c.full_name, "contacts": contact,
               "card_number": a.card_number if a else None, "tier": tiers[a.tier_id].name if a and a.tier_id in tiers else None,
               "tier_color": tiers[a.tier_id].color if a and a.tier_id in tiers else None,
               "points": bal.get(a.id, 0) if a else 0, "visits": visits, "spent_paisa": spent,
               "last_visit_at": c.last_visit_at.isoformat() if c.last_visit_at else None,
               "joined_at": c.created_at.isoformat(), "marketing_opt_in": c.marketing_opt_in, "status": c.status}
        if ql and ql not in " ".join([c.full_name or "", c.public_code, row["card_number"] or ""] +
                                     [i.value_normalized for i in ids]).lower():
            continue
        if segment == "inactive" and c.last_visit_at and c.last_visit_at > now_utc() - timedelta(days=30):
            continue
        if segment == "vip" and row["tier"] in (None, "Silver"):
            continue
        if segment == "opted_in" and not c.marketing_opt_in:
            continue
        out.append(row)
    return out[:limit]


@router.get("/customers/stats")
def customer_stats(actor: Actor = Depends(require("customers.view")), db: Session = Depends(get_db)):
    total = db.scalar(select(func.count()).select_from(Customer).where(Customer.tenant_id == actor.tenant_id)) or 0
    opted = db.scalar(select(func.count()).select_from(Customer).where(Customer.tenant_id == actor.tenant_id,
                                                                        Customer.marketing_opt_in.is_(True))) or 0
    month_start = now_utc().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    new_month = db.scalar(select(func.count()).select_from(Customer).where(Customer.tenant_id == actor.tenant_id,
                                                                            Customer.created_at >= month_start)) or 0
    outstanding = int(db.scalar(select(func.coalesce(func.sum(LoyaltyEntry.points), 0)).where(LoyaltyEntry.tenant_id == actor.tenant_id)))
    agg = _agg(db, actor.tenant_id)
    visited = [v for v in agg.values() if v[0] >= 1]
    repeat = sum(1 for v in visited if v[0] >= 2)
    rule = loyalty.active_rule(db, actor.tenant_id)
    member_rev = sum(v[1] for v in agg.values())
    return {"total": total, "opted_in": opted, "opted_in_pct": round(100 * opted / total) if total else 0,
            "new_this_month": new_month, "points_outstanding": outstanding,
            "liability_paisa": outstanding * rule.point_value_paisa,
            "repeat_rate_pct": round(100 * repeat / len(visited)) if visited else 0,
            "member_revenue_paisa": member_rev}


@router.get("/customers/{customer_id}")
def customer_detail(customer_id: str, actor: Actor = Depends(require("customers.view")), db: Session = Depends(get_db)):
    c = get_owned(db, Customer, customer_id, actor.tenant_id, "Customer")
    card = loyalty.card_summary(db, c)
    acct = loyalty.get_account(db, actor.tenant_id, c.id)
    entries = db.scalars(select(LoyaltyEntry).where(LoyaltyEntry.account_id == acct.id).order_by(LoyaltyEntry.created_at.desc()).limit(100)).all()
    invs = db.scalars(select(Invoice).where(Invoice.customer_id == c.id).order_by(Invoice.finalized_at.desc()).limit(50)).all()
    ids = db.scalars(select(CustomerIdentity).where(CustomerIdentity.customer_id == c.id)).all()
    full = actor.can("customers.manage")
    db.commit()
    return {**card, "birthday": c.birthday, "status": c.status, "joined_at": c.created_at.isoformat(),
            "contacts": [{"kind": i.kind, "value": i.value_normalized if full else mask_identity(i.kind, i.value_normalized),
                          "verified": bool(i.verified_at)} for i in ids],
            "ledger": [{"kind": e.kind, "points": e.points, "note": e.note, "at": e.created_at.isoformat()} for e in entries],
            "invoices": [{"id": i.id, "serial": i.serial, "total_paisa": i.total_paisa, "at": i.finalized_at.isoformat()} for i in invs]}


class AdjustIn(BaseModel):
    points: int
    note: str = Field(min_length=3, max_length=200)


@router.post("/customers/{customer_id}/adjust")
def adjust_points(customer_id: str, body: AdjustIn, actor: Actor = Depends(require("customers.manage")), db: Session = Depends(get_db)):
    c = get_owned(db, Customer, customer_id, actor.tenant_id, "Customer")
    if body.points == 0:
        raise ApiError(400, "VALIDATION_FAILED", "Enter points to add or remove")
    acct = loyalty.get_account(db, actor.tenant_id, c.id)
    if body.points < 0 and loyalty.balance(db, acct.id) + body.points < 0:
        raise ApiError(422, "BALANCE_INSUFFICIENT", "That would make the balance negative")
    loyalty.post(db, acct, "ADJUST", body.points, f"adjust:{uuid.uuid4()}", note=body.note, created_by=actor.user.id)
    audit(db, actor.tenant_id, actor.user, "loyalty.adjust", f"{c.full_name or c.public_code}: {body.points:+d} points — {body.note}",
          "customer", c.id)
    db.commit()
    return {"ok": True}


class CustomerPatch(BaseModel):
    name: str | None = None
    marketing_opt_in: bool | None = None
    status: str | None = None


@router.patch("/customers/{customer_id}")
def patch_customer(customer_id: str, body: CustomerPatch, actor: Actor = Depends(require("customers.manage")), db: Session = Depends(get_db)):
    c = get_owned(db, Customer, customer_id, actor.tenant_id, "Customer")
    if body.name is not None:
        c.full_name = body.name.strip() or None
    if body.marketing_opt_in is not None:
        c.marketing_opt_in = body.marketing_opt_in
    if body.status in ("ACTIVE", "BLOCKED"):
        c.status = body.status
    audit(db, actor.tenant_id, actor.user, "customer.update", f"Updated customer {c.public_code}", "customer", c.id)
    db.commit()
    return {"ok": True}


# ---------------- loyalty configuration ----------------
@router.get("/loyalty/config")
def loyalty_config(actor: Actor = Depends(require("customers.view")), db: Session = Depends(get_db)):
    r = loyalty.active_rule(db, actor.tenant_id)
    offers = db.scalars(select(Offer).where(Offer.tenant_id == actor.tenant_id).order_by(Offer.created_at.desc())).all()
    used = dict(db.execute(select(OfferRedemption.offer_id, func.count()).where(OfferRedemption.tenant_id == actor.tenant_id)
                           .group_by(OfferRedemption.offer_id)).all())
    db.commit()
    return {
        "rule": {"earn_spend_paisa": r.earn_spend_paisa, "point_value_paisa": r.point_value_paisa,
                 "min_redeem_points": r.min_redeem_points, "max_redeem_pct": r.max_redeem_pct,
                 "welcome_bonus_points": r.welcome_bonus_points, "points_expiry_days": r.points_expiry_days,
                 "effective_from": r.effective_from.isoformat()},
        "tiers": [{"id": t.id, "name": t.name, "min_lifetime_points": t.min_lifetime_points,
                   "earn_multiplier_pct": t.earn_multiplier_pct, "color": t.color, "perks": t.perks}
                  for t in loyalty.tiers(db, actor.tenant_id)],
        "offers": [{"id": o.id, "title": o.title, "description": o.description, "kind": o.kind, "percent_off": o.percent_off,
                    "flat_off_paisa": o.flat_off_paisa, "max_discount_paisa": o.max_discount_paisa, "points_cost": o.points_cost,
                    "min_order_paisa": o.min_order_paisa, "min_tier_id": o.min_tier_id,
                    "max_uses_per_customer": o.max_uses_per_customer, "is_active": o.is_active,
                    "starts_at": o.starts_at.isoformat() if o.starts_at else None,
                    "ends_at": o.ends_at.isoformat() if o.ends_at else None, "redemptions": int(used.get(o.id, 0))}
                   for o in offers],
    }


class RuleIn(BaseModel):
    earn_spend_paisa: int = Field(ge=100)
    point_value_paisa: int = Field(ge=1)
    min_redeem_points: int = Field(ge=0)
    max_redeem_pct: int = Field(ge=0, le=100)
    welcome_bonus_points: int = Field(ge=0, le=10000)
    points_expiry_days: int = Field(ge=30, le=3650)


@router.put("/loyalty/rule")
def set_rule(body: RuleIn, actor: Actor = Depends(require("loyalty.manage")), db: Session = Depends(get_db)):
    """Rules are versioned: the old version is retired, a new one takes effect now (FR-009)."""
    for r in db.scalars(select(LoyaltyRule).where(LoyaltyRule.tenant_id == actor.tenant_id, LoyaltyRule.is_active.is_(True))).all():
        r.is_active = False
    db.add(LoyaltyRule(tenant_id=actor.tenant_id, created_by=actor.user.id, **body.model_dump()))
    audit(db, actor.tenant_id, actor.user, "loyalty.rule",
          f"Loyalty rule: 1 pt per {taka(body.earn_spend_paisa)}, 1 pt = {taka(body.point_value_paisa)}")
    db.commit()
    return {"ok": True}


class TierIn(BaseModel):
    id: str | None = None
    name: str = Field(min_length=1, max_length=40)
    min_lifetime_points: int = Field(ge=0)
    earn_multiplier_pct: int = Field(ge=100, le=500)
    color: str = "#6D28D9"
    perks: str | None = None


@router.put("/loyalty/tiers")
def set_tiers(body: list[TierIn], actor: Actor = Depends(require("loyalty.manage")), db: Session = Depends(get_db)):
    if not body or min(t.min_lifetime_points for t in body) != 0:
        raise ApiError(400, "VALIDATION_FAILED", "The first tier must start at 0 points")
    existing = {str(t.id): t for t in loyalty.tiers(db, actor.tenant_id)}
    keep = set()
    for i, t in enumerate(sorted(body, key=lambda x: x.min_lifetime_points)):
        row = existing.get(t.id or "")
        if row is None:
            row = LoyaltyTier(tenant_id=actor.tenant_id, name=t.name)
            db.add(row)
        row.name, row.min_lifetime_points, row.earn_multiplier_pct, row.color, row.perks, row.sort = (
            t.name, t.min_lifetime_points, t.earn_multiplier_pct, t.color, t.perks, i)
        db.flush()
        keep.add(row.id)
    for tid, row in existing.items():
        if row.id not in keep:
            in_use = db.scalar(select(func.count()).select_from(LoyaltyAccount).where(LoyaltyAccount.tier_id == row.id))
            if in_use:
                raise ApiError(409, "TIER_IN_USE", f"{row.name} still has members — keep it or move them first")
            db.delete(row)
    db.flush()
    for acct in db.scalars(select(LoyaltyAccount).where(LoyaltyAccount.tenant_id == actor.tenant_id)).all():
        loyalty.refresh_tier(db, acct)
    audit(db, actor.tenant_id, actor.user, "loyalty.tiers", f"Card tiers updated ({len(body)})")
    db.commit()
    return {"ok": True}


class OfferIn(BaseModel):
    title: str = Field(min_length=2, max_length=120)
    description: str | None = None
    kind: str = "POINTS_REWARD"
    percent_off: int = Field(default=0, ge=0, le=100)
    flat_off_paisa: int = Field(default=0, ge=0)
    max_discount_paisa: int = Field(default=0, ge=0)
    points_cost: int = Field(default=0, ge=0)
    min_order_paisa: int = Field(default=0, ge=0)
    min_tier_id: str | None = None
    max_uses_per_customer: int = Field(default=0, ge=0)
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    is_active: bool = True
    announce: bool = False


def _apply_offer(o: Offer, body: OfferIn):
    if body.kind not in ("POINTS_REWARD", "PERCENT_OFF", "FLAT_OFF"):
        raise ApiError(400, "VALIDATION_FAILED", "Unknown offer type")
    if not body.percent_off and not body.flat_off_paisa:
        raise ApiError(400, "VALIDATION_FAILED", "Set a percentage or a flat taka discount")
    for f in ("title", "description", "kind", "percent_off", "flat_off_paisa", "max_discount_paisa", "points_cost",
              "min_order_paisa", "max_uses_per_customer", "starts_at", "ends_at", "is_active"):
        setattr(o, f, getattr(body, f))
    o.min_tier_id = uuid.UUID(body.min_tier_id) if body.min_tier_id else None


@router.post("/loyalty/offers")
def create_offer(body: OfferIn, actor: Actor = Depends(require("loyalty.manage")), db: Session = Depends(get_db)):
    o = Offer(tenant_id=actor.tenant_id, title=body.title, kind=body.kind)
    _apply_offer(o, body)
    db.add(o)
    db.flush()
    sent = 0
    if body.announce and o.is_active:
        sent = mailer.broadcast(db, actor.tenant_id, "NEW_OFFER", {"offer": o.title, "offer_desc": o.description or ""},
                                str(o.id), actor.user.id)
    audit(db, actor.tenant_id, actor.user, "loyalty.offer.create", f"Offer created: {o.title}", "offer", o.id)
    db.commit()
    return {"id": o.id, "announced_to": sent}


@router.put("/loyalty/offers/{offer_id}")
def update_offer(offer_id: str, body: OfferIn, actor: Actor = Depends(require("loyalty.manage")), db: Session = Depends(get_db)):
    o = get_owned(db, Offer, offer_id, actor.tenant_id, "Offer")
    _apply_offer(o, body)
    audit(db, actor.tenant_id, actor.user, "loyalty.offer.update", f"Offer updated: {o.title}", "offer", o.id)
    db.commit()
    return {"ok": True}
