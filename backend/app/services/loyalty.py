"""Loyalty wallet (FR-009/010). Balance = Σ ledger; every entry has a unique source key (idempotent)."""
import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.deps import ApiError
from app.core.security import random_code
from app.core.utils import now_utc, taka
from app.models import (
    Customer, CustomerIdentity, Invoice, LoyaltyAccount, LoyaltyEntry, LoyaltyRule, LoyaltyTier, Offer, OfferRedemption,
)


def active_rule(db: Session, tenant_id: uuid.UUID) -> LoyaltyRule:
    rule = db.scalars(select(LoyaltyRule).where(LoyaltyRule.tenant_id == tenant_id, LoyaltyRule.is_active.is_(True))
                      .order_by(LoyaltyRule.effective_from.desc())).first()
    if rule is None:
        rule = LoyaltyRule(tenant_id=tenant_id)
        db.add(rule)
        db.flush()
    return rule


def tiers(db: Session, tenant_id: uuid.UUID) -> list[LoyaltyTier]:
    return db.scalars(select(LoyaltyTier).where(LoyaltyTier.tenant_id == tenant_id)
                      .order_by(LoyaltyTier.min_lifetime_points)).all()


def get_account(db: Session, tenant_id: uuid.UUID, customer_id: uuid.UUID, create: bool = True) -> LoyaltyAccount | None:
    acct = db.scalars(select(LoyaltyAccount).where(LoyaltyAccount.tenant_id == tenant_id,
                                                   LoyaltyAccount.customer_id == customer_id)).first()
    if acct or not create:
        return acct
    card = None
    while card is None or db.scalar(select(LoyaltyAccount.id).where(LoyaltyAccount.card_number == card)):
        card = f"RNX-{random_code(4)}-{random_code(4)}"
    ts = tiers(db, tenant_id)
    acct = LoyaltyAccount(tenant_id=tenant_id, customer_id=customer_id, card_number=card, tier_id=ts[0].id if ts else None)
    db.add(acct)
    db.flush()
    rule = active_rule(db, tenant_id)
    if rule.welcome_bonus_points > 0:
        post(db, acct, "BONUS", rule.welcome_bonus_points, f"welcome:{acct.id}", note="Welcome bonus")
    return acct


def balance(db: Session, account_id: uuid.UUID) -> int:
    return int(db.scalar(select(func.coalesce(func.sum(LoyaltyEntry.points), 0)).where(LoyaltyEntry.account_id == account_id)))


def lifetime_points(db: Session, account_id: uuid.UUID) -> int:
    return int(db.scalar(select(func.coalesce(func.sum(LoyaltyEntry.points), 0)).where(
        LoyaltyEntry.account_id == account_id, LoyaltyEntry.kind.in_(("EARN", "BONUS")))))


def post(db: Session, acct: LoyaltyAccount, kind: str, points: int, source_key: str, *, invoice_id=None,
         offer_id=None, note: str | None = None, created_by=None) -> LoyaltyEntry | None:
    if db.scalar(select(LoyaltyEntry.id).where(LoyaltyEntry.source_key == source_key)):
        return None  # replay → no-op
    e = LoyaltyEntry(tenant_id=acct.tenant_id, account_id=acct.id, kind=kind, points=points, invoice_id=invoice_id,
                     offer_id=offer_id, source_key=source_key, note=note, created_by=created_by)
    db.add(e)
    db.flush()
    refresh_tier(db, acct)
    return e


def refresh_tier(db: Session, acct: LoyaltyAccount) -> None:
    life = lifetime_points(db, acct.id)
    best = None
    for t in tiers(db, acct.tenant_id):
        if life >= t.min_lifetime_points:
            best = t
    if best and acct.tier_id != best.id:
        acct.tier_id = best.id


def tier_of(db: Session, acct: LoyaltyAccount) -> LoyaltyTier | None:
    return db.get(LoyaltyTier, acct.tier_id) if acct.tier_id else None


def points_for(db: Session, acct: LoyaltyAccount, eligible_paisa: int) -> int:
    rule = active_rule(db, acct.tenant_id)
    base = eligible_paisa // max(1, rule.earn_spend_paisa)
    tier = tier_of(db, acct)
    mult = tier.earn_multiplier_pct if tier else 100
    return (base * mult) // 100


def earn_for_invoice(db: Session, invoice: Invoice, customer_id: uuid.UUID) -> int:
    """Earn after settlement on net paid food value (excludes VAT, service charge, point-paid portion)."""
    acct = get_account(db, invoice.tenant_id, customer_id)
    eligible = max(0, invoice.subtotal_paisa - invoice.discount_paisa)
    pts = points_for(db, acct, eligible)
    if pts > 0:
        post(db, acct, "EARN", pts, f"earn:{invoice.id}", invoice_id=invoice.id, note=f"Invoice {invoice.serial}")
    return pts


