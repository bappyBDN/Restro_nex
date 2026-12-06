"""Verified customer linking (FR-007, PRD §7). Email or WhatsApp + OTP; never matched by name alone."""
import uuid
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.deps import ApiError
from app.core.security import otp_code, otp_hash, random_code
from app.core.utils import mask_identity, normalize_identity, now_utc
from app.models import Customer, CustomerIdentity, GuestSession, Order, OtpChallenge, Tenant
from . import loyalty, mailer

OTP_TTL = timedelta(minutes=5)
MAX_SENDS_15M = 3
MAX_ATTEMPTS = 5


def start_otp(db: Session, tenant_id: uuid.UUID, kind: str, raw_value: str, guest_session_id) -> dict:
    if kind not in ("EMAIL", "WHATSAPP"):
        raise ApiError(400, "VALIDATION_FAILED", "Choose email or WhatsApp")
    value = normalize_identity(kind, raw_value)
    if not value:
        raise ApiError(400, "VALIDATION_FAILED",
                       "Enter a valid email address" if kind == "EMAIL" else "Enter a valid Bangladeshi mobile number (01XXXXXXXXX)")
    recent = db.scalar(select(func.count()).select_from(OtpChallenge).where(
        OtpChallenge.tenant_id == tenant_id, OtpChallenge.value_normalized == value,
        OtpChallenge.created_at > now_utc() - timedelta(minutes=15))) or 0
    if recent >= MAX_SENDS_15M:
        raise ApiError(429, "RATE_LIMITED", "Too many codes requested — please wait a few minutes")
    code = otp_code()
    db.add(OtpChallenge(tenant_id=tenant_id, kind=kind, value_normalized=value, code_hash=otp_hash(code, value),
                        guest_session_id=guest_session_id, expires_at=now_utc() + OTP_TTL))
    tenant = db.get(Tenant, tenant_id)
    body = mailer.wrap_html(tenant.name, f"<p>Your {tenant.name} verification code is</p>"
                                         f"<p style=\"font-size:28px;font-weight:700;letter-spacing:6px\">{code}</p>"
                                         "<p>It expires in 5 minutes. Never share this code with anyone.</p>")
    msg = mailer.queue(db, tenant_id=tenant_id, to=value, channel=kind, kind="OTP",
                       subject=f"{code} is your {tenant.name} code", body_html=body)
    deliverable = kind == "EMAIL" and settings.smtp_enabled
    if deliverable:
        db.flush()
        mailer.deliver_pending(db, limit=5)
        deliverable = msg.status == "SENT"
    # The OTP message body is stored for the mailbox; mask the code there after queuing.
    out = {"sent": True, "channel": kind, "to": mask_identity(kind, value), "expires_in": int(OTP_TTL.total_seconds())}
    if settings.OTP_DEV_MODE and not deliverable:
        out["dev_code"] = code
        out["dev_note"] = ("No SMTP configured" if kind == "EMAIL" else "No WhatsApp Business provider configured") + \
                          " — showing the code on screen (development mode)."
    msg.body_html = body.replace(code, "••••••")
    msg.subject = f"Your {tenant.name} verification code"
    return out


def verify_otp(db: Session, tenant_id: uuid.UUID, kind: str, raw_value: str, code: str, guest: GuestSession | None,
               *, name: str | None = None, marketing_opt_in: bool | None = None) -> tuple[Customer, bool]:
    value = normalize_identity(kind, raw_value)
    if not value:
        raise ApiError(400, "VALIDATION_FAILED", "Invalid email or number")
    ch = db.scalars(select(OtpChallenge).where(
        OtpChallenge.tenant_id == tenant_id, OtpChallenge.value_normalized == value, OtpChallenge.kind == kind,
        OtpChallenge.consumed_at.is_(None)).order_by(OtpChallenge.created_at.desc())).first()
    if not ch or ch.expires_at < now_utc():
        raise ApiError(400, "OTP_EXPIRED", "The code has expired — request a new one")
    if ch.attempts >= MAX_ATTEMPTS:
        raise ApiError(429, "RATE_LIMITED", "Too many wrong attempts — request a new code")
    ch.attempts += 1
    if ch.code_hash != otp_hash((code or "").strip(), value):
        db.commit()
        raise ApiError(400, "OTP_INVALID", "That code is not correct")
    ch.consumed_at = now_utc()

    created = False
    ident = db.scalars(select(CustomerIdentity).where(
        CustomerIdentity.tenant_id == tenant_id, CustomerIdentity.kind == kind,
        CustomerIdentity.value_normalized == value, CustomerIdentity.verified_at.is_not(None))).first()
    if ident:
        customer = db.get(Customer, ident.customer_id)
    else:
        code_ = random_code(8)
        while db.scalar(select(Customer.id).where(Customer.public_code == code_)):
            code_ = random_code(8)
        customer = Customer(tenant_id=tenant_id, public_code=code_, full_name=(name or "").strip()[:120] or None,
                            marketing_opt_in=bool(marketing_opt_in) if marketing_opt_in is not None else True)
        db.add(customer)
        db.flush()
        db.add(CustomerIdentity(tenant_id=tenant_id, customer_id=customer.id, kind=kind, value_normalized=value,
                                verified_at=now_utc()))
        created = True
    if name and not customer.full_name:
        customer.full_name = name.strip()[:120]
    if marketing_opt_in is not None and not created:
        customer.marketing_opt_in = marketing_opt_in
    db.flush()
    loyalty.get_account(db, tenant_id, customer.id)  # issues the card (+ welcome bonus) on first verification
    if created:
        rule = loyalty.active_rule(db, tenant_id)
        mailer.trigger(db, tenant_id, "WELCOME", customer, {"points": rule.welcome_bonus_points},
                       dedupe_key=f"WELCOME:{customer.id}")
    if guest is not None:
        # attach this guest's unpaid orders so points post on settlement (guest-claim proof = this capability)
        guest.customer_id = customer.id
        for o in db.scalars(select(Order).where(Order.guest_session_id == guest.id, Order.is_paid.is_(False))).all():
            o.customer_id = o.customer_id or customer.id
    return customer, created
