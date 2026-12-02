"""Mailbox: outbox of every email / WhatsApp message, campaigns to repeat customers, automations."""
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import get_db
from app.core.deps import Actor, ApiError, audit, get_owned, require
from app.models import AutomationRule, Campaign, Customer, Message, Tenant
from app.services import mailer

router = APIRouter(prefix="/mailbox", tags=["mailbox"])


@router.get("/summary")
def summary(actor: Actor = Depends(require("mailbox.view")), db: Session = Depends(get_db)):
    counts = dict(db.execute(select(Message.status, func.count()).where(Message.tenant_id == actor.tenant_id)
                             .group_by(Message.status)).all())
    reach = len(mailer.audience(db, actor.tenant_id, "ALL_OPTED_IN", None))
    return {"counts": {k: int(v) for k, v in counts.items()}, "reachable_customers": reach,
            "smtp_enabled": settings.smtp_enabled, "whatsapp_enabled": False}


@router.get("/messages")
def messages(status: str | None = None, kind: str | None = None, q: str | None = None, limit: int = Query(100, le=500),
             actor: Actor = Depends(require("mailbox.view")), db: Session = Depends(get_db)):
    qry = select(Message, Customer.full_name).outerjoin(Customer, Customer.id == Message.customer_id).where(Message.tenant_id == actor.tenant_id)
    if status:
        qry = qry.where(Message.status == status)
    if kind:
        qry = qry.where(Message.kind == kind)
    if q:
        qry = qry.where(Message.subject.ilike(f"%{q}%") | Message.to_address.ilike(f"%{q}%"))
    rows = db.execute(qry.order_by(Message.created_at.desc()).limit(limit)).all()
    return [{"id": m.id, "channel": m.channel, "kind": m.kind, "to": m.to_address, "customer": name, "subject": m.subject,
             "status": m.status, "error": m.error, "created_at": m.created_at.isoformat(),
             "sent_at": m.sent_at.isoformat() if m.sent_at else None} for m, name in rows]


@router.get("/messages/{message_id}")
def message(message_id: str, actor: Actor = Depends(require("mailbox.view")), db: Session = Depends(get_db)):
    m = get_owned(db, Message, message_id, actor.tenant_id, "Message")
    return {"id": m.id, "channel": m.channel, "kind": m.kind, "to": m.to_address, "subject": m.subject,
            "body_html": m.body_html, "status": m.status, "error": m.error, "created_at": m.created_at.isoformat()}


@router.post("/messages/{message_id}/retry")
def retry(message_id: str, actor: Actor = Depends(require("mailbox.send")), db: Session = Depends(get_db)):
    m = get_owned(db, Message, message_id, actor.tenant_id, "Message")
    if m.status not in ("FAILED", "SIMULATED"):
        raise ApiError(409, "VALIDATION_FAILED", "Only failed or simulated messages can be retried")
    m.status, m.attempts, m.error = "QUEUED", 0, None
    db.commit()
    return {"ok": True}


@router.get("/campaigns")
def campaigns(actor: Actor = Depends(require("mailbox.view")), db: Session = Depends(get_db)):
    rows = db.scalars(select(Campaign).where(Campaign.tenant_id == actor.tenant_id).order_by(Campaign.created_at.desc()).limit(100)).all()
    return [{"id": c.id, "name": c.name, "subject": c.subject, "audience": c.audience, "audience_param": c.audience_param,
             "trigger": c.trigger, "status": c.status, "recipients": c.recipients, "body_html": c.body_html,
             "created_at": c.created_at.isoformat(), "sent_at": c.sent_at.isoformat() if c.sent_at else None} for c in rows]


class CampaignIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    subject: str = Field(min_length=2, max_length=200)
    body_html: str = Field(min_length=2)
    audience: str = "ALL_OPTED_IN"
    audience_param: str | None = None
    send_now: bool = False


class AudienceIn(BaseModel):
    audience: str = "ALL_OPTED_IN"
    audience_param: str | None = None


