"""Live seating and table reservations.

Guests (via the table QR) see each table's status — available, occupied or reserved — never bills or names,
and can request a reservation. Staff confirm, seat, cancel or mark no-shows from the Tables page.
A table is "occupied" while it has an open table session, and "reserved" when a confirmed booking starts
within the next two hours (or started up to 30 minutes ago and the party hasn't been seated yet).
"""
import uuid
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends, Header, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import Actor, ApiError, audit, get_owned, require, require_any
from app.core.security import random_code
from app.core.utils import BDT, mask_identity, normalize_identity, now_utc
from app.models import Branch, CustomerIdentity, DiningTable, FloorArea, Reservation, StaffUser, TableSession, Tenant
from app.services import mailer
from .floor import active_session, open_session
from .public import customer_from_token, table_by_token

router = APIRouter(tags=["reservations"])

SLOT_MINUTES = 120             # a booking holds a table for two hours
OPEN_FROM, OPEN_UNTIL = time(11, 0), time(22, 30)   # last bookable start time (Dhaka)
MIN_LEAD, MAX_AHEAD = timedelta(minutes=30), timedelta(days=30)
HOLDING = ("REQUESTED", "CONFIRMED")


# ---------------------------------------------------------------- shared logic
def floor_status(db: Session, branch_id, highlight_table_id=None) -> dict:
    now = now_utc()
    areas = db.scalars(select(FloorArea).where(FloorArea.branch_id == branch_id).order_by(FloorArea.sort, FloorArea.name)).all()
    tables = db.scalars(select(DiningTable).where(DiningTable.branch_id == branch_id, DiningTable.is_active.is_(True))
                        .order_by(DiningTable.sort, DiningTable.code)).all()
    busy = set(db.scalars(select(TableSession.table_id).where(TableSession.branch_id == branch_id, TableSession.state != "CLOSED")).all())
    soon = {r.table_id: r for r in db.scalars(select(Reservation).where(
        Reservation.branch_id == branch_id, Reservation.status == "CONFIRMED", Reservation.table_id.is_not(None),
        Reservation.reserved_for <= now + timedelta(hours=2), Reservation.reserved_for >= now - timedelta(minutes=30))).all()}
    rows, counts, seats_free = [], {"total": 0, "available": 0, "occupied": 0, "reserved": 0}, 0
    for t in tables:
        status = "occupied" if t.id in busy else "reserved" if t.id in soon else "available"
        counts["total"] += 1
        counts[status] += 1
        if status == "available":
            seats_free += t.capacity
        r = soon.get(t.id)
        rows.append({"id": t.id, "code": t.code, "capacity": t.capacity, "area_id": t.area_id, "status": status,
                     "you": t.id == highlight_table_id,
                     "reserved_at": r.reserved_for.isoformat() if r and status == "reserved" else None})
    groups = [{"id": a.id, "name": a.name, "tables": [r for r in rows if r["area_id"] == a.id]} for a in areas]
    loose = [r for r in rows if r["area_id"] is None]
    if loose:
        groups.append({"id": None, "name": "Other tables", "tables": loose})
    return {"counts": counts, "seats_available": seats_free, "areas": [g for g in groups if g["tables"]],
            "updated_at": now.isoformat()}


def parse_slot(day: str, at: str) -> datetime:
    try:
        d = date.fromisoformat(day)
        hh, mm = (int(x) for x in at.split(":")[:2])
        local = datetime.combine(d, time(hh, mm), tzinfo=BDT)
    except (ValueError, TypeError):
        raise ApiError(400, "VALIDATION_FAILED", "Choose a valid date and time")
    if not (OPEN_FROM <= local.time() <= OPEN_UNTIL):
        raise ApiError(400, "OUTSIDE_HOURS", "Reservations are available from 11:00 AM to 10:30 PM")
    when = local
    now = now_utc()
    if when < now + MIN_LEAD:
        raise ApiError(400, "TOO_SOON", "Please choose a time at least 30 minutes from now")
    if when > now + MAX_AHEAD:
        raise ApiError(400, "TOO_FAR", "Reservations can be made up to 30 days ahead")
    return when


