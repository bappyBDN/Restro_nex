"""Invoice building & settlement (FR-030/031/034). Finalized invoices are immutable and hash-chained."""
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.deps import Actor, ApiError, approve_with_pin, audit, get_owned
from app.core.security import sha256
from app.core.utils import now_utc, taka
from app.models import (
    Branch, Customer, Invoice, InvoiceAdjustment, InvoiceLine, InvoiceOrder, Offer, OfferRedemption, Order, OrderItem,
    Payment, ServiceTask, Shift, TableSession, DiningTable,
)
from . import loyalty, mailer, tasks as task_svc
from .inventory import recipe_costs
from .orders import refresh_status
from .pricing import calc_bill

METHODS = {"CASH", "BKASH", "NAGAD", "BANGLA_QR", "CARD", "AGGREGATOR"}


def _orders_for(db: Session, actor: Actor, table_session_id=None, order_ids=None) -> tuple[list[Order], TableSession | None]:
    ts = None
    if table_session_id:
        ts = get_owned(db, TableSession, table_session_id, actor.tenant_id, "Table session")
        orders = db.scalars(select(Order).where(Order.table_session_id == ts.id, Order.is_paid.is_(False))
                            .order_by(Order.created_at)).all()
    elif order_ids:
        orders = [get_owned(db, Order, oid, actor.tenant_id, "Order") for oid in order_ids]
        if any(o.is_paid for o in orders):
            raise ApiError(409, "ORDER_PAID", "One of these orders is already paid")
    else:
        raise ApiError(400, "VALIDATION_FAILED", "Choose a table or orders to bill")
    return list(orders), ts


def build(db: Session, actor: Actor, *, table_session_id=None, order_ids=None, customer_id=None,
          discount_pct: int = 0, redeem_points: int = 0, offer_id=None) -> dict:
    orders, ts = _orders_for(db, actor, table_session_id, order_ids)
    branch = actor.branch
    items = []
    for o in orders:
        items += [i for i in db.scalars(select(OrderItem).where(OrderItem.order_id == o.id)
                                        .order_by(OrderItem.placed_at)).all() if i.status != "CANCELLED"]
    subtotal = sum(i.unit_price_paisa * i.qty for i in items)

    customer = None
    if customer_id:
        customer = get_owned(db, Customer, customer_id, actor.tenant_id, "Customer")
    else:
        cid = next((o.customer_id for o in orders if o.customer_id), None)
        customer = db.get(Customer, cid) if cid else None
    acct = loyalty.get_account(db, actor.tenant_id, customer.id) if customer else None
    rule = loyalty.active_rule(db, actor.tenant_id)

    adjustments: list[dict] = []
    discount_pct = max(0, min(100, int(discount_pct or 0)))
    manual = subtotal * discount_pct // 100
    if manual:
        adjustments.append({"kind": "MANUAL_DISCOUNT", "description": f"Discount {discount_pct}%", "amount": manual})

    offer = None
    if offer_id:
        offer = get_owned(db, Offer, offer_id, actor.tenant_id, "Offer")
        ok, reason, disc = loyalty.validate_offer(db, offer, customer, acct, subtotal - manual)
        if not ok:
            raise ApiError(422, "OFFER_INELIGIBLE", reason)
        if disc:
            adjustments.append({"kind": "OFFER", "description": offer.title, "amount": disc, "offer_id": str(offer.id),
                                "points_cost": offer.points_cost})

    redeem_points = max(0, int(redeem_points or 0))
    if redeem_points:
        if not acct:
            raise ApiError(422, "BALANCE_INSUFFICIENT", "Attach a rewards card to redeem points")
        remaining = subtotal - sum(a["amount"] for a in adjustments)
        loyalty.ensure_redeem_ok(db, acct, redeem_points + (offer.points_cost if offer else 0), subtotal)
        value = min(redeem_points * rule.point_value_paisa, max(0, remaining))
        adjustments.append({"kind": "LOYALTY_POINTS", "description": f"{redeem_points} points redeemed",
                            "amount": value, "points": redeem_points})

    discount = min(subtotal, sum(a["amount"] for a in adjustments))
    bill = calc_bill(subtotal, discount, branch.service_charge_bp, branch.vat_rate_bp)
    label = None
    if ts:
        t = db.get(DiningTable, ts.table_id)
        label = t.code if t else None
    return {
        "orders": orders, "items": items, "table_session": ts, "customer": customer, "account": acct,
        "adjustments": adjustments, "bill": bill, "offer": offer, "redeem_points": redeem_points,
        "discount_pct": discount_pct, "table_label": label,
        "loyalty": {
            "balance": loyalty.balance(db, acct.id) if acct else 0,
            "max_redeemable": loyalty.max_redeemable(db, acct, subtotal) if acct else 0,
            "points_to_earn": loyalty.points_for(db, acct, max(0, subtotal - discount)) if acct else 0,
            "point_value_paisa": rule.point_value_paisa,
        },
    }


