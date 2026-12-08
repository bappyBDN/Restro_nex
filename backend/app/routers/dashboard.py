"""Owner dashboard and Sales & Revenue dashboard — simple, organised, in taka, Dhaka time."""
from datetime import date, timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import Date, cast, extract, func, literal_column, select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import Actor, ApiError, require, require_any
from app.core.utils import business_day, day_bounds, now_utc
from app.models import (
    Customer, DiningTable, Expense, Ingredient, Invoice, InvoiceLine, LoyaltyEntry, MenuCategory, MenuItem, Order,
    OrderItem, Payment, ServiceTask, TableSession,
)
from app.services.inventory import stock_levels
from .finance import sales_between

router = APIRouter(tags=["dashboard"])

DHAKA = literal_column("'Asia/Dhaka'")


def local(col):
    return func.timezone(DHAKA, col)


def pct_change(cur: int, prev: int) -> float | None:
    if not prev:
        return None
    return round(100 * (cur - prev) / prev, 1)


def _base(actor: Actor, s, e):
    return (Invoice.tenant_id == actor.tenant_id, Invoice.branch_id == actor.branch_id, Invoice.status == "FINALIZED",
            Invoice.finalized_at >= s, Invoice.finalized_at < e)


def daily_series(db: Session, actor: Actor, start: date, end: date) -> list[dict]:
    s, _ = day_bounds(start)
    e, _ = day_bounds(end)
    rows = db.execute(select(cast(local(Invoice.finalized_at), Date).label("d"), func.count(),
                             func.sum(Invoice.subtotal_paisa - Invoice.discount_paisa), func.sum(Invoice.total_paisa),
                             func.sum(Invoice.cogs_paisa))
                      .where(*_base(actor, s, e)).group_by("d")).all()
    by = {r[0]: (int(r[1]), int(r[2] or 0), int(r[3] or 0), int(r[4] or 0)) for r in rows}
    out, d = [], start
    while d < end:
        n, net, tot, cogs = by.get(d, (0, 0, 0, 0))
        out.append({"date": d.isoformat(), "orders": n, "net_paisa": net, "total_paisa": tot, "cogs_paisa": cogs,
                    "gross_profit_paisa": net - cogs, "weekday": d.strftime("%a")})
        d += timedelta(days=1)
    return out


def hourly(db: Session, actor: Actor, s, e) -> list[dict]:
    rows = db.execute(select(extract("hour", local(Invoice.finalized_at)).label("h"), func.count(),
                             func.sum(Invoice.subtotal_paisa - Invoice.discount_paisa))
                      .where(*_base(actor, s, e)).group_by("h")).all()
    by = {int(r[0]): (int(r[1]), int(r[2] or 0)) for r in rows}
    return [{"hour": h, "orders": by.get(h, (0, 0))[0], "net_paisa": by.get(h, (0, 0))[1]} for h in range(24)]


def payment_mix(db: Session, actor: Actor, s, e) -> list[dict]:
    rows = db.execute(select(Payment.method, func.sum(Payment.amount_paisa), func.count())
                      .join(Invoice, Invoice.id == Payment.invoice_id).where(*_base(actor, s, e))
                      .group_by(Payment.method).order_by(func.sum(Payment.amount_paisa).desc())).all()
    return [{"method": m, "amount_paisa": int(a), "count": int(c)} for m, a, c in rows]


def top_items(db: Session, actor: Actor, s, e, limit=8) -> list[dict]:
    rows = db.execute(select(InvoiceLine.menu_item_id, func.max(MenuItem.name_en), func.max(MenuItem.name_bn), func.max(MenuItem.image_url),
                             func.sum(InvoiceLine.qty), func.sum(InvoiceLine.line_total_paisa))
                      .join(Invoice, Invoice.id == InvoiceLine.invoice_id)
                      .join(MenuItem, MenuItem.id == InvoiceLine.menu_item_id)
                      .where(*_base(actor, s, e)).group_by(InvoiceLine.menu_item_id)
                      .order_by(func.sum(InvoiceLine.line_total_paisa).desc()).limit(limit)).all()
    return [{"menu_item_id": r[0], "name": r[1], "name_bn": r[2], "image_url": r[3], "qty": int(r[4]), "revenue_paisa": int(r[5])}
            for r in rows]