def free_tables(db: Session, branch_id, when: datetime, guests: int, exclude_reservation=None) -> list[DiningTable]:
    """Tables big enough for the party with no other booking overlapping the two-hour slot."""
    start, end = when - timedelta(minutes=SLOT_MINUTES), when + timedelta(minutes=SLOT_MINUTES)
    q = select(Reservation.table_id).where(Reservation.branch_id == branch_id, Reservation.status.in_(HOLDING),
                                           Reservation.table_id.is_not(None), Reservation.reserved_for > start,
                                           Reservation.reserved_for < end)
    if exclude_reservation:
        q = q.where(Reservation.id != exclude_reservation)
    taken = set(db.scalars(q).all())
    if when - now_utc() < timedelta(minutes=SLOT_MINUTES):
        # a booking starting soon can't take a table that currently has guests at it
        taken |= set(db.scalars(select(TableSession.table_id).where(TableSession.branch_id == branch_id, TableSession.state != "CLOSED")).all())
    tables = db.scalars(select(DiningTable).where(DiningTable.branch_id == branch_id, DiningTable.is_active.is_(True),
                                                  DiningTable.capacity >= guests)).all()
    # smallest suitable table first, so a couple isn't given the 8-seater
    return sorted([t for t in tables if t.id not in taken], key=lambda t: (t.capacity, t.sort, t.code))


def reservation_view(db: Session, r: Reservation, *, staff: bool = False) -> dict:
    t = db.get(DiningTable, r.table_id) if r.table_id else None
    area = db.get(FloorArea, t.area_id) if t and t.area_id else None
    d = {"id": r.id, "code": r.code, "status": r.status, "guests": r.guests, "reserved_for": r.reserved_for.isoformat(),
         "table": {"id": t.id, "code": t.code, "capacity": t.capacity, "area": area.name if area else None} if t else None,
         "guest_name": r.guest_name, "note": r.note, "source": r.source, "created_at": r.created_at.isoformat()}
    d["phone"] = r.phone if staff else mask_identity("WHATSAPP", r.phone)
    return d


def new_code(db: Session) -> str:
    code = random_code(6)
    while db.scalar(select(Reservation.id).where(Reservation.code == code)):
        code = random_code(6)
    return code


def notify(db: Session, r: Reservation, kind: str) -> None:
    """Queue a WhatsApp message to the guest (delivered once a WhatsApp provider is connected; shown in the Mailbox)."""
    tenant = db.get(Tenant, r.tenant_id)
    t = db.get(DiningTable, r.table_id) if r.table_id else None
    when = r.reserved_for.astimezone(BDT).strftime("%a %d %b, %I:%M %p").replace(" 0", " ")
    if kind == "CONFIRMED":
        subject = f"Your table at {tenant.name} is confirmed"
        body = (f"<p>Hi {r.guest_name},</p><p>Your reservation <b>{r.code}</b> is confirmed for <b>{when}</b>, "
                f"{r.guests} guest{'s' if r.guests > 1 else ''}{f', table {t.code}' if t else ''}.</p><p>See you soon!</p>")
    else:
        subject = f"Your reservation at {tenant.name}"
        body = f"<p>Hi {r.guest_name},</p><p>Sorry — we couldn't hold reservation <b>{r.code}</b> for {when}. Please call us or choose another time.</p>"
    mailer.queue(db, tenant_id=r.tenant_id, to=r.phone, channel="WHATSAPP", kind="RESERVATION", subject=subject,
                 body_html=mailer.wrap_html(tenant.name, body), customer_id=r.customer_id,
                 dedupe_key=f"reservation:{r.id}:{kind}")


# ---------------------------------------------------------------- guest endpoints (QR)
@router.get("/public/qr/{qr_token}/seating")
def guest_seating(qr_token: str, db: Session = Depends(get_db)):
    t, b, _ = table_by_token(db, qr_token)
    data = floor_status(db, b.id, highlight_table_id=t.id)
    data["your_table"] = {"id": t.id, "code": t.code, "capacity": t.capacity, "checked_in": bool(active_session(db, t.id))}
    return data


@router.get("/public/qr/{qr_token}/availability")
def guest_availability(qr_token: str, day: str, at: str, guests: int = Query(2, ge=1, le=20), db: Session = Depends(get_db)):
    _, b, _ = table_by_token(db, qr_token)
    when = parse_slot(day, at)
    areas = {a.id: a.name for a in db.scalars(select(FloorArea).where(FloorArea.branch_id == b.id)).all()}
    tables = free_tables(db, b.id, when, guests)
    return {"reserved_for": when.isoformat(), "guests": guests,
            "tables": [{"id": t.id, "code": t.code, "capacity": t.capacity, "area": areas.get(t.area_id)} for t in tables]}