def serialize_preview(db: Session, b: dict) -> dict:
    c = b["customer"]
    return {
        "table_label": b["table_label"],
        "table_session_id": str(b["table_session"].id) if b["table_session"] else None,
        "orders": [{"id": str(o.id), "public_no": o.public_no, "channel": o.channel} for o in b["orders"]],
        "lines": [{"id": str(i.id), "name": i.item_name, "detail": i.variant_name, "qty": i.qty,
                   "unit_price_paisa": i.unit_price_paisa, "line_total_paisa": i.unit_price_paisa * i.qty,
                   "status": i.status} for i in b["items"]],
        "adjustments": [{k: v for k, v in a.items()} for a in b["adjustments"]],
        "bill": b["bill"],
        "customer": loyalty.card_summary(db, c, b["bill"]["subtotal"]) if c else None,
        "loyalty": b["loyalty"],
    }


def current_shift(db: Session, actor: Actor) -> Shift | None:
    return db.scalars(select(Shift).where(Shift.tenant_id == actor.tenant_id, Shift.branch_id == actor.branch_id,
                                          Shift.closed_at.is_(None)).order_by(Shift.opened_at.desc())).first()


def finalize(db: Session, actor: Actor, payload: dict) -> Invoice:
    b = build(db, actor, table_session_id=payload.get("table_session_id"), order_ids=payload.get("order_ids"),
              customer_id=payload.get("customer_id"), discount_pct=payload.get("discount_pct") or 0,
              redeem_points=payload.get("redeem_points") or 0, offer_id=payload.get("offer_id"))
    if not b["items"]:
        raise ApiError(400, "VALIDATION_FAILED", "Nothing to bill")

    # discount authority: ≤10% cashier, above that manager approval (four-eyes)
    approver = None
    if b["discount_pct"]:
        if b["discount_pct"] > 10:
            approver = approve_with_pin(db, actor, payload.get("approver_pin"), "billing.discount_high")
        else:
            approver = approve_with_pin(db, actor, payload.get("approver_pin"), "billing.discount")

    bill = b["bill"]
    pays = payload.get("payments") or []
    if not pays:
        raise ApiError(400, "VALIDATION_FAILED", "Add at least one payment")
    rows, collected = [], 0
    for p in pays:
        method = str(p.get("method", "")).upper()
        amt = int(p.get("amount_paisa") or 0)
        if method not in METHODS or amt <= 0:
            raise ApiError(400, "VALIDATION_FAILED", "Each payment needs a method and a positive amount")
        tendered = int(p.get("tendered_paisa") or amt) if method == "CASH" else None
        if method == "CASH" and tendered < amt:
            raise ApiError(400, "VALIDATION_FAILED", "Cash given is less than the amount")
        if method in ("BKASH", "NAGAD", "BANGLA_QR", "CARD") and not (p.get("reference") or "").strip():
            raise ApiError(400, "VALIDATION_FAILED", f"Enter the {method.replace('_', ' ').title()} transaction ID / approval code")
        rows.append((method, amt, tendered, (tendered - amt) if tendered else 0, (p.get("reference") or "").strip()[:80]))
        collected += amt
    if collected != bill["total"]:
        raise ApiError(422, "PAYMENT_MISMATCH", f"Payments {taka(collected)} must equal the bill {taka(bill['total'])}")

    branch = db.scalars(select(Branch).where(Branch.id == actor.branch_id).with_for_update()).one()
    branch.invoice_seq += 1
    serial = f"{branch.code}-{branch.invoice_seq:06d}"
    prev = branch.last_invoice_hash
    digest = sha256(f"{prev}|{serial}|{bill['total']}|{actor.tenant_id}")[:16]
    branch.last_invoice_hash = digest
    shift = current_shift(db, actor)
    costs = recipe_costs(db, actor.tenant_id)
    customer = b["customer"]

    inv = Invoice(
        tenant_id=actor.tenant_id, branch_id=branch.id, serial=serial,
        table_session_id=b["table_session"].id if b["table_session"] else None,
        customer_id=customer.id if customer else None, shift_id=shift.id if shift else None,
        channel="DINE_IN" if b["table_session"] else b["orders"][0].channel, table_label=b["table_label"],
        subtotal_paisa=bill["subtotal"], discount_paisa=bill["discount"], service_charge_paisa=bill["service_charge"],
        vat_paisa=bill["vat"], rounding_paisa=bill["rounding"], total_paisa=bill["total"],
        cogs_paisa=sum(costs.get(i.menu_item_id, 0) * i.qty for i in b["items"]),
        vat_rate_bp=bill["vat_rate_bp"], service_charge_bp=bill["service_charge_bp"],
        hash=digest, prev_hash=prev, finalized_by=actor.user.id,
    )
    db.add(inv)
    db.flush()
    for o in b["orders"]:
        db.add(InvoiceOrder(invoice_id=inv.id, order_id=o.id))
    for i in b["items"]:
        desc = i.item_name + (f" ({i.variant_name})" if i.variant_name else "")
        db.add(InvoiceLine(invoice_id=inv.id, order_item_id=i.id, menu_item_id=i.menu_item_id, description=desc[:200],
                           qty=i.qty, unit_price_paisa=i.unit_price_paisa, line_total_paisa=i.unit_price_paisa * i.qty))
    for a in b["adjustments"]:
        db.add(InvoiceAdjustment(invoice_id=inv.id, kind=a["kind"], description=a["description"], amount_paisa=a["amount"],
                                 approved_by=approver.id if (approver and a["kind"] == "MANUAL_DISCOUNT") else None))
    for method, amt, tendered, change, ref in rows:
        db.add(Payment(tenant_id=actor.tenant_id, invoice_id=inv.id, shift_id=shift.id if shift else None, method=method,
                       amount_paisa=amt, tendered_paisa=tendered, change_paisa=change, reference=ref or None,
                       received_by=actor.user.id))

    for o in b["orders"]:
        o.is_paid = True
        if customer and not o.customer_id:
            o.customer_id = customer.id
        refresh_status(db, o)
    if b["table_session"]:
        ts = b["table_session"]
        ts.state, ts.version = "SETTLED", ts.version + 1
        for t in db.scalars(select(ServiceTask).where(ServiceTask.table_session_id == ts.id,
                                                      ServiceTask.type == "BILL_REQUEST",
                                                      ServiceTask.state != "COMPLETED")).all():
            task_svc.complete(db, t, actor.user)

    earned = 0
    if customer and b["account"]:
        acct = b["account"]
        if b["redeem_points"]:
            loyalty.post(db, acct, "REDEEM", -b["redeem_points"], f"redeem:{inv.id}", invoice_id=inv.id,
                         note=f"Paid {taka(b['redeem_points'] * b['loyalty']['point_value_paisa'])} with points")
        if b["offer"]:
            adj = next(a for a in b["adjustments"] if a["kind"] == "OFFER")
            if b["offer"].points_cost:
                loyalty.post(db, acct, "REDEEM", -b["offer"].points_cost, f"offer:{inv.id}", invoice_id=inv.id,
                             offer_id=b["offer"].id, note=b["offer"].title)
            db.add(OfferRedemption(tenant_id=actor.tenant_id, offer_id=b["offer"].id, customer_id=customer.id,
                                   invoice_id=inv.id, points_spent=b["offer"].points_cost, discount_paisa=adj["amount"]))
        earned = loyalty.earn_for_invoice(db, inv, customer.id)
        customer.last_visit_at = now_utc()
        if earned:
            db.flush()
            mailer.trigger(db, actor.tenant_id, "POINTS_EARNED", customer, {"points": earned},
                           dedupe_key=f"POINTS_EARNED:{inv.id}")
    audit(db, actor.tenant_id, actor.user, "billing.invoice.finalize",
          f"Invoice {serial} · {taka(bill['total'])} · " + " + ".join(r[0] for r in rows), "invoice", inv.id,
          {"earned_points": earned, "discount": bill["discount"]})
    return inv