def least_items(db: Session, actor: Actor, s, e, limit=5) -> list[dict]:
    """Slowest sellers among dishes currently on the menu, including ones that sold nothing in the period."""
    sold = {r[0]: (int(r[1]), int(r[2])) for r in db.execute(
        select(InvoiceLine.menu_item_id, func.sum(InvoiceLine.qty), func.sum(InvoiceLine.line_total_paisa))
        .join(Invoice, Invoice.id == InvoiceLine.invoice_id).where(*_base(actor, s, e))
        .group_by(InvoiceLine.menu_item_id)).all()}
    live = db.scalars(select(MenuItem).where(MenuItem.tenant_id == actor.tenant_id, MenuItem.is_archived.is_(False))).all()
    rows = sorted(live, key=lambda m: (sold.get(m.id, (0, 0))[0], sold.get(m.id, (0, 0))[1], m.name_en.lower()))[:limit]
    return [{"menu_item_id": m.id, "name": m.name_en, "name_bn": m.name_bn, "image_url": m.image_url, "is_available": m.is_available,
             "qty": sold.get(m.id, (0, 0))[0], "revenue_paisa": sold.get(m.id, (0, 0))[1]} for m in rows]


def by_category(db: Session, actor: Actor, s, e) -> list[dict]:
    rows = db.execute(select(MenuCategory.name_en, func.sum(InvoiceLine.qty), func.sum(InvoiceLine.line_total_paisa))
                      .join(Invoice, Invoice.id == InvoiceLine.invoice_id)
                      .join(MenuItem, MenuItem.id == InvoiceLine.menu_item_id)
                      .join(MenuCategory, MenuCategory.id == MenuItem.category_id)
                      .where(*_base(actor, s, e)).group_by(MenuCategory.name_en)
                      .order_by(func.sum(InvoiceLine.line_total_paisa).desc())).all()
    return [{"category": r[0], "qty": int(r[1]), "revenue_paisa": int(r[2])} for r in rows]


def by_channel(db: Session, actor: Actor, s, e) -> list[dict]:
    rows = db.execute(select(Invoice.channel, func.count(), func.sum(Invoice.subtotal_paisa - Invoice.discount_paisa))
                      .where(*_base(actor, s, e)).group_by(Invoice.channel)).all()
    labels = {"DINE_IN": "Dine-in", "TAKEAWAY": "Takeaway", "DELIVERY": "Delivery app", "QR": "QR", "POS": "Dine-in"}
    return [{"channel": labels.get(c, c), "orders": int(n), "net_paisa": int(v or 0)} for c, n, v in rows]


