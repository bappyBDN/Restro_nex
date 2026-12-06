"""Guest QR experience (FR-005/006/008/011): no sign-up to order; optional rewards card via email/WhatsApp OTP."""
import io
import uuid
from datetime import timedelta
from functools import lru_cache

from PIL import Image

from fastapi import APIRouter, Depends, Header, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import get_db
from app.core.deps import ApiError
from app.core.security import create_token, decode_token, new_opaque_token, sha256
from app.core.utils import now_utc
from app.models import (
    MenuImage, Branch, Customer, DiningTable, GuestSession, Invoice, LoyaltyEntry, Order, OrderItem, TableSession, Tenant,
)
from app.services import loyalty, orders as order_svc, tasks as task_svc
from app.services.identity import start_otp, verify_otp
from app.services.pricing import calc_bill, clean_note
from .floor import active_session, open_session
from .menu import serialize_menu

router = APIRouter(prefix="/public", tags=["guest"])

GUEST_TTL = timedelta(hours=6)
ORDER_LIMIT = (6, timedelta(minutes=10))  # submissions per capability per window
OPEN_STATES = ("SEATED", "ACTIVE", "BILLING")


def table_by_token(db: Session, qr_token: str) -> tuple[DiningTable, Branch, Tenant]:
    t = db.scalars(select(DiningTable).where(DiningTable.qr_token == qr_token, DiningTable.is_active.is_(True))).first()
    if not t:
        raise ApiError(404, "QR_INVALID", "This QR code is not valid any more — please ask staff")
    b = db.get(Branch, t.branch_id)
    return t, b, db.get(Tenant, t.tenant_id)


def customer_from_token(db: Session, token: str | None, tenant_id) -> Customer | None:
    if not token:
        return None
    p = decode_token(token)
    if not p or p.get("kind") != "customer" or p.get("tid") != str(tenant_id):
        return None
    c = db.get(Customer, uuid.UUID(p["sub"]))
    return c if c and c.status == "ACTIVE" else None


def guest_from_token(db: Session, token: str | None) -> tuple[GuestSession, TableSession | None]:
    if not token:
        raise ApiError(401, "GUEST_SESSION_REQUIRED", "Scan the table QR again")
    g = db.scalars(select(GuestSession).where(GuestSession.token_hash == sha256(token))).first()
    if not g or g.revoked_at or g.expires_at < now_utc():
        raise ApiError(401, "GUEST_SESSION_EXPIRED", "Your table session has ended — scan the QR again")
    ts = db.get(TableSession, g.table_session_id) if g.table_session_id else None
    g.last_seen_at = now_utc()
    return g, ts


@router.get("/qr/{qr_token}")
def scan(qr_token: str, db: Session = Depends(get_db)):
    t, b, tenant = table_by_token(db, qr_token)
    ts = active_session(db, t.id)
    menu = serialize_menu(db, tenant.id, public=True)
    return {
        "restaurant": {"name": tenant.name, "branch": b.name, "address": b.address, "phone": b.phone},
        "table": {"code": t.code, "capacity": t.capacity},
        "session": {"open": bool(ts and ts.state in OPEN_STATES), "state": ts.state if ts else None},
        "policy": {"vat_rate_bp": b.vat_rate_bp, "service_charge_bp": b.service_charge_bp, "qr_auto_open": b.qr_auto_open},
        "menu_version": b.menu_version, "menu": menu,
    }


class SessionIn(BaseModel):
    restore_token: str | None = None


@router.post("/qr/{qr_token}/session")
def start_session(qr_token: str, body: SessionIn, x_customer_token: str | None = Header(default=None),
                  db: Session = Depends(get_db)):
    t, b, tenant = table_by_token(db, qr_token)
    ts = active_session(db, t.id)
    # restore after browser close (FR-008): same capability if still bound to this table's live session
    if body.restore_token:
        g = db.scalars(select(GuestSession).where(GuestSession.token_hash == sha256(body.restore_token))).first()
        if g and not g.revoked_at and g.expires_at > now_utc() and ts and g.table_session_id == ts.id:
            g.last_seen_at = now_utc()
            customer = customer_from_token(db, x_customer_token, tenant.id)
            if customer and not g.customer_id:
                g.customer_id = customer.id
            db.commit()
            return {"guest_token": body.restore_token, "restored": True, "table_state": ts.state}
    if ts and ts.state not in OPEN_STATES:
        raise ApiError(409, "TABLE_SESSION_INACTIVE", "This table's bill is settled. Ask staff to seat you again.")
    if not ts:
        if not b.qr_auto_open:
            raise ApiError(409, "TABLE_NOT_OPEN", "Ordering starts after staff open your table — please call a waiter")
        ts = open_session(db, b, tenant.id, t, 2, None, via="QR")
    token = new_opaque_token()
    customer = customer_from_token(db, x_customer_token, tenant.id)
    db.add(GuestSession(tenant_id=tenant.id, branch_id=b.id, table_session_id=ts.id, token_hash=sha256(token),
                        customer_id=customer.id if customer else None, expires_at=now_utc() + GUEST_TTL))
    db.commit()
    return {"guest_token": token, "restored": False, "table_state": ts.state}