def max_redeemable(db: Session, acct: LoyaltyAccount, bill_subtotal: int) -> int:
    rule = active_rule(db, acct.tenant_id)
    bal = balance(db, acct.id)
    if bal < rule.min_redeem_points:
        return 0
    cap_paisa = bill_subtotal * rule.max_redeem_pct // 100
    return max(0, min(bal, cap_paisa // max(1, rule.point_value_paisa)))


def validate_offer(db: Session, offer: Offer, customer: Customer | None, acct: LoyaltyAccount | None,
                   subtotal: int) -> tuple[bool, str, int]:
    """Returns (eligible, reason, discount_paisa). Server recomputes at checkout (FR-010)."""
    now = now_utc()
    if not offer.is_active or (offer.starts_at and offer.starts_at > now) or (offer.ends_at and offer.ends_at < now):
        return False, "This offer is not running now", 0
    if customer is None or acct is None:
        return False, "Join the rewards card to use offers", 0
    if subtotal < offer.min_order_paisa:
        return False, f"Minimum order {taka(offer.min_order_paisa)}", 0
    if offer.min_tier_id:
        need = db.get(LoyaltyTier, offer.min_tier_id)
        have = tier_of(db, acct)
        if need and (have is None or have.min_lifetime_points < need.min_lifetime_points):
            return False, f"For {need.name} members and above", 0
    if offer.max_uses_per_customer:
        used = db.scalar(select(func.count()).select_from(OfferRedemption).where(
            OfferRedemption.offer_id == offer.id, OfferRedemption.customer_id == customer.id)) or 0
        if used >= offer.max_uses_per_customer:
            return False, "Already used", 0
    if offer.points_cost and balance(db, acct.id) < offer.points_cost:
        return False, f"Needs {offer.points_cost} points", 0
    if offer.kind == "PERCENT_OFF" or (offer.kind == "POINTS_REWARD" and offer.percent_off):
        disc = subtotal * offer.percent_off // 100
    else:
        disc = offer.flat_off_paisa
    if offer.max_discount_paisa:
        disc = min(disc, offer.max_discount_paisa)
    disc = max(0, min(disc, subtotal))
    return True, "Available", disc


def offer_view(db: Session, offer: Offer, customer, acct, subtotal: int | None = None) -> dict:
    ok, reason, disc = validate_offer(db, offer, customer, acct, subtotal if subtotal is not None else 10**12)
    return {
        "id": str(offer.id), "title": offer.title, "description": offer.description, "kind": offer.kind,
        "percent_off": offer.percent_off, "flat_off_paisa": offer.flat_off_paisa, "points_cost": offer.points_cost,
        "min_order_paisa": offer.min_order_paisa, "max_discount_paisa": offer.max_discount_paisa,
        "ends_at": offer.ends_at.isoformat() if offer.ends_at else None,
        "eligible": ok, "reason": reason, "discount_paisa": disc if subtotal is not None else None,
    }


def primary_identity(db: Session, customer_id: uuid.UUID) -> CustomerIdentity | None:
    ids = db.scalars(select(CustomerIdentity).where(CustomerIdentity.customer_id == customer_id,
                                                    CustomerIdentity.verified_at.is_not(None))
                     .order_by(CustomerIdentity.kind)).all()  # EMAIL sorts before WHATSAPP
    return ids[0] if ids else None


def card_summary(db: Session, customer: Customer, subtotal: int | None = None) -> dict:
    acct = get_account(db, customer.tenant_id, customer.id)
    rule = active_rule(db, customer.tenant_id)
    bal = balance(db, acct.id)
    life = lifetime_points(db, acct.id)
    all_tiers = tiers(db, customer.tenant_id)
    tier = tier_of(db, acct)
    nxt = next((t for t in all_tiers if t.min_lifetime_points > life), None)
    offers = db.scalars(select(Offer).where(Offer.tenant_id == customer.tenant_id, Offer.is_active.is_(True))
                        .order_by(Offer.points_cost, Offer.created_at)).all()
    ident = primary_identity(db, customer.id)
    from app.core.utils import mask_identity
    return {
        "customer_id": str(customer.id), "public_code": customer.public_code, "name": customer.full_name,
        "marketing_opt_in": customer.marketing_opt_in,
        "contact": mask_identity(ident.kind, ident.value_normalized) if ident else None,
        "contact_kind": ident.kind if ident else None,
        "card_number": acct.card_number, "balance": bal, "lifetime": life,
        "value_paisa": bal * rule.point_value_paisa,
        "tier": {"name": tier.name, "color": tier.color, "perks": tier.perks,
                 "multiplier_pct": tier.earn_multiplier_pct} if tier else None,
        "next_tier": {"name": nxt.name, "needs": nxt.min_lifetime_points - life,
                      "progress_pct": int(100 * life / nxt.min_lifetime_points) if nxt.min_lifetime_points else 100}
        if nxt else None,
        "rule": {"earn_spend_paisa": rule.earn_spend_paisa, "point_value_paisa": rule.point_value_paisa,
                 "min_redeem_points": rule.min_redeem_points, "max_redeem_pct": rule.max_redeem_pct},
        "offers": [offer_view(db, o, customer, acct, subtotal) for o in offers],
    }


def ensure_redeem_ok(db: Session, acct: LoyaltyAccount, points: int, subtotal: int) -> None:
    if points <= 0:
        return
    rule = active_rule(db, acct.tenant_id)
    if points < rule.min_redeem_points:
        raise ApiError(422, "BALANCE_INSUFFICIENT", f"Redeem at least {rule.min_redeem_points} points")
    if points > max_redeemable(db, acct, subtotal):
        raise ApiError(422, "BALANCE_INSUFFICIENT", "Not enough points, or above the redemption limit for this bill")