@router.get("/dashboard/overview")
def overview(actor: Actor = Depends(require("dashboard.view")), db: Session = Depends(get_db)):
    today = business_day()
    s, e = day_bounds(today)
    ys, ye = day_bounds(today - timedelta(days=1))
    now = now_utc()
    ye_same = ys + (now - s)  # yesterday up to the same time of day
    t = sales_between(db, actor, s, e)
    y_same = sales_between(db, actor, ys, min(ye_same, ye))
    w7s, _ = day_bounds(today - timedelta(days=7))
    week = sales_between(db, actor, w7s, s)
    avg7 = week["net_paisa"] // 7

    open_tables = db.scalar(select(func.count()).select_from(TableSession).where(
        TableSession.branch_id == actor.branch_id, TableSession.state.in_(("SEATED", "ACTIVE", "BILLING")))) or 0
    total_tables = db.scalar(select(func.count()).select_from(DiningTable).where(
        DiningTable.branch_id == actor.branch_id, DiningTable.is_active.is_(True))) or 0
    active_orders = db.scalar(select(func.count()).select_from(Order).where(
        Order.branch_id == actor.branch_id, Order.status.notin_(("CLOSED", "CANCELLED", "FULFILLED")), Order.created_at >= s)) or 0
    unpaid = db.scalar(select(func.coalesce(func.sum(Order.subtotal_paisa), 0)).where(
        Order.branch_id == actor.branch_id, Order.is_paid.is_(False), Order.status != "CANCELLED", Order.created_at >= s - timedelta(hours=12))) or 0
    new_customers = db.scalar(select(func.count()).select_from(Customer).where(
        Customer.tenant_id == actor.tenant_id, Customer.created_at >= s)) or 0
    member_sales = db.scalar(select(func.count()).select_from(Invoice).where(*_base(actor, s, e), Invoice.customer_id.is_not(None))) or 0
    points_today = db.scalar(select(func.coalesce(func.sum(LoyaltyEntry.points), 0)).where(
        LoyaltyEntry.tenant_id == actor.tenant_id, LoyaltyEntry.kind == "EARN", LoyaltyEntry.created_at >= s)) or 0

    # needs attention (exceptions first)
    attention = []
    for task in db.scalars(select(ServiceTask).where(ServiceTask.branch_id == actor.branch_id, ServiceTask.state == "ESCALATED")).all():
        tb = db.get(DiningTable, task.table_id) if task.table_id else None
        attention.append({"kind": "escalated", "text": f"{task.type.replace('_', ' ').title()} · {tb.code if tb else ''} not answered",
                          "link": "waiter"})
    late = db.execute(select(OrderItem.item_name, OrderItem.due_at).join(Order, Order.id == OrderItem.order_id)
                      .where(Order.branch_id == actor.branch_id, OrderItem.status.in_(("PLACED", "PREPARING")),
                             OrderItem.due_at < now, OrderItem.placed_at > now - timedelta(hours=6))
                      .order_by(OrderItem.due_at).limit(4)).all()
    for name, due in late:
        attention.append({"kind": "late", "text": f"{name} is {int((now - due).total_seconds() // 60)} min late", "link": "kitchen"})
    levels = stock_levels(db, actor.tenant_id, actor.branch_id)
    for ing in db.scalars(select(Ingredient).where(Ingredient.tenant_id == actor.tenant_id, Ingredient.is_active.is_(True))).all():
        if levels.get(ing.id, 0) < ing.min_stock:
            attention.append({"kind": "low_stock", "text": f"Low stock: {ing.name}", "link": "inventory"})
    pending = db.scalars(select(Expense).where(Expense.tenant_id == actor.tenant_id, Expense.status == "SUBMITTED")).all()
    for x in pending[:3]:
        attention.append({"kind": "approve", "text": f"Approve expense: {x.description}", "link": "finance"})

    # order pipeline today (status derived from items, so it matches the kitchen)
    status_rows = dict(db.execute(select(Order.status, func.count()).where(
        Order.tenant_id == actor.tenant_id, Order.branch_id == actor.branch_id, Order.created_at >= s, Order.created_at < e)
        .group_by(Order.status)).all())
    pipeline = {
        "new": int(status_rows.get("PLACED", 0)),
        "preparing": int(status_rows.get("IN_PROGRESS", 0)) + int(status_rows.get("PARTIALLY_READY", 0)),
        "served": int(status_rows.get("FULFILLED", 0)),
        "completed": int(status_rows.get("CLOSED", 0)),
        "cancelled": int(status_rows.get("CANCELLED", 0)),
    }
    recent = db.scalars(select(Order).where(Order.tenant_id == actor.tenant_id, Order.branch_id == actor.branch_id)
                        .order_by(Order.created_at.desc()).limit(8)).all()
    from .orders import table_labels
    labels = table_labels(db, recent)
    cust_names = {}
    cids = [o.customer_id for o in recent if o.customer_id]
    if cids:
        cust_names = dict(db.execute(select(Customer.id, Customer.full_name).where(Customer.id.in_(cids))).all())
    from app.models import AuditLog
    activity = db.scalars(select(AuditLog).where(AuditLog.tenant_id == actor.tenant_id).order_by(AuditLog.at.desc()).limit(8)).all()
    return {
        "date": today.isoformat(),
        "pipeline": pipeline,
        "recent_orders": [{"id": o.id, "public_no": o.public_no, "channel": o.channel, "status": o.status, "is_paid": o.is_paid,
                           "table": labels.get(o.id), "customer": cust_names.get(o.customer_id) or o.guest_label,
                           "total_paisa": o.subtotal_paisa, "created_at": o.created_at.isoformat()} for o in recent],
        "activity": [{"at": a.at.isoformat(), "actor": a.actor_name, "summary": a.summary, "action": a.action} for a in activity],
        "kpis": {
            "net_sales_paisa": t["net_paisa"], "collected_paisa": t["collected_paisa"], "vat_paisa": t["vat_paisa"],
            "invoices": t["invoices"], "avg_ticket_paisa": t["collected_paisa"] // t["invoices"] if t["invoices"] else 0,
            "vs_yesterday_pct": pct_change(t["net_paisa"], y_same["net_paisa"]), "avg7_net_paisa": avg7,
            "vs_avg7_pct": pct_change(t["net_paisa"], avg7),
            "food_cost_pct": round(100 * t["cogs_paisa"] / t["net_paisa"], 1) if t["net_paisa"] else 0,
            "gross_profit_paisa": t["net_paisa"] - t["cogs_paisa"], "open_tables": open_tables, "total_tables": total_tables,
            "active_orders": active_orders, "unpaid_paisa": int(unpaid), "new_customers": new_customers,
            "member_invoices": member_sales, "points_issued": int(points_today),
            "orders_today": sum(pipeline.values()), "pending_orders": pipeline["new"] + pipeline["preparing"],
            "completed_orders": pipeline["completed"] + pipeline["served"],
        },
        "attention": attention[:10],
        "last14": daily_series(db, actor, today - timedelta(days=13), today + timedelta(days=1)),
        "hourly": hourly(db, actor, s, e),
        "payments": payment_mix(db, actor, s, e),
        "top_items": top_items(db, actor, s, e, 5),
        "bottom_items_7d": least_items(db, actor, w7s, e, 5),  # last 7 days incl. today: today alone is too short to judge
    }


