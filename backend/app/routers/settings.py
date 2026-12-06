from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings as cfg
from app.core.db import get_db
from app.core.deps import Actor, ApiError, audit, require, require_any
from app.models import AuditLog, Branch, Tenant

router = APIRouter(tags=["settings"])

# Sample rate table — must be confirmed with a VAT adviser before any compliance claim (PRD §14).
VAT_CATEGORIES = {
    "NON_AC": ("Non-AC restaurant", 500),
    "AC": ("AC restaurant", 500),
    "TAKEAWAY": ("Takeaway / sweets shop", 500),
    "HOTEL": ("Hotel restaurant", 1000),
    "STAR_HOTEL": ("Star hotel / bar", 1500),
    "CUSTOM": ("Custom rate", None),
}


@router.get("/settings")
def get_settings(actor: Actor = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    t = db.get(Tenant, actor.tenant_id)
    b = actor.branch
    return {
        "tenant": {"name": t.name, "legal_name": t.legal_name, "bin_no": t.bin_no, "phone": t.phone, "email": t.email,
                   "slug": t.slug, "plan": t.plan},
        "branch": {"name": b.name, "code": b.code, "address": b.address, "phone": b.phone,
                   "outlet_category": b.outlet_category, "vat_rate_bp": b.vat_rate_bp,
                   "service_charge_bp": b.service_charge_bp, "qr_auto_open": b.qr_auto_open,
                   "task_ack_seconds": b.task_ack_seconds, "menu_version": b.menu_version,
                   "payment_methods": b.payment_methods.split(","), "receipt_footer": b.receipt_footer},
        "vat_categories": [{"key": k, "label": v[0], "rate_bp": v[1]} for k, v in VAT_CATEGORIES.items()],
        "system": {"smtp_enabled": cfg.smtp_enabled, "otp_dev_mode": cfg.OTP_DEV_MODE,
                   "whatsapp_enabled": False, "public_app_url": cfg.PUBLIC_APP_URL},
    }


class SettingsIn(BaseModel):
    restaurant_name: str | None = Field(default=None, max_length=160)
    legal_name: str | None = None
    bin_no: str | None = None
    tenant_phone: str | None = None
    tenant_email: str | None = None
    branch_name: str | None = None
    address: str | None = None
    branch_phone: str | None = None
    outlet_category: str | None = None
    vat_rate_bp: int | None = Field(default=None, ge=0, le=3000)
    service_charge_bp: int | None = Field(default=None, ge=0, le=2000)
    qr_auto_open: bool | None = None
    task_ack_seconds: int | None = Field(default=None, ge=15, le=900)
    payment_methods: list[str] | None = None
    receipt_footer: str | None = Field(default=None, max_length=200)


@router.patch("/settings")
def update_settings(body: SettingsIn, actor: Actor = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    t = db.get(Tenant, actor.tenant_id)
    b = db.get(Branch, actor.branch_id)
    before = {"vat": b.vat_rate_bp, "sc": b.service_charge_bp, "cat": b.outlet_category}
    for src, obj, attr in [("restaurant_name", t, "name"), ("legal_name", t, "legal_name"), ("bin_no", t, "bin_no"),
                           ("tenant_phone", t, "phone"), ("tenant_email", t, "email"), ("branch_name", b, "name"),
                           ("address", b, "address"), ("branch_phone", b, "phone"), ("qr_auto_open", b, "qr_auto_open"),
                           ("task_ack_seconds", b, "task_ack_seconds"), ("service_charge_bp", b, "service_charge_bp")]:
        val = getattr(body, src)
        if val is not None:
            setattr(obj, attr, val)
    if body.payment_methods is not None:
        allowed = [m for m in ("CASH", "BKASH", "NAGAD", "BANGLA_QR", "CARD") if m in body.payment_methods]
        if "CASH" not in allowed:
            allowed.insert(0, "CASH")  # cash is always accepted
        b.payment_methods = ",".join(allowed)
    if body.receipt_footer is not None:
        b.receipt_footer = body.receipt_footer.strip() or None
    if body.outlet_category:
        if body.outlet_category not in VAT_CATEGORIES:
            raise ApiError(400, "VALIDATION_FAILED", "Unknown outlet category")
        b.outlet_category = body.outlet_category
        preset = VAT_CATEGORIES[body.outlet_category][1]
        b.vat_rate_bp = preset if preset is not None else (body.vat_rate_bp if body.vat_rate_bp is not None else b.vat_rate_bp)
    elif body.vat_rate_bp is not None:
        b.vat_rate_bp = body.vat_rate_bp
    after = {"vat": b.vat_rate_bp, "sc": b.service_charge_bp, "cat": b.outlet_category}
    audit(db, actor.tenant_id, actor.user, "settings.update",
          "Settings updated" + (" · tax policy changed" if before != after else ""), "branch", b.id,
          {"before": before, "after": after})
    db.commit()
    return {"ok": True}


@router.get("/audit")
def audit_log(limit: int = Query(100, le=500), actor: Actor = Depends(require("audit.view")), db: Session = Depends(get_db)):
    rows = db.scalars(select(AuditLog).where(AuditLog.tenant_id == actor.tenant_id)
                      .order_by(AuditLog.at.desc()).limit(limit)).all()
    return [{"id": r.id, "at": r.at.isoformat(), "actor": r.actor_name, "action": r.action, "summary": r.summary,
             "object_type": r.object_type, "object_id": r.object_id} for r in rows]


class TestEmailIn(BaseModel):
    to: str | None = Field(default=None, max_length=200)


@router.post("/settings/test-email")
def test_email(body: TestEmailIn, actor: Actor = Depends(require_any("settings.manage", "mailbox.send")), db: Session = Depends(get_db)):
    """Send one real email through the configured SMTP server and report the server's answer (no queue, no retry)."""
    from app.services import mailer
    if not cfg.smtp_enabled:
        raise ApiError(400, "SMTP_NOT_CONFIGURED", "SMTP is not configured on the server (SMTP_HOST and friends in the environment)")
    to = (body.to or actor.user.email or "").strip()
    if "@" not in to:
        raise ApiError(400, "EMAIL_REQUIRED", "Enter an email address to send the test to")
    if mailer.undeliverable(to):
        raise ApiError(400, "EMAIL_RESERVED", "That is a demo/reserved address that cannot receive mail — use a real inbox")
    tenant = db.get(Tenant, actor.tenant_id)
    try:
        mailer.send_now(to, f"{tenant.name}: test email from RestoNex",
                        mailer.wrap_html(tenant.name, "<p>This is a test email from RestoNex.</p>"
                                         "<p>If you can read this, email delivery (OTP codes, rewards and campaigns) works.</p>"))
    except Exception as exc:  # noqa: BLE001 — show the SMTP server's own answer to the manager
        raise ApiError(502, "SMTP_FAILED", f"The mail server refused the message: {str(exc)[:240]}") from None
    audit(db, actor.tenant_id, actor.user, "email.test", f"Test email sent to {to}", "tenant", actor.tenant_id)
    db.commit()
    return {"ok": True, "to": to}
