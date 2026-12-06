"""Mailbox: message outbox, templating, automations, audiences and the delivery worker."""
import html
import smtplib
import ssl
import uuid
from datetime import timedelta
from email.message import EmailMessage

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.utils import now_utc
from app.models import (
    AutomationRule, Campaign, Customer, CustomerIdentity, LoyaltyAccount, LoyaltyEntry, Message, Tenant,
)

DEFAULT_AUTOMATIONS = {
    "WELCOME": ("Welcome to the rewards card",
                "Welcome to {{restaurant}} Rewards, {{name}}!",
                "<p>Assalamu alaikum {{name}},</p><p>Thank you for joining <b>{{restaurant}} Rewards</b>. "
                "Your card number is <b>{{card}}</b> and we've added <b>{{points}} welcome points</b> to it.</p>"
                "<p>You earn points on every paid order and can use them for discounts on your next visit.</p>"),
    "POINTS_EARNED": ("Points earned after each paid order",
                      "You earned {{points}} points at {{restaurant}}",
                      "<p>Hi {{name}},</p><p>Thanks for dining with us! <b>{{points}} points</b> were added to card "
                      "{{card}}. Your balance is now <b>{{balance}} points</b>.</p>"),
    "NEW_ITEM": ("Announce new menu items to opted-in guests",
                 "New at {{restaurant}}: {{item}}",
                 "<p>Hi {{name}},</p><p>We just added <b>{{item}}</b> to our menu — {{item_desc}}</p>"
                 "<p>Price: <b>{{price}}</b>. Come try it soon!</p>"),
    "NEW_OFFER": ("Announce new member offers",
                  "A new offer for you: {{offer}}",
                  "<p>Hi {{name}},</p><p>Good news — <b>{{offer}}</b> is now available for {{restaurant}} "
                  "Rewards members.</p><p>{{offer_desc}}</p><p>Show your card {{card}} or scan the table QR to use it.</p>"),
    "WIN_BACK": ("We miss you — guests inactive for N days",
                 "We miss you at {{restaurant}}, {{name}}",
                 "<p>Hi {{name}},</p><p>It's been a while! You still have <b>{{balance}} points</b> on card {{card}}.</p>"
                 "<p>Visit us this week and enjoy your favourites again.</p>"),
}
MARKETING_TRIGGERS = {"NEW_ITEM", "NEW_OFFER", "WIN_BACK"}


def render(template: str, ctx: dict, escape: bool = True) -> str:
    out = template
    for k, v in ctx.items():
        val = "" if v is None else str(v)
        out = out.replace("{{" + k + "}}", html.escape(val) if escape else val)
    return out


def wrap_html(restaurant: str, body: str) -> str:
    return (
        "<div style=\"font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;border:1px solid #E5E7EB;"
        "border-radius:12px;overflow:hidden\"><div style=\"background:linear-gradient(135deg,#4C1D95,#7C3AED);"
        f"color:#fff;padding:18px 22px;font-size:18px;font-weight:700\">{html.escape(restaurant)}</div>"
        f"<div style=\"padding:20px 22px;color:#111827;font-size:15px;line-height:1.55\">{body}</div>"
        "<div style=\"padding:12px 22px;background:#F9FAFB;color:#6B7280;font-size:12px\">You receive this because you "
        "joined our rewards card. Reply STOP or ask staff to unsubscribe. Powered by RestoNex.</div></div>"
    )


def contact(db: Session, customer_id: uuid.UUID) -> CustomerIdentity | None:
    rows = db.scalars(select(CustomerIdentity).where(CustomerIdentity.customer_id == customer_id,
                                                     CustomerIdentity.verified_at.is_not(None))
                      .order_by(CustomerIdentity.kind)).all()
    return rows[0] if rows else None


def queue(db: Session, *, tenant_id, to: str, channel: str, kind: str, subject: str, body_html: str,
          customer_id=None, campaign_id=None, dedupe_key: str | None = None) -> Message | None:
    if dedupe_key and db.scalar(select(Message.id).where(Message.dedupe_key == dedupe_key)):
        return None
    m = Message(tenant_id=tenant_id, customer_id=customer_id, campaign_id=campaign_id, channel=channel, kind=kind,
                to_address=to, subject=subject[:200], body_html=body_html, dedupe_key=dedupe_key)
    db.add(m)
    return m