MAX_CUSTOM_DAYS = 366  # hard cap so one report query can never scan years of invoices


def _range_date(value: str | None, label: str) -> date:
    try:
        return date.fromisoformat(value or "")
    except ValueError:
        raise ApiError(422, "VALIDATION_FAILED", f"{label} must be a date in YYYY-MM-DD format") from None


def period_bounds(period: str, start: str | None, end: str | None) -> tuple[date, date]:
    today = business_day()
    if period == "today":
        return today, today + timedelta(days=1)
    if period == "yesterday":
        return today - timedelta(days=1), today
    if period == "7d":
        return today - timedelta(days=6), today + timedelta(days=1)
    if period == "90d":
        return today - timedelta(days=89), today + timedelta(days=1)
    if period == "month":
        return today.replace(day=1), today + timedelta(days=1)
    if period == "last_month":
        first = today.replace(day=1)
        prev = (first - timedelta(days=1)).replace(day=1)
        return prev, first
    if period == "custom":
        if not start or not end:
            raise ApiError(422, "VALIDATION_FAILED", "Custom range needs both a start and an end date")
        a, b = _range_date(start, "Start date"), _range_date(end, "End date")
        a, b = min(a, b), max(a, b)
        if (b - a).days + 1 > MAX_CUSTOM_DAYS:
            raise ApiError(422, "VALIDATION_FAILED", f"Choose a range of {MAX_CUSTOM_DAYS} days or fewer")
        return a, b + timedelta(days=1)
    return today - timedelta(days=29), today + timedelta(days=1)