@router.post("/audience-preview")
def audience_preview(body: AudienceIn, actor: Actor = Depends(require("mailbox.view")), db: Session = Depends(get_db)):
    people = mailer.audience(db, actor.tenant_id, body.audience, body.audience_param)
    return {"count": len(people), "sample": [c.full_name or c.public_code for c in people[:8]]}


@router.post("/campaigns")
def create_campaign(body: CampaignIn, actor: Actor = Depends(require("mailbox.send")), db: Session = Depends(get_db)):
    if body.audience not in ("ALL_OPTED_IN", "TIER", "INACTIVE", "MIN_POINTS"):
        raise ApiError(400, "VALIDATION_FAILED", "Unknown audience")
    c = Campaign(tenant_id=actor.tenant_id, name=body.name, subject=body.subject, body_html=body.body_html,
                 audience=body.audience, audience_param=body.audience_param, created_by=actor.user.id)
    db.add(c)
    db.flush()
    n = 0
    if body.send_now:
        n = mailer.send_campaign(db, c)
    audit(db, actor.tenant_id, actor.user, "mailbox.campaign", f"Campaign “{c.name}” {'sent to ' + str(n) if body.send_now else 'saved'}",
          "campaign", c.id)
    db.commit()
    return {"id": c.id, "queued": n}


@router.post("/campaigns/{campaign_id}/send")
def send(campaign_id: str, actor: Actor = Depends(require("mailbox.send")), db: Session = Depends(get_db)):
    c = get_owned(db, Campaign, campaign_id, actor.tenant_id, "Campaign")
    if c.status == "SENT":
        raise ApiError(409, "ALREADY_SENT", "This campaign was already sent")
    n = mailer.send_campaign(db, c)
    audit(db, actor.tenant_id, actor.user, "mailbox.campaign", f"Campaign “{c.name}” sent to {n}", "campaign", c.id)
    db.commit()
    return {"queued": n}


@router.get("/automations")
def automations(actor: Actor = Depends(require("mailbox.view")), db: Session = Depends(get_db)):
    rows = db.scalars(select(AutomationRule).where(AutomationRule.tenant_id == actor.tenant_id).order_by(AutomationRule.created_at)).all()
    sent = dict(db.execute(select(Message.kind, func.count()).where(Message.tenant_id == actor.tenant_id).group_by(Message.kind)).all())
    return [{"id": r.id, "trigger": r.trigger, "name": r.name, "subject": r.subject, "body_html": r.body_html,
             "is_enabled": r.is_enabled, "param_days": r.param_days, "sent": int(sent.get(r.trigger, 0)),
             "marketing": r.trigger in mailer.MARKETING_TRIGGERS} for r in rows]


class AutomationIn(BaseModel):
    subject: str = Field(min_length=2, max_length=200)
    body_html: str = Field(min_length=2)
    is_enabled: bool = True
    param_days: int = Field(default=30, ge=7, le=365)


@router.put("/automations/{rule_id}")
def update_automation(rule_id: str, body: AutomationIn, actor: Actor = Depends(require("mailbox.send")), db: Session = Depends(get_db)):
    r = get_owned(db, AutomationRule, rule_id, actor.tenant_id, "Automation")
    r.subject, r.body_html, r.is_enabled, r.param_days = body.subject, body.body_html, body.is_enabled, body.param_days
    audit(db, actor.tenant_id, actor.user, "mailbox.automation", f"{r.name}: {'on' if r.is_enabled else 'off'}", "automation", r.id)
    db.commit()
    return {"ok": True}


@router.post("/preview")
def preview(body: CampaignIn, actor: Actor = Depends(require("mailbox.view")), db: Session = Depends(get_db)):
    t = db.get(Tenant, actor.tenant_id)
    ctx = {"name": "Ayesha", "restaurant": t.name, "card": "RNX-7K2M-9QXA", "balance": 342, "points": 25,
           "item": "Kacchi Biryani", "item_desc": "slow-cooked dum biryani", "price": "৳450", "offer": "10% off",
           "offer_desc": "Members save 10% this week"}
    return {"subject": mailer.render(body.subject, ctx, escape=False),
            "html": mailer.wrap_html(t.name, mailer.render(body.body_html, ctx, escape=False))}