def invoice_detail(db: Session, inv: Invoice) -> dict:
    lines = db.scalars(select(InvoiceLine).where(InvoiceLine.invoice_id == inv.id)).all()
    adjs = db.scalars(select(InvoiceAdjustment).where(InvoiceAdjustment.invoice_id == inv.id)).all()
    pays = db.scalars(select(Payment).where(Payment.invoice_id == inv.id)).all()
    cust = db.get(Customer, inv.customer_id) if inv.customer_id else None
    return {
        "id": str(inv.id), "serial": inv.serial, "channel": inv.channel, "table_label": inv.table_label,
        "finalized_at": inv.finalized_at.isoformat(), "status": inv.status,
        "subtotal_paisa": inv.subtotal_paisa, "discount_paisa": inv.discount_paisa,
        "service_charge_paisa": inv.service_charge_paisa, "vat_paisa": inv.vat_paisa,
        "rounding_paisa": inv.rounding_paisa, "total_paisa": inv.total_paisa, "vat_rate_bp": inv.vat_rate_bp,
        "service_charge_bp": inv.service_charge_bp, "hash": inv.hash, "prev_hash": inv.prev_hash,
        "lines": [{"description": l.description, "qty": l.qty, "unit_price_paisa": l.unit_price_paisa,
                   "line_total_paisa": l.line_total_paisa} for l in lines],
        "adjustments": [{"kind": a.kind, "description": a.description, "amount_paisa": a.amount_paisa} for a in adjs],
        "payments": [{"method": p.method, "amount_paisa": p.amount_paisa, "tendered_paisa": p.tendered_paisa,
                      "change_paisa": p.change_paisa, "reference": p.reference} for p in pays],
        "customer": {"name": cust.full_name, "code": cust.public_code} if cust else None,
    }


def verify_chain(db: Session, tenant_id: uuid.UUID, branch_id: uuid.UUID) -> dict:
    from sqlalchemy import func as f
    # the chain follows the gapless serial, not wall-clock time
    invs = db.scalars(select(Invoice).where(Invoice.tenant_id == tenant_id, Invoice.branch_id == branch_id)
                      .order_by(f.length(Invoice.serial), Invoice.serial)).all()
    prev = "0" * 16
    for inv in invs:
        expect = sha256(f"{prev}|{inv.serial}|{inv.total_paisa}|{tenant_id}")[:16]
        if inv.prev_hash != prev or inv.hash != expect:
            return {"ok": False, "checked": len(invs), "broken_at": inv.serial}
        prev = inv.hash
    return {"ok": True, "checked": len(invs), "broken_at": None}