def _order_card(db: Session, o: Order, mine: bool) -> dict:
    items = db.scalars(select(OrderItem).where(OrderItem.order_id == o.id).order_by(OrderItem.placed_at)).all()
    return {"id": o.id, "public_no": o.public_no, "status": o.status, "is_paid": o.is_paid, "mine": mine,
            "created_at": o.created_at.isoformat(),
            "items": [{"name": i.item_name, "name_bn": i.item_name_bn, "detail": i.variant_name, "qty": i.qty,
                       "status": i.status, "line_total_paisa": i.unit_price_paisa * i.qty} for i in items]}


@router.get("/session")
def my_session(x_guest_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    g, ts = guest_from_token(db, x_guest_token)
    b = db.get(Branch, g.branch_id)
    orders = db.scalars(select(Order).where(Order.table_session_id == ts.id).order_by(Order.created_at)).all() if ts else []
    unpaid_sub = 0
    for o in orders:
        if not o.is_paid:
            unpaid_sub += o.subtotal_paisa
    customer = db.get(Customer, g.customer_id) if g.customer_id else None
    db.commit()
    return {
        "table_state": ts.state if ts else "CLOSED",
        "orders": [_order_card(db, o, o.guest_session_id == g.id) for o in orders],
        "bill": calc_bill(unpaid_sub, 0, b.service_charge_bp, b.vat_rate_bp) if unpaid_sub else None,
        "customer": loyalty.card_summary(db, customer, unpaid_sub or None) if customer else None,
    }


class GuestLine(BaseModel):
    menu_item_id: str
    variant_id: str | None = None
    option_ids: list[str] = []
    qty: int = Field(default=1, ge=1, le=20)
    note: str | None = Field(default=None, max_length=200)


class GuestOrderIn(BaseModel):
    lines: list[GuestLine] = Field(min_length=1, max_length=40)
    note: str | None = Field(default=None, max_length=500)
    guest_label: str | None = Field(default=None, max_length=60)


@router.post("/orders")
def guest_order(body: GuestOrderIn, idempotency_key: str = Header(alias="Idempotency-Key"),
                x_guest_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    g, ts = guest_from_token(db, x_guest_token)
    if not ts or ts.state not in OPEN_STATES:
        raise ApiError(409, "TABLE_SESSION_INACTIVE", "This table is closed for ordering — please call staff")
    n, window = ORDER_LIMIT
    recent = db.scalar(select(func.count()).select_from(Order).where(
        Order.guest_session_id == g.id, Order.created_at > now_utc() - window)) or 0
    already = db.scalar(select(Order.id).where(Order.tenant_id == g.tenant_id, Order.idempotency_key == idempotency_key))
    if recent >= n and not already:
        raise ApiError(429, "RATE_LIMITED", "Lots of orders in a short time — a waiter will confirm with you")
    branch = db.get(Branch, g.branch_id)
    order, replay = order_svc.place_order(
        db, tenant_id=g.tenant_id, branch=branch, channel="QR", lines=[l.model_dump() for l in body.lines],
        idempotency_key=idempotency_key, table_session=ts, guest_session_id=g.id, customer_id=g.customer_id,
        note=body.note, guest_label=body.guest_label)
    db.commit()
    return {"replayed": replay, "order": _order_card(db, order, True)}


class RequestIn(BaseModel):
    type: str = "CALL_WAITER"  # CALL_WAITER | TAKE_ORDER | WATER | CLEAN_TABLE | BILL_REQUEST
    note: str | None = Field(default=None, max_length=160)  # optional message for the waiter


@router.post("/requests")
def guest_request(body: RequestIn, x_guest_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    g, ts = guest_from_token(db, x_guest_token)
    kind = body.type.upper()
    if kind not in ("CALL_WAITER", "TAKE_ORDER", "WATER", "CLEAN_TABLE", "BILL_REQUEST"):
        raise ApiError(400, "VALIDATION_FAILED", "Unknown request")
    note = clean_note(body.note, 160)
    if not ts or ts.state == "CLOSED":
        raise ApiError(409, "TABLE_SESSION_INACTIVE", "Your table session has ended")
    branch = db.get(Branch, g.branch_id)
    task = task_svc.create_task(db, tenant_id=g.tenant_id, branch=branch, type_=kind, table_session=ts, note=note)
    if note and task.note != note:  # asked again within the de-dupe window: keep the newest message
        task.note = note
    if kind == "BILL_REQUEST" and ts.state in ("SEATED", "ACTIVE"):
        ts.state = "BILLING"
        ts.version += 1
    db.commit()
    return {"ok": True, "repeat_count": task.repeat_count}


# ---------------- rewards card ----------------
class OtpStartIn(BaseModel):
    kind: str
    value: str = Field(min_length=3, max_length=160)


@router.post("/otp/start")
def otp_start(body: OtpStartIn, x_guest_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    g, _ = guest_from_token(db, x_guest_token)
    res = start_otp(db, g.tenant_id, body.kind.upper(), body.value, g.id)
    db.commit()
    return res


class OtpVerifyIn(OtpStartIn):
    code: str = Field(min_length=4, max_length=8)
    name: str | None = Field(default=None, max_length=120)
    marketing_opt_in: bool = True


@router.post("/otp/verify")
def otp_verify(body: OtpVerifyIn, x_guest_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    g, _ = guest_from_token(db, x_guest_token)
    customer, created = verify_otp(db, g.tenant_id, body.kind.upper(), body.value, body.code, g,
                                   name=body.name, marketing_opt_in=body.marketing_opt_in)
    db.commit()
    token = create_token(str(customer.id), "customer", {"tid": str(g.tenant_id)}, minutes=settings.CUSTOMER_TOKEN_DAYS * 24 * 60)
    return {"customer_token": token, "created": created, "card": loyalty.card_summary(db, customer)}


def _me(db: Session, x_customer_token: str | None, x_guest_token: str | None) -> Customer:
    tenant_id = None
    if x_guest_token:
        g, _ = guest_from_token(db, x_guest_token)
        tenant_id = g.tenant_id
    p = decode_token(x_customer_token or "")
    if not p or p.get("kind") != "customer":
        raise ApiError(401, "CUSTOMER_SESSION_REQUIRED", "Verify your email or WhatsApp to open your card")
    c = customer_from_token(db, x_customer_token, tenant_id or p.get("tid"))
    if not c:
        raise ApiError(401, "CUSTOMER_SESSION_REQUIRED", "Please verify again")
    return c


@router.get("/me")
def me(x_customer_token: str | None = Header(default=None), x_guest_token: str | None = Header(default=None),
       db: Session = Depends(get_db)):
    c = _me(db, x_customer_token, x_guest_token)
    card = loyalty.card_summary(db, c)
    acct = loyalty.get_account(db, c.tenant_id, c.id)
    entries = db.scalars(select(LoyaltyEntry).where(LoyaltyEntry.account_id == acct.id)
                         .order_by(LoyaltyEntry.created_at.desc()).limit(20)).all()
    visits = db.scalar(select(func.count()).select_from(Invoice).where(Invoice.customer_id == c.id)) or 0
    db.commit()
    return {**card, "visits": visits,
            "history": [{"kind": e.kind, "points": e.points, "note": e.note, "at": e.created_at.isoformat()} for e in entries]}


class ProfileIn(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    birthday: str | None = Field(default=None, pattern=r"^\d{2}-\d{2}$")
    marketing_opt_in: bool | None = None


@router.patch("/me")
def update_me(body: ProfileIn, x_customer_token: str | None = Header(default=None),
              x_guest_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    c = _me(db, x_customer_token, x_guest_token)
    if body.name is not None:
        c.full_name = body.name.strip() or None
    if body.birthday is not None:
        c.birthday = body.birthday
    if body.marketing_opt_in is not None:
        c.marketing_opt_in = body.marketing_opt_in
    db.commit()
    return {"ok": True}


@router.post("/me/link")
def link_card(x_customer_token: str | None = Header(default=None), x_guest_token: str | None = Header(default=None),
              db: Session = Depends(get_db)):
    """Returning guest: attach a saved card to this table visit so the order earns points."""
    g, _ = guest_from_token(db, x_guest_token)
    c = customer_from_token(db, x_customer_token, g.tenant_id)
    if not c:
        raise ApiError(401, "CUSTOMER_SESSION_REQUIRED", "Please verify again")
    g.customer_id = c.id
    for o in db.scalars(select(Order).where(Order.guest_session_id == g.id, Order.is_paid.is_(False))).all():
        o.customer_id = o.customer_id or c.id
    db.commit()
    return {"ok": True}


@router.get("/images/{image_id}")
def image(image_id: str, w: int | None = None, db: Session = Depends(get_db)):
    """Dish photos are public (they appear on the guest menu); ids are unguessable UUIDs.
    `?w=320|640` returns a resized copy so phone menus stay light."""
    try:
        iid = uuid.UUID(image_id)
    except ValueError:
        raise ApiError(404, "NOT_FOUND", "Image not found")
    width = w if w in (160, 320, 480, 640, 960) else None
    data = _image_bytes(iid, width)
    if data is None:
        raise ApiError(404, "NOT_FOUND", "Image not found")
    return Response(content=data, media_type="image/jpeg",
                    headers={"Cache-Control": "public, max-age=31536000, immutable", "ETag": f'"{iid}-{width or 0}"'})


@lru_cache(maxsize=256)
def _image_bytes(iid: uuid.UUID, width: int | None) -> bytes | None:
    from app.core.db import SessionLocal
    with SessionLocal() as db:
        img = db.get(MenuImage, iid)
        if not img:
            return None
        if not width or width >= img.width:
            return img.data
        im = Image.open(io.BytesIO(img.data))
        im.thumbnail((width, width * 2))
        out = io.BytesIO()
        im.save(out, "JPEG", quality=80, optimize=True, progressive=True)
        return out.getvalue()