def customer_ctx(db: Session, customer: Customer, extra: dict | None = None) -> dict:
    tenant = db.get(Tenant, customer.tenant_id)
    acct = db.scalars(select(LoyaltyAccount).where(LoyaltyAccount.customer_id == customer.id)).first()
    bal = 0
    if acct:
        bal = int(db.scalar(select(func.coalesce(func.sum(LoyaltyEntry.points), 0)).where(LoyaltyEntry.account_id == acct.id)))
    return {"name": customer.full_name or "friend", "restaurant": tenant.name, "card": acct.card_number if acct else "",
            "balance": bal, **(extra or {})}


def get_rule(db: Session, tenant_id, trigger: str) -> AutomationRule | None:
    return db.scalars(select(AutomationRule).where(AutomationRule.tenant_id == tenant_id,
                                                   AutomationRule.trigger == trigger)).first()


def trigger(db: Session, tenant_id, trigger_key: str, customer: Customer, extra: dict | None = None,
            dedupe_key: str | None = None) -> Message | None:
    rule = get_rule(db, tenant_id, trigger_key)
    if not rule or not rule.is_enabled:
        return None
    if trigger_key in MARKETING_TRIGGERS and not customer.marketing_opt_in:
        return None
    ident = contact(db, customer.id)
    if not ident:
        return None
    ctx = customer_ctx(db, customer, extra)
    body = wrap_html(ctx["restaurant"], render(rule.body_html, ctx))
    return queue(db, tenant_id=tenant_id, to=ident.value_normalized, channel=ident.kind, kind=trigger_key,
                 subject=render(rule.subject, ctx, escape=False), body_html=body, customer_id=customer.id,
                 dedupe_key=dedupe_key)


def audience(db: Session, tenant_id, kind: str, param: str | None) -> list[Customer]:
    q = select(Customer).where(Customer.tenant_id == tenant_id, Customer.status == "ACTIVE",
                               Customer.marketing_opt_in.is_(True))
    customers = db.scalars(q).all()
    if kind == "INACTIVE":
        days = int(param or 30)
        cutoff = now_utc() - timedelta(days=days)
        customers = [c for c in customers if c.last_visit_at is None or c.last_visit_at < cutoff]
    elif kind in ("TIER", "MIN_POINTS"):
        out = []
        for c in customers:
            acct = db.scalars(select(LoyaltyAccount).where(LoyaltyAccount.customer_id == c.id)).first()
            if not acct:
                continue
            if kind == "TIER" and str(acct.tier_id) == str(param):
                out.append(c)
            if kind == "MIN_POINTS":
                bal = int(db.scalar(select(func.coalesce(func.sum(LoyaltyEntry.points), 0))
                                    .where(LoyaltyEntry.account_id == acct.id)))
                if bal >= int(param or 0):
                    out.append(c)
        customers = out
    return [c for c in customers if contact(db, c.id)]


def send_campaign(db: Session, campaign: Campaign) -> int:
    n = 0
    for c in audience(db, campaign.tenant_id, campaign.audience, campaign.audience_param):
        ident = contact(db, c.id)
        ctx = customer_ctx(db, c)
        body = wrap_html(ctx["restaurant"], render(campaign.body_html, ctx))  # values escaped, template HTML kept
        if queue(db, tenant_id=campaign.tenant_id, to=ident.value_normalized, channel=ident.kind, kind="CAMPAIGN",
                 subject=render(campaign.subject, ctx, escape=False), body_html=body, customer_id=c.id,
                 campaign_id=campaign.id, dedupe_key=f"campaign:{campaign.id}:{c.id}"):
            n += 1
    campaign.status = "SENT"
    campaign.recipients = n
    campaign.sent_at = now_utc()
    return n


