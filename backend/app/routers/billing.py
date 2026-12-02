"""Billing: preview, settle (split tender, discounts, points, offers), invoices, shifts, POS customer card."""
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import Actor, ApiError, approve_with_pin, audit, get_owned, require, require_any
from app.core.utils import business_day, day_bounds, normalize_identity, now_utc, taka
from app.models import CashPayout, Customer, CustomerIdentity, Invoice, LoyaltyAccount, Payment, Shift, StaffUser
from app.services import billing as svc, loyalty
from app.services.identity import start_otp, verify_otp

router = APIRouter(prefix="/billing", tags=["billing"])


class PreviewIn(BaseModel):
    table_session_id: str | None = None
    order_ids: list[str] | None = None
    customer_id: str | None = None
    discount_pct: int = Field(default=0, ge=0, le=100)
    redeem_points: int = Field(default=0, ge=0)
    offer_id: str | None = None


class PaymentIn(BaseModel):
    method: str
    amount_paisa: int = Field(gt=0)
    tendered_paisa: int | None = None
    reference: str | None = None


class SettleIn(PreviewIn):
    payments: list[PaymentIn]
    approver_pin: str | None = None


@router.post("/preview")
def preview(body: PreviewIn, actor: Actor = Depends(require("billing.collect")), db: Session = Depends(get_db)):
    b = svc.build(db, actor, **body.model_dump())
    return svc.serialize_preview(db, b)


@router.post("/invoices")
def settle(body: SettleIn, actor: Actor = Depends(require("billing.collect")), db: Session = Depends(get_db)):
    payload = body.model_dump()
    payload["payments"] = [p.model_dump() for p in body.payments]
    inv = svc.finalize(db, actor, payload)
    db.commit()
    return svc.invoice_detail(db, inv)


@router.get("/invoices")
def list_invoices(date: str | None = None, limit: int = Query(200, le=1000),
                  actor: Actor = Depends(require_any("billing.collect", "finance.view")), db: Session = Depends(get_db)):
    from datetime import date as d_
    day = d_.fromisoformat(date) if date else business_day()
    s, e = day_bounds(day)
    rows = db.scalars(select(Invoice).where(Invoice.tenant_id == actor.tenant_id, Invoice.branch_id == actor.branch_id,
                                            Invoice.finalized_at >= s, Invoice.finalized_at < e)
                      .order_by(Invoice.serial).limit(limit)).all()
    pays: dict = {}
    if rows:
        for p in db.scalars(select(Payment).where(Payment.invoice_id.in_([r.id for r in rows]))).all():
            pays.setdefault(p.invoice_id, []).append(p.method)
    return [{"id": r.id, "serial": r.serial, "finalized_at": r.finalized_at.isoformat(), "channel": r.channel,
             "table_label": r.table_label, "subtotal_paisa": r.subtotal_paisa, "discount_paisa": r.discount_paisa,
             "service_charge_paisa": r.service_charge_paisa, "vat_paisa": r.vat_paisa, "total_paisa": r.total_paisa,
             "hash": r.hash, "methods": sorted(set(pays.get(r.id, [])))} for r in rows]


@router.get("/invoices/{invoice_id}")
def get_invoice(invoice_id: str, actor: Actor = Depends(require_any("billing.collect", "finance.view")),
                db: Session = Depends(get_db)):
    inv = get_owned(db, Invoice, invoice_id, actor.tenant_id, "Invoice")
    return svc.invoice_detail(db, inv)


@router.get("/verify-chain")
def verify_chain(actor: Actor = Depends(require_any("finance.view", "billing.collect")), db: Session = Depends(get_db)):
    return svc.verify_chain(db, actor.tenant_id, actor.branch_id)


# ---------------- shift & drawer ----------------
def shift_view(db: Session, actor: Actor, sh: Shift | None) -> dict:
    if not sh:
        return {"shift": None}
    cash_in = db.scalar(select(func.coalesce(func.sum(Payment.amount_paisa), 0)).where(
        Payment.shift_id == sh.id, Payment.method == "CASH")) or 0
    by_method = dict(db.execute(select(Payment.method, func.sum(Payment.amount_paisa)).where(Payment.shift_id == sh.id)
                                .group_by(Payment.method)).all())
    payouts = db.scalars(select(CashPayout).where(CashPayout.shift_id == sh.id).order_by(CashPayout.at)).all()
    out = sum(p.amount_paisa for p in payouts)
    names = {u.id: u.full_name for u in db.scalars(select(StaffUser).where(StaffUser.tenant_id == actor.tenant_id)).all()}
    return {"shift": {"id": sh.id, "opened_at": sh.opened_at.isoformat(), "opened_by": names.get(sh.opened_by),
                      "opening_float_paisa": sh.opening_float_paisa, "cash_in_paisa": int(cash_in), "payouts_paisa": out,
                      "expected_cash_paisa": sh.opening_float_paisa + int(cash_in) - out,
                      "by_method": {k: int(v) for k, v in by_method.items()},
                      "payouts": [{"amount_paisa": p.amount_paisa, "reason": p.reason, "by": names.get(p.by_user),
                                   "at": p.at.isoformat()} for p in payouts]}}