@router.get("/public/qr/{qr_token}/reservation-contact")
def guest_contact(qr_token: str, x_customer_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    """A signed-in rewards member gets their own name and WhatsApp number pre-filled (their data, their token)."""
    _, _, tenant = table_by_token(db, qr_token)
    c = customer_from_token(db, x_customer_token, tenant.id)
    if not c:
        return {"name": None, "phone": None}
    ident = db.scalars(select(CustomerIdentity).where(CustomerIdentity.customer_id == c.id, CustomerIdentity.kind == "WHATSAPP",
                                                      CustomerIdentity.verified_at.is_not(None))).first()
    phone = ident.value_normalized if ident else None
    return {"name": c.full_name, "phone": ("0" + phone[4:]) if phone else None}


class ReservationIn(BaseModel):
    day: str
    at: str
    guests: int = Field(ge=1, le=20)
    table_id: str | None = None
    name: str = Field(min_length=2, max_length=80)
    phone: str = Field(min_length=1, max_length=20)
    note: str | None = Field(default=None, max_length=200)


@router.post("/public/qr/{qr_token}/reservations")
def guest_reserve(qr_token: str, body: ReservationIn, x_customer_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    _, b, tenant = table_by_token(db, qr_token)
    phone = normalize_identity("WHATSAPP", body.phone)
    if not phone:
        raise ApiError(400, "VALIDATION_FAILED", "Enter a valid Bangladeshi mobile number (01XXXXXXXXX)")
    when = parse_slot(body.day, body.at)
    active = db.scalar(select(func.count()).select_from(Reservation).where(
        Reservation.tenant_id == tenant.id, Reservation.phone == phone, Reservation.status.in_(HOLDING),
        Reservation.reserved_for > now_utc())) or 0
    if active >= 3:
        raise ApiError(429, "RATE_LIMITED", "This number already has 3 upcoming reservations — please call the restaurant")
    free = free_tables(db, b.id, when, body.guests)
    table = None
    if body.table_id:
        table = next((t for t in free if str(t.id) == body.table_id), None)
        if table is None:
            raise ApiError(409, "TABLE_TAKEN", "That table was just booked for this time — please pick another")
    elif free:
        table = free[0]
    else:
        raise ApiError(409, "FULLY_BOOKED", "No table for this party size is free at that time — try another time")
    customer = customer_from_token(db, x_customer_token, tenant.id)
    r = Reservation(tenant_id=tenant.id, branch_id=b.id, table_id=table.id, customer_id=customer.id if customer else None,
                    code=new_code(db), guest_name=body.name.strip(), phone=phone, guests=body.guests, reserved_for=when,
                    duration_minutes=SLOT_MINUTES, status="REQUESTED", source="QR", note=(body.note or "").strip() or None)
    db.add(r)
    db.commit()
    return reservation_view(db, r)


@router.get("/public/qr/{qr_token}/reservations/{code}")
def guest_reservation_status(qr_token: str, code: str, db: Session = Depends(get_db)):
    _, b, _ = table_by_token(db, qr_token)
    r = db.scalars(select(Reservation).where(Reservation.branch_id == b.id, Reservation.code == code.upper())).first()
    if not r:
        raise ApiError(404, "NOT_FOUND", "Reservation not found")
    return reservation_view(db, r)


# ---------------------------------------------------------------- staff endpoints
@router.get("/floor/reservations")
def staff_reservations(scope: str = Query("upcoming"), actor: Actor = Depends(require_any("floor.view", "floor.manage")),
                       db: Session = Depends(get_db)):
    q = select(Reservation).where(Reservation.tenant_id == actor.tenant_id, Reservation.branch_id == actor.branch_id)
    now = now_utc()
    if scope == "upcoming":
        q = q.where(Reservation.status.in_(HOLDING), Reservation.reserved_for >= now - timedelta(hours=1))
    elif scope == "today":
        start = datetime.combine(now.astimezone(BDT).date(), time.min, tzinfo=BDT)
        q = q.where(Reservation.reserved_for >= start, Reservation.reserved_for < start + timedelta(days=1))
    rows = db.scalars(q.order_by(Reservation.reserved_for).limit(200)).all()
    names = {u.id: u.full_name for u in db.scalars(select(StaffUser).where(StaffUser.tenant_id == actor.tenant_id)).all()}
    out = []
    for r in rows:
        v = reservation_view(db, r, staff=True)
        v["handled_by"] = names.get(r.handled_by)
        out.append(v)
    pending = sum(1 for r in rows if r.status == "REQUESTED")
    return {"reservations": out, "pending": pending}


class StaffReservationIn(BaseModel):
    day: str
    at: str
    guests: int = Field(ge=1, le=40)
    table_id: str | None = None
    name: str = Field(min_length=2, max_length=80)
    phone: str = Field(min_length=1, max_length=20)
    note: str | None = Field(default=None, max_length=200)


@router.post("/floor/reservations")
def staff_create(body: StaffReservationIn, actor: Actor = Depends(require("floor.manage")), db: Session = Depends(get_db)):
    phone = normalize_identity("WHATSAPP", body.phone)
    if not phone:
        raise ApiError(400, "VALIDATION_FAILED", "Enter a valid Bangladeshi mobile number")
    when = parse_slot(body.day, body.at)
    free = free_tables(db, actor.branch_id, when, body.guests)
    table = next((t for t in free if str(t.id) == body.table_id), None) if body.table_id else (free[0] if free else None)
    if body.table_id and table is None:
        raise ApiError(409, "TABLE_TAKEN", "That table is already booked for this time")
    r = Reservation(tenant_id=actor.tenant_id, branch_id=actor.branch_id, table_id=table.id if table else None,
                    code=new_code(db), guest_name=body.name.strip(), phone=phone, guests=body.guests, reserved_for=when,
                    status="CONFIRMED", source="STAFF", note=body.note, handled_by=actor.user.id)
    db.add(r)
    db.flush()
    notify(db, r, "CONFIRMED")
    audit(db, actor.tenant_id, actor.user, "reservation.create", f"Reservation {r.code} for {r.guest_name}, {r.guests} guests", "reservation", r.id)
    db.commit()
    return reservation_view(db, r, staff=True)


class StatusIn(BaseModel):
    status: str
    table_id: str | None = None


ALLOWED = {"REQUESTED": {"CONFIRMED", "CANCELLED"}, "CONFIRMED": {"SEATED", "NO_SHOW", "CANCELLED"}}


@router.post("/floor/reservations/{reservation_id}/status")
def staff_status(reservation_id: str, body: StatusIn, actor: Actor = Depends(require("floor.manage")), db: Session = Depends(get_db)):
    r = get_owned(db, Reservation, reservation_id, actor.tenant_id, "Reservation")
    to = body.status.upper()
    if to not in ALLOWED.get(r.status, set()):
        raise ApiError(409, "INVALID_TRANSITION", f"A {r.status.lower()} reservation can't be marked {to.lower()}")
    if body.table_id:
        if str(body.table_id) not in {str(t.id) for t in free_tables(db, r.branch_id, r.reserved_for, 1, exclude_reservation=r.id)}:
            raise ApiError(409, "TABLE_TAKEN", "That table has another booking at this time")
        r.table_id = uuid.UUID(str(body.table_id))
    if to == "SEATED":
        if not r.table_id:
            raise ApiError(400, "VALIDATION_FAILED", "Choose a table to seat this party")
        table = db.get(DiningTable, r.table_id)
        ts = active_session(db, table.id)
        if ts:
            raise ApiError(409, "TABLE_OCCUPIED", f"Table {table.code} is still occupied — free it or move the party")
        ts = open_session(db, db.get(Branch, r.branch_id), r.tenant_id, table, r.guests, actor.user.id)
        r.table_session_id = ts.id
    r.status, r.handled_by = to, actor.user.id
    if to in ("CONFIRMED", "CANCELLED"):
        notify(db, r, to)
    audit(db, actor.tenant_id, actor.user, f"reservation.{to.lower()}", f"Reservation {r.code} ({r.guest_name}) → {to.lower()}", "reservation", r.id)
    db.commit()
    return reservation_view(db, r, staff=True)


@router.get("/floor/seating")
def staff_seating(actor: Actor = Depends(require_any("floor.view", "floor.manage")), db: Session = Depends(get_db)):
    return floor_status(db, actor.branch_id)