@router.get("/dashboard/sales")
def sales(period: str = Query("30d"), start: str | None = None, end: str | None = None,
          actor: Actor = Depends(require_any("reports.sales", "dashboard.view")), db: Session = Depends(get_db)):
    a, b = period_bounds(period, start, end)
    length = b - a
    s, _ = day_bounds(a)
    e, _ = day_bounds(b)
    ps, _ = day_bounds(a - length)
    cur = sales_between(db, actor, s, e)
    prev = sales_between(db, actor, ps, s)
    # only compare when the earlier period actually has trading data on at least half its days
    prev_days = db.scalar(select(func.count(func.distinct(cast(local(Invoice.finalized_at), Date)))).where(*_base(actor, ps, s))) or 0
    comparable = prev_days >= max(1, length.days // 2)
    series = daily_series(db, actor, a, b)
    weekday: dict = {}
    for d in series:
        w = weekday.setdefault(d["weekday"], {"weekday": d["weekday"], "days": 0, "net_paisa": 0})
        w["days"] += 1
        w["net_paisa"] += d["net_paisa"]
    order = ["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"]  # Bangladesh week starts Saturday
    wk = [{"weekday": k, "avg_net_paisa": weekday[k]["net_paisa"] // weekday[k]["days"]} for k in order if k in weekday]
    members = db.execute(select(func.count(), func.coalesce(func.sum(Invoice.subtotal_paisa - Invoice.discount_paisa), 0))
                         .where(*_base(actor, s, e), Invoice.customer_id.is_not(None))).one()
    best = max(series, key=lambda d: d["net_paisa"]) if series else None
    return {
        "period": {"start": a.isoformat(), "end": (b - timedelta(days=1)).isoformat(), "days": length.days},
        "kpis": {**cur, "avg_ticket_paisa": cur["collected_paisa"] // cur["invoices"] if cur["invoices"] else 0,
                 "gross_profit_paisa": cur["net_paisa"] - cur["cogs_paisa"],
                 "food_cost_pct": round(100 * cur["cogs_paisa"] / cur["net_paisa"], 1) if cur["net_paisa"] else 0,
                 "avg_daily_net_paisa": cur["net_paisa"] // max(1, length.days),
                 "change": {"net": pct_change(cur["net_paisa"], prev["net_paisa"]) if comparable else None,
                            "invoices": pct_change(cur["invoices"], prev["invoices"]) if comparable else None,
                            "collected": pct_change(cur["collected_paisa"], prev["collected_paisa"]) if comparable else None},
                 "member_invoices": int(members[0]), "member_net_paisa": int(members[1]),
                 "best_day": best},
        "daily": series, "hourly": hourly(db, actor, s, e), "weekday": wk, "payments": payment_mix(db, actor, s, e),
        "categories": by_category(db, actor, s, e), "channels": by_channel(db, actor, s, e),
        "top_items": top_items(db, actor, s, e, 5),
        "bottom_items": least_items(db, actor, s, e, 5),
    }


@router.get("/reports/z")
def z_report(day: str | None = None, actor: Actor = Depends(require_any("reports.sales", "shift.manage")), db: Session = Depends(get_db)):
    d = date.fromisoformat(day) if day else business_day()
    s, e = day_bounds(d)
    t = sales_between(db, actor, s, e)
    first_last = db.execute(select(func.min(Invoice.serial), func.max(Invoice.serial)).where(*_base(actor, s, e))).one()
    voids = db.execute(select(func.count(), func.coalesce(func.sum(OrderItem.unit_price_paisa * OrderItem.qty), 0))
                       .join(Order, Order.id == OrderItem.order_id)
                       .where(Order.branch_id == actor.branch_id, OrderItem.status == "CANCELLED",
                              OrderItem.cancelled_at >= s, OrderItem.cancelled_at < e)).one()
    return {"date": d.isoformat(), "totals": t, "payments": payment_mix(db, actor, s, e), "channels": by_channel(db, actor, s, e),
            "first_invoice": first_last[0], "last_invoice": first_last[1],
            "voids": {"count": int(voids[0]), "value_paisa": int(voids[1])}, "categories": by_category(db, actor, s, e)}