@router.get("/shift")
def get_shift(actor: Actor = Depends(require_any("shift.manage", "billing.collect")), db: Session = Depends(get_db)):
    return shift_view(db, actor, svc.current_shift(db, actor))


class ShiftOpenIn(BaseModel):
    opening_float_paisa: int = Field(default=0, ge=0)


@router.post("/shift/open")
def open_shift(body: ShiftOpenIn, actor: Actor = Depends(require("shift.manage")), db: Session = Depends(get_db)):
    if svc.current_shift(db, actor):
        raise ApiError(409, "SHIFT_OPEN", "A shift is already open")
    sh = Shift(tenant_id=actor.tenant_id, branch_id=actor.branch_id, opened_by=actor.user.id,
               opening_float_paisa=body.opening_float_paisa)
    db.add(sh)
    audit(db, actor.tenant_id, actor.user, "shift.open", f"Shift opened with float {taka(body.opening_float_paisa)}")
    db.commit()
    return shift_view(db, actor, sh)


class PayoutIn(BaseModel):
    amount_paisa: int = Field(gt=0)
    reason: str = Field(min_length=2, max_length=200)


@router.post("/shift/payouts")
def payout(body: PayoutIn, actor: Actor = Depends(require("shift.manage")), db: Session = Depends(get_db)):
    sh = svc.current_shift(db, actor)
    if not sh:
        raise ApiError(409, "NO_SHIFT", "Open a shift first")
    db.add(CashPayout(tenant_id=actor.tenant_id, shift_id=sh.id, amount_paisa=body.amount_paisa, reason=body.reason,
                      by_user=actor.user.id))
    audit(db, actor.tenant_id, actor.user, "shift.payout", f"Payout {taka(body.amount_paisa)}: {body.reason}")
    db.commit()
    return shift_view(db, actor, sh)


class ShiftCloseIn(BaseModel):
    counted_cash_paisa: int = Field(ge=0)
    note: str | None = None
    approver_pin: str | None = None


@router.post("/shift/close")
def close_shift(body: ShiftCloseIn, actor: Actor = Depends(require("shift.manage")), db: Session = Depends(get_db)):
    sh = svc.current_shift(db, actor)
    if not sh:
        raise ApiError(409, "NO_SHIFT", "No open shift")
    view = shift_view(db, actor, sh)["shift"]
    variance = body.counted_cash_paisa - view["expected_cash_paisa"]
    approver = None
    if abs(variance) >= 5000:  # ≥ ৳50 needs reason + manager sign-off (FR-034)
        if not (body.note or "").strip():
            raise ApiError(400, "REASON_REQUIRED", f"Cash differs by {taka(variance)} — write a reason")
        approver = approve_with_pin(db, actor, body.approver_pin, "shift.signoff")
    sh.closed_at, sh.closed_by = now_utc(), actor.user.id
    sh.expected_cash_paisa, sh.counted_cash_paisa, sh.variance_paisa, sh.note = view["expected_cash_paisa"], body.counted_cash_paisa, variance, body.note
    audit(db, actor.tenant_id, actor.user, "shift.close",
          f"Shift closed · expected {taka(view['expected_cash_paisa'])} · counted {taka(body.counted_cash_paisa)} · variance {taka(variance)}"
          + (f" · signed off by {approver.full_name}" if approver else ""))
    db.commit()
    return {"ok": True, "variance_paisa": variance}


# ---------------- customer card at the POS ----------------
@router.get("/customers/lookup")
def lookup(q: str, actor: Actor = Depends(require_any("billing.collect", "customers.view")), db: Session = Depends(get_db)):
    q = q.strip()
    if len(q) < 3:
        return []
    keys = [k for k in (normalize_identity("EMAIL", q), normalize_identity("WHATSAPP", q)) if k]
    found = db.scalars(
        select(Customer).outerjoin(CustomerIdentity, CustomerIdentity.customer_id == Customer.id)
        .outerjoin(LoyaltyAccount, LoyaltyAccount.customer_id == Customer.id)
        .where(Customer.tenant_id == actor.tenant_id, or_(
            CustomerIdentity.value_normalized.in_(keys or ["-"]) & CustomerIdentity.verified_at.is_not(None),
            Customer.public_code == q.upper(), LoyaltyAccount.card_number == q.upper(),
            Customer.full_name.ilike(f"%{q}%")))
        .distinct().limit(8)).all()
    return [loyalty.card_summary(db, c) for c in found]


class EnrollStartIn(BaseModel):
    kind: str
    value: str


@router.post("/customers/enroll/start")
def enroll_start(body: EnrollStartIn, actor: Actor = Depends(require("billing.collect")), db: Session = Depends(get_db)):
    res = start_otp(db, actor.tenant_id, body.kind.upper(), body.value, None)
    db.commit()
    return res


class EnrollVerifyIn(EnrollStartIn):
    code: str
    name: str | None = None
    marketing_opt_in: bool = True


@router.post("/customers/enroll/verify")
def enroll_verify(body: EnrollVerifyIn, actor: Actor = Depends(require("billing.collect")), db: Session = Depends(get_db)):
    customer, _created = verify_otp(db, actor.tenant_id, body.kind.upper(), body.value, body.code, None,
                                    name=body.name, marketing_opt_in=body.marketing_opt_in)
    db.commit()
    return loyalty.card_summary(db, customer)