def broadcast(db: Session, tenant_id, trigger_key: str, extra: dict, source_id: str, created_by=None) -> int:
    """NEW_ITEM / NEW_OFFER: create a campaign record and queue to every opted-in customer."""
    rule = get_rule(db, tenant_id, trigger_key)
    if not rule or not rule.is_enabled:
        return 0
    camp = Campaign(tenant_id=tenant_id, name=render(rule.subject, {"restaurant": "", **extra}, escape=False).strip(),
                    subject=rule.subject, body_html=rule.body_html, audience="ALL_OPTED_IN", trigger=trigger_key,
                    status="SENDING", created_by=created_by)
    db.add(camp)
    db.flush()
    n = 0
    for c in audience(db, tenant_id, "ALL_OPTED_IN", None):
        if trigger(db, tenant_id, trigger_key, c, extra, dedupe_key=f"{trigger_key}:{source_id}:{c.id}"):
            n += 1
    camp.status, camp.recipients, camp.sent_at = "SENT", n, now_utc()
    for m in db.new:
        if isinstance(m, Message) and m.kind == trigger_key and m.campaign_id is None:
            m.campaign_id = camp.id
    return n


def run_win_back(db: Session) -> int:
    n = 0
    for rule in db.scalars(select(AutomationRule).where(AutomationRule.trigger == "WIN_BACK",
                                                        AutomationRule.is_enabled.is_(True))).all():
        if rule.last_run_at and rule.last_run_at > now_utc() - timedelta(hours=20):
            continue
        month = now_utc().strftime("%Y%m")
        for c in audience(db, rule.tenant_id, "INACTIVE", str(rule.param_days)):
            if c.last_visit_at is None:
                continue  # never visited after joining — not a win-back case
            if trigger(db, rule.tenant_id, "WIN_BACK", c, dedupe_key=f"WIN_BACK:{c.id}:{month}"):
                n += 1
        rule.last_run_at = now_utc()
    return n


# Reserved / demo domains never receive mail (RFC 2606/6761): sending there only burns quota and hurts sender reputation.
_RESERVED = ("example.com", "example.org", "example.net")
_RESERVED_TLDS = (".test", ".example", ".invalid", ".localhost", ".local")


def undeliverable(address: str) -> bool:
    domain = (address or "").rsplit("@", 1)[-1].strip().lower()
    return not domain or domain in _RESERVED or domain.endswith(_RESERVED_TLDS) or any(domain.endswith("." + d) for d in _RESERVED)


def smtp_connect() -> smtplib.SMTP:
    """Port 465 = implicit TLS (SMTPS); otherwise plain + STARTTLS when SMTP_TLS (587, e.g. Brevo, Gmail, SES)."""
    ctx = ssl.create_default_context()
    if settings.SMTP_PORT == 465:
        s = smtplib.SMTP_SSL(settings.SMTP_HOST, 465, timeout=20, context=ctx)
    else:
        s = smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=20)
        if settings.SMTP_TLS:
            s.starttls(context=ctx)
    if settings.SMTP_USER:
        s.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
    return s


def send_now(to: str, subject: str, body_html: str) -> None:
    em = EmailMessage()
    em["Subject"] = subject
    em["From"] = settings.SMTP_FROM
    em["To"] = to
    em.set_content("This message needs an HTML-capable email client.")
    em.add_alternative(body_html, subtype="html")
    with smtp_connect() as s:
        s.send_message(em)


def _smtp_send(msg: Message) -> None:
    send_now(msg.to_address, msg.subject, msg.body_html)


def deliver_pending(db: Session, limit: int = 50) -> int:
    """Email goes out through SMTP when configured; otherwise (and for WhatsApp, which needs a Business API
    provider) the message is marked SIMULATED so it stays visible in the mailbox without pretending it was sent."""
    msgs = db.scalars(select(Message).where(Message.status == "QUEUED").order_by(Message.created_at).limit(limit)).all()
    for m in msgs:
        m.attempts += 1
        if m.channel == "EMAIL" and settings.smtp_enabled and undeliverable(m.to_address):
            m.status, m.sent_at, m.error = "SIMULATED", now_utc(), "Demo/reserved address — not sent"
        elif m.channel == "EMAIL" and settings.smtp_enabled:
            try:
                _smtp_send(m)
                m.status, m.sent_at, m.error = "SENT", now_utc(), None
            except Exception as exc:  # noqa: BLE001 — record any transport failure on the row
                m.error = str(exc)[:300]
                if m.attempts >= 3:
                    m.status = "FAILED"
        else:
            m.status = "SIMULATED"
            m.sent_at = now_utc()
            m.error = "No SMTP configured" if m.channel == "EMAIL" else "No WhatsApp Business provider configured"
    return len(msgs)
