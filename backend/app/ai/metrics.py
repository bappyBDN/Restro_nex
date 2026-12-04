"""Deterministic, read-only business metrics for the AI Copilot.

All money is integer paisa computed by PostgreSQL aggregates; percentages use Decimal. The LLM never computes a
figure. Every query filters tenant_id and the authorized branch list explicitly, on top of row-level security.

Definitions mirror the existing Finance P&L (app/routers/finance.py):
  gross sales   = Σ invoice subtotal (before discount), FINALIZED invoices, by finalized_at
  net sales     = gross sales − discounts
  revenue       = net sales + service charge        (VAT is collected for government, not revenue)
  billed total  = Σ invoice total (incl. VAT, service charge, rounding)
  collected     = Σ CONFIRMED payments, by payment time
  COGS          = Σ invoice cogs_paisa (recipe cost at time of sale)
  gross profit  = revenue − COGS
  expenses      = Σ APPROVED expenses, by expense_date (SUBMITTED ones are reported separately, not counted)
  net profit    = gross profit − approved expenses
"""
from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy.engine import Connection
from sqlalchemy.orm import Session

from .context import AISecurityContext
from .db import one, rows
from .periods import Period

DEFINITIONS = {
    "gross_sales": "Sum of finalized bill subtotals before discount.",
    "net_sales": "Gross sales minus discounts, from finalized bills.",
    "revenue": "Net sales plus service charge (same as the Finance P&L). Excludes VAT.",
    "billed_total": "Sum of finalized bill totals including VAT, service charge and rounding.",
    "collected": "Sum of confirmed payments received in the period (cash, bKash, Nagad, card, Bangla QR, aggregator).",
    "cogs": "Recipe cost of the dishes sold, recorded on each bill at the time of sale.",
    "gross_profit": "Revenue minus cost of goods sold.",
    "expenses": "Approved expenses dated within the period. Submitted (unapproved) expenses are excluded.",
    "net_profit": "Gross profit minus approved expenses dated within the period.",
    "orders": "Orders placed on the business day(s) in the period, any channel.",
    "average_order_value": "Net sales divided by the number of finalized bills.",
    "stock": "Sum of all stock ledger movements (receipts, sales, waste, counts) for the ingredient.",
}

ZERO = Decimal(0)


def pct(part, whole) -> str | None:
    if not whole:
        return None
    return str((Decimal(part) * 100 / Decimal(whole)).quantize(Decimal("0.1"), ROUND_HALF_UP))


def qty(v) -> str:
    d = Decimal(v or 0).quantize(Decimal("0.001"))
    s = format(d.normalize(), "f")
    return "0" if s in ("-0", "") else s


def _scope(ctx: AISecurityContext) -> dict:
    return {"t": ctx.tenant_id, "b": list(ctx.branch_ids)}


def _pb(ctx: AISecurityContext, p: Period) -> dict:
    return {**_scope(ctx), "s": p.start_utc, "e": p.end_utc, "d1": p.start_date, "d2": p.end_date}


# ---------------------------------------------------------------- sales & profit

def sales(conn: Connection, ctx, p: Period) -> dict:
    r = one(conn, """
        SELECT count(*) AS invoices, coalesce(sum(subtotal_paisa),0) AS gross, coalesce(sum(discount_paisa),0) AS disc,
               coalesce(sum(service_charge_paisa),0) AS sc, coalesce(sum(vat_paisa),0) AS vat,
               coalesce(sum(total_paisa),0) AS total, coalesce(sum(cogs_paisa),0) AS cogs,
               count(*) FILTER (WHERE cogs_paisa = 0 AND subtotal_paisa > 0) AS uncosted, max(finalized_at) AS last_at
        FROM invoices WHERE tenant_id = :t AND branch_id = ANY(:b) AND status = 'FINALIZED'
          AND finalized_at >= :s AND finalized_at < :e""", **_pb(ctx, p))
    paid = one(conn, """
        SELECT coalesce(sum(p.amount_paisa),0) AS collected, count(*) AS payments FROM payments p
        JOIN invoices i ON i.id = p.invoice_id AND i.tenant_id = :t
        WHERE p.tenant_id = :t AND i.branch_id = ANY(:b) AND p.status = 'CONFIRMED' AND p.created_at >= :s AND p.created_at < :e""", **_pb(ctx, p))
    unbilled = one(conn, """
        SELECT count(DISTINCT o.id) AS orders, coalesce(sum(oi.unit_price_paisa * oi.qty),0) AS value
        FROM orders o JOIN order_items oi ON oi.order_id = o.id AND oi.tenant_id = :t
        WHERE o.tenant_id = :t AND o.branch_id = ANY(:b) AND o.order_day BETWEEN :d1 AND :d2
          AND o.status <> 'CLOSED' AND o.status <> 'CANCELLED' AND oi.status <> 'CANCELLED'""", **_pb(ctx, p))
    n, gross, disc, sc, cogs = int(r["invoices"]), int(r["gross"]), int(r["disc"]), int(r["sc"]), int(r["cogs"])
    net = gross - disc
    revenue = net + sc
    return {
        "invoices": n, "gross_sales_paisa": gross, "discount_paisa": disc, "net_sales_paisa": net,
        "service_charge_paisa": sc, "vat_paisa": int(r["vat"]), "revenue_paisa": revenue, "billed_total_paisa": int(r["total"]),
        "collected_paisa": int(paid["collected"]), "payments": int(paid["payments"]), "cogs_paisa": cogs,
        "gross_profit_paisa": revenue - cogs, "uncosted_invoices": int(r["uncosted"]),
        "unbilled_orders": int(unbilled["orders"]), "unbilled_paisa": int(unbilled["value"]),
        "average_order_value_paisa": int((Decimal(net) / n).quantize(Decimal(1), ROUND_HALF_UP)) if n else None,
        "discount_pct": pct(disc, gross), "food_cost_pct": pct(cogs, revenue),
        "last_bill_at": r["last_at"].isoformat() if r["last_at"] else None,
    }


def expenses(conn: Connection, ctx, p: Period) -> dict:
    r = one(conn, """
        SELECT coalesce(sum(amount_paisa) FILTER (WHERE status = 'APPROVED'),0) AS approved,
               count(*) FILTER (WHERE status = 'APPROVED') AS n_approved,
               coalesce(sum(amount_paisa) FILTER (WHERE status = 'SUBMITTED'),0) AS pending,
               count(*) FILTER (WHERE status = 'SUBMITTED') AS n_pending
        FROM expenses WHERE tenant_id = :t AND branch_id = ANY(:b) AND expense_date BETWEEN :d1 AND :d2""", **_pb(ctx, p))
    return {"expenses_paisa": int(r["approved"]), "expense_entries": int(r["n_approved"]),
            "pending_expenses_paisa": int(r["pending"]), "pending_expense_entries": int(r["n_pending"])}


def expense_breakdown(conn, ctx, p: Period) -> list[dict]:
    return [{"category": x["name"], "amount_paisa": int(x["amt"]), "entries": int(x["n"])} for x in rows(conn, """
        SELECT c.name, sum(e.amount_paisa) AS amt, count(*) AS n FROM expenses e
        JOIN expense_categories c ON c.id = e.category_id AND c.tenant_id = :t
        WHERE e.tenant_id = :t AND e.branch_id = ANY(:b) AND e.status = 'APPROVED' AND e.expense_date BETWEEN :d1 AND :d2
        GROUP BY c.name ORDER BY amt DESC LIMIT 15""", **_pb(ctx, p))]


def profit(conn, ctx, p: Period) -> dict:
    s, x = sales(conn, ctx, p), expenses(conn, ctx, p)
    notes, complete = [], True
    if s["uncosted_invoices"]:
        complete = False
        notes.append(f"{s['uncosted_invoices']} bills have no recipe cost recorded, so COGS is understated.")
    if x["pending_expense_entries"]:
        complete = False
        notes.append(f"{x['pending_expense_entries']} expenses are still awaiting approval and are not counted.")
    if x["expense_entries"] == 0 and s["invoices"]:
        complete = False
        notes.append("No approved expenses are recorded for this period, so net profit may be overstated.")
    return {**s, **x, "net_profit_paisa": s["gross_profit_paisa"] - x["expenses_paisa"], "complete": complete, "notes": notes}


def payments_by_method(conn, ctx, p: Period) -> list[dict]:
    return [{"method": x["method"], "amount_paisa": int(x["amt"]), "payments": int(x["n"])} for x in rows(conn, """
        SELECT p.method, sum(p.amount_paisa) AS amt, count(*) AS n FROM payments p
        JOIN invoices i ON i.id = p.invoice_id AND i.tenant_id = :t
        WHERE p.tenant_id = :t AND i.branch_id = ANY(:b) AND p.status = 'CONFIRMED' AND p.created_at >= :s AND p.created_at < :e
        GROUP BY p.method ORDER BY amt DESC""", **_pb(ctx, p))]


def cash_flow(conn, ctx, p: Period) -> dict:
    inflow = sum(m["amount_paisa"] for m in payments_by_method(conn, ctx, p))
    x = expenses(conn, ctx, p)
    pur = one(conn, """SELECT coalesce(sum(total_paisa),0) AS paid FROM purchases
        WHERE tenant_id = :t AND branch_id = ANY(:b) AND is_paid AND purchased_at >= :s AND purchased_at < :e""", **_pb(ctx, p))
    outflow = x["expenses_paisa"] + int(pur["paid"])
    return {"inflow_paisa": inflow, "expense_outflow_paisa": x["expenses_paisa"], "purchase_outflow_paisa": int(pur["paid"]),
            "outflow_paisa": outflow, "net_cash_flow_paisa": inflow - outflow}


def outstanding(conn, ctx) -> dict:
    r = one(conn, """
        WITH bal AS (
          SELECT i.id, i.total_paisa - coalesce((SELECT sum(p.amount_paisa) FROM payments p
                 WHERE p.invoice_id = i.id AND p.tenant_id = :t AND p.status = 'CONFIRMED'),0) AS due
          FROM invoices i WHERE i.tenant_id = :t AND i.branch_id = ANY(:b) AND i.status = 'FINALIZED')
        SELECT count(*) FILTER (WHERE due > 0) AS n, coalesce(sum(due) FILTER (WHERE due > 0),0) AS due FROM bal""", **_scope(ctx))
    tabs = one(conn, """
        SELECT count(DISTINCT o.id) AS n, coalesce(sum(oi.unit_price_paisa * oi.qty),0) AS v FROM orders o
        JOIN order_items oi ON oi.order_id = o.id AND oi.tenant_id = :t
        WHERE o.tenant_id = :t AND o.branch_id = ANY(:b) AND NOT o.is_paid AND o.status NOT IN ('CLOSED','CANCELLED')
          AND oi.status <> 'CANCELLED'""", **_scope(ctx))
    return {"unpaid_invoices": int(r["n"]), "unpaid_invoice_paisa": int(r["due"]),
            "open_orders": int(tabs["n"]), "open_order_paisa": int(tabs["v"])}


# ---------------------------------------------------------------- orders & items

def orders(conn, ctx, p: Period) -> dict:
    st = rows(conn, """SELECT status, count(*) AS n FROM orders
        WHERE tenant_id = :t AND branch_id = ANY(:b) AND order_day BETWEEN :d1 AND :d2 GROUP BY status""", **_pb(ctx, p))
    ch = rows(conn, """SELECT channel, count(*) AS n FROM orders
        WHERE tenant_id = :t AND branch_id = ANY(:b) AND order_day BETWEEN :d1 AND :d2 GROUP BY channel ORDER BY n DESC""", **_pb(ctx, p))
    it = one(conn, """SELECT count(*) FILTER (WHERE oi.status = 'CANCELLED') AS cancelled,
               coalesce(sum(oi.qty) FILTER (WHERE oi.status <> 'CANCELLED'),0) AS items
        FROM order_items oi JOIN orders o ON o.id = oi.order_id AND o.tenant_id = :t
        WHERE oi.tenant_id = :t AND o.branch_id = ANY(:b) AND o.order_day BETWEEN :d1 AND :d2""", **_pb(ctx, p))
    by = {x["status"]: int(x["n"]) for x in st}
    total = sum(by.values())
    return {"orders": total, "completed_orders": by.get("CLOSED", 0), "cancelled_orders": by.get("CANCELLED", 0),
            "open_orders": total - by.get("CLOSED", 0) - by.get("CANCELLED", 0),
            "by_status": [{"status": k, "orders": v} for k, v in sorted(by.items(), key=lambda kv: -kv[1])],
            "by_channel": [{"channel": x["channel"], "orders": int(x["n"])} for x in ch],
            "items_sold": int(it["items"]), "cancelled_items": int(it["cancelled"])}


def items(conn, ctx, p: Period, *, limit: int = 5, lowest: bool = False) -> list[dict]:
    if lowest:  # include dishes on the menu that sold nothing at all
        sql = """
          WITH sold AS (SELECT oi.menu_item_id, sum(oi.qty) AS q, sum(oi.qty * oi.unit_price_paisa) AS v
             FROM order_items oi JOIN orders o ON o.id = oi.order_id AND o.tenant_id = :t
             WHERE oi.tenant_id = :t AND o.branch_id = ANY(:b) AND o.order_day BETWEEN :d1 AND :d2 AND oi.status <> 'CANCELLED'
             GROUP BY oi.menu_item_id)
          SELECT m.name_en AS name, m.name_bn, coalesce(s.q,0) AS q, coalesce(s.v,0) AS v FROM menu_items m
          LEFT JOIN sold s ON s.menu_item_id = m.id
          WHERE m.tenant_id = :t AND NOT m.is_archived AND m.is_available ORDER BY q ASC, m.name_en LIMIT :n"""
    else:
        sql = """
          SELECT max(oi.item_name) AS name, max(oi.item_name_bn) AS name_bn, sum(oi.qty) AS q, sum(oi.qty * oi.unit_price_paisa) AS v
          FROM order_items oi JOIN orders o ON o.id = oi.order_id AND o.tenant_id = :t
          WHERE oi.tenant_id = :t AND o.branch_id = ANY(:b) AND o.order_day BETWEEN :d1 AND :d2 AND oi.status <> 'CANCELLED'
          GROUP BY oi.menu_item_id ORDER BY q DESC, v DESC LIMIT :n"""
    return [{"item": x["name"], "item_bn": x["name_bn"], "qty_sold": int(x["q"]), "sales_value_paisa": int(x["v"])}
            for x in rows(conn, sql, **_pb(ctx, p), n=limit)]


# ---------------------------------------------------------------- controlled query builder

_SOURCES = {
    "net_sales": ("invoices x", "x.status = 'FINALIZED' AND x.finalized_at >= :s AND x.finalized_at < :e",
                  "coalesce(sum(x.subtotal_paisa - x.discount_paisa),0)", "x.finalized_at", "paisa"),
    "invoices": ("invoices x", "x.status = 'FINALIZED' AND x.finalized_at >= :s AND x.finalized_at < :e", "count(*)", "x.finalized_at", "count"),
    "orders": ("orders x", "x.order_day BETWEEN :d1 AND :d2", "count(*)", "x.created_at", "count"),
    "items_sold": ("order_items oi JOIN orders x ON x.id = oi.order_id AND x.tenant_id = :t",
                   "oi.tenant_id = :t AND oi.status <> 'CANCELLED' AND x.order_day BETWEEN :d1 AND :d2",
                   "coalesce(sum(oi.qty),0)", "x.created_at", "count"),
    "item_sales_value": ("order_items oi JOIN orders x ON x.id = oi.order_id AND x.tenant_id = :t",
                         "oi.tenant_id = :t AND oi.status <> 'CANCELLED' AND x.order_day BETWEEN :d1 AND :d2",
                         "coalesce(sum(oi.qty * oi.unit_price_paisa),0)", "x.created_at", "paisa"),
    "expenses": ("expenses x", "x.status = 'APPROVED' AND x.expense_date BETWEEN :d1 AND :d2", "coalesce(sum(x.amount_paisa),0)", None, "paisa"),
    "collected": ("payments p JOIN invoices x ON x.id = p.invoice_id AND x.tenant_id = :t",
                  "p.tenant_id = :t AND p.status = 'CONFIRMED' AND p.created_at >= :s AND p.created_at < :e",
                  "coalesce(sum(p.amount_paisa),0)", "p.created_at", "paisa"),
}
_DIMS = {  # dimension → (select expression, extra join, allowed metrics)
    "day": (None, "", {"net_sales", "invoices", "orders", "items_sold", "item_sales_value", "expenses", "collected"}),
    "hour": (None, "", {"net_sales", "invoices", "orders", "collected"}),
    "weekday": (None, "", {"net_sales", "invoices", "orders", "collected"}),
    "channel": ("x.channel", "", {"net_sales", "invoices", "orders", "items_sold", "item_sales_value"}),
    "order_status": ("x.status", "", {"orders"}),
    "category": ("coalesce(c.name_en, 'Uncategorised')",
                 " LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id AND mi.tenant_id = :t"
                 " LEFT JOIN menu_categories c ON c.id = mi.category_id AND c.tenant_id = :t", {"items_sold", "item_sales_value"}),
    "payment_method": ("p.method", "", {"collected"}),
    "expense_category": ("coalesce(ec.name, 'Other')", " LEFT JOIN expense_categories ec ON ec.id = x.category_id AND ec.tenant_id = :t", {"expenses"}),
    "branch": ("br.name", " JOIN branches br ON br.id = x.branch_id AND br.tenant_id = :t", {"net_sales", "invoices", "orders", "items_sold",
                                                                                              "item_sales_value", "expenses", "collected"}),
}
METRICS = tuple(_SOURCES)
DIMENSIONS = ("none",) + tuple(_DIMS)
FINANCIAL_METRICS = {"net_sales", "item_sales_value", "expenses", "collected"}


class QueryNotSupported(ValueError):
    pass


def query_metric(conn, ctx, p: Period, metric: str, group_by: str = "none", limit: int = 24) -> dict:
    """Whitelisted metric × dimension aggregation. Only fixed SQL fragments are ever concatenated; user values are bound."""
    if metric not in _SOURCES:
        raise QueryNotSupported(f"Unknown metric '{metric}'")
    src, where, agg, ts, unit = _SOURCES[metric]
    params = _pb(ctx, p)
    base = f"FROM {src}{{join}} WHERE x.tenant_id = :t AND x.branch_id = ANY(:b) AND {where}"
    if group_by == "none":
        v = one(conn, f"SELECT {agg} AS v " + base.format(join=""), **params)["v"]
        return {"metric": metric, "unit": unit, "group_by": "none", "value": int(v or 0), "rows": []}
    if group_by not in _DIMS:
        raise QueryNotSupported(f"Unknown dimension '{group_by}'")
    expr, join, allowed = _DIMS[group_by]
    if metric not in allowed:
        raise QueryNotSupported(f"'{metric}' cannot be grouped by '{group_by}'")
    if group_by == "day":
        expr = "x.expense_date" if metric == "expenses" else (f"({ts} AT TIME ZONE 'Asia/Dhaka')::date" if metric in ("net_sales", "invoices", "collected") else "x.order_day")
    elif group_by == "hour":
        expr = f"extract(hour FROM {ts} AT TIME ZONE 'Asia/Dhaka')::int"
    elif group_by == "weekday":
        expr = f"extract(isodow FROM {ts} AT TIME ZONE 'Asia/Dhaka')::int"
    order = "k" if group_by in ("day", "hour", "weekday") else "v DESC"
    data = rows(conn, f"SELECT {expr} AS k, {agg} AS v " + base.format(join=join) + f" GROUP BY 1 ORDER BY {order} LIMIT :lim",
                **params, lim=min(max(limit, 1), 40))
    out = []
    for r in data:
        k = r["k"]
        out.append({"key": k.isoformat() if hasattr(k, "isoformat") else k, "value": int(r["v"] or 0)})
    return {"metric": metric, "unit": unit, "group_by": group_by, "value": sum(r["value"] for r in out), "rows": out}


# ---------------------------------------------------------------- inventory

def stock(conn, ctx, search: str | None = None) -> list[dict]:
    data = rows(conn, """
        SELECT g.name, g.unit, g.min_stock, g.unit_cost_paisa, count(e.id) AS movements, coalesce(sum(e.qty_delta),0) AS on_hand
        FROM ingredients g LEFT JOIN inventory_entries e ON e.ingredient_id = g.id AND e.tenant_id = :t AND e.branch_id = ANY(:b)
        WHERE g.tenant_id = :t AND g.is_active AND (CAST(:q AS text) IS NULL OR g.name ILIKE '%' || CAST(:q AS text) || '%')
        GROUP BY g.id ORDER BY g.name LIMIT 200""", **_scope(ctx), q=(search or None))
    out = []
    for r in data:
        tracked = int(r["movements"]) > 0
        on_hand = Decimal(r["on_hand"]) if tracked else None
        state = "untracked" if not tracked else "out" if on_hand <= 0 else "low" if on_hand <= Decimal(r["min_stock"] or 0) else "ok"
        out.append({"ingredient": r["name"], "unit": r["unit"], "on_hand": qty(on_hand) if tracked else None,
                    "min_stock": qty(r["min_stock"]), "state": state,
                    "value_paisa": int((max(on_hand, ZERO) * int(r["unit_cost_paisa"])).quantize(Decimal(1), ROUND_HALF_UP)) if tracked else None})
    return out


def inventory_moves(conn, ctx, p: Period, kind: str) -> list[dict]:
    return [{"ingredient": r["name"], "unit": r["unit"], "qty": qty(-Decimal(r["q"])), "value_paisa": int(-Decimal(r["v"]))} for r in rows(conn, """
        SELECT g.name, g.unit, sum(e.qty_delta) AS q, sum(round(e.qty_delta * coalesce(e.unit_cost_paisa, g.unit_cost_paisa))) AS v
        FROM inventory_entries e JOIN ingredients g ON g.id = e.ingredient_id AND g.tenant_id = :t
        WHERE e.tenant_id = :t AND e.branch_id = ANY(:b) AND e.kind = :k AND e.occurred_at >= :s AND e.occurred_at < :e
        GROUP BY g.name, g.unit ORDER BY q ASC LIMIT 15""", **_pb(ctx, p), k=kind)]


def purchases(conn, ctx, p: Period | None) -> dict:
    cond = "AND pu.purchased_at >= :s AND pu.purchased_at < :e" if p else "AND NOT pu.is_paid"
    params = _pb(ctx, p) if p else _scope(ctx)
    by = rows(conn, f"""
        SELECT coalesce(s.name, 'No supplier') AS supplier, count(*) AS n, sum(pu.total_paisa) AS total,
               coalesce(sum(pu.total_paisa) FILTER (WHERE NOT pu.is_paid),0) AS unpaid
        FROM purchases pu LEFT JOIN suppliers s ON s.id = pu.supplier_id AND s.tenant_id = :t
        WHERE pu.tenant_id = :t AND pu.branch_id = ANY(:b) {cond}
        GROUP BY 1 ORDER BY total DESC LIMIT 15""", **params)
    return {"purchases": sum(int(x["n"]) for x in by), "purchase_total_paisa": sum(int(x["total"]) for x in by),
            "unpaid_paisa": sum(int(x["unpaid"]) for x in by),
            "by_supplier": [{"supplier": x["supplier"], "purchases": int(x["n"]), "total_paisa": int(x["total"]),
                             "unpaid_paisa": int(x["unpaid"])} for x in by]}


# ---------------------------------------------------------------- floor, reservations, customers, staff

def floor(conn, ctx) -> dict:
    from app.routers.reservations import floor_status  # reuse the exact logic the guest/staff floor views use
    db = Session(bind=conn)
    total = {"total": 0, "available": 0, "occupied": 0, "reserved": 0}
    seats_total = seats_free = 0
    areas = []
    for b in ctx.branch_ids:
        f = floor_status(db, b)
        for k in total:
            total[k] += f["counts"][k]
        seats_free += f["seats_available"]
        for a in f["areas"]:
            seats_total += sum(t["capacity"] for t in a["tables"])
            areas.append({"area": a["name"], "tables": len(a["tables"]),
                          "available": [t["code"] for t in a["tables"] if t["status"] == "available"],
                          "occupied": [t["code"] for t in a["tables"] if t["status"] == "occupied"],
                          "reserved": [t["code"] for t in a["tables"] if t["status"] == "reserved"]})
    return {"tables": total["total"], "available_tables": total["available"], "occupied_tables": total["occupied"],
            "reserved_tables": total["reserved"], "total_seats": seats_total, "available_seats": seats_free,
            "occupancy_pct": pct(total["occupied"], total["total"]), "areas": areas}


def reservations(conn, ctx, p: Period) -> dict:
    by = rows(conn, """SELECT status, count(*) AS n, coalesce(sum(guests),0) AS g FROM reservations
        WHERE tenant_id = :t AND branch_id = ANY(:b) AND reserved_for >= :s AND reserved_for < :e GROUP BY status""", **_pb(ctx, p))
    return {"reservations": sum(int(x["n"]) for x in by), "guests": sum(int(x["g"]) for x in by),
            "by_status": [{"status": x["status"], "reservations": int(x["n"]), "guests": int(x["g"])} for x in by]}


def upcoming_reservations(conn, ctx, hours: int = 24) -> list[dict]:
    now = datetime.now(timezone.utc)
    return [{"time": r["at"].isoformat(), "guest": r["guest_name"], "guests": int(r["guests"]), "status": r["status"],
             "table": r["code"]} for r in rows(conn, """
        SELECT r.reserved_for AS at, r.guest_name, r.guests, r.status, t.code FROM reservations r
        LEFT JOIN dining_tables t ON t.id = r.table_id AND t.tenant_id = :t
        WHERE r.tenant_id = :t AND r.branch_id = ANY(:b) AND r.status IN ('REQUESTED','CONFIRMED')
          AND r.reserved_for >= :now AND r.reserved_for < :until ORDER BY r.reserved_for LIMIT 20""",
        **_scope(ctx), now=now - timedelta(minutes=30), until=now + timedelta(hours=hours))]


def customers(conn, ctx, p: Period) -> dict:
    base = one(conn, """SELECT count(*) FILTER (WHERE status = 'ACTIVE') AS active,
            count(*) FILTER (WHERE created_at >= :s AND created_at < :e) AS new,
            count(*) FILTER (WHERE marketing_opt_in AND status = 'ACTIVE') AS opted_in
        FROM customers WHERE tenant_id = :t""", **_pb(ctx, p))
    visits = one(conn, """
        WITH v AS (SELECT customer_id, count(*) AS n FROM invoices
                   WHERE tenant_id = :t AND branch_id = ANY(:b) AND status = 'FINALIZED' AND customer_id IS NOT NULL
                     AND finalized_at >= :s AND finalized_at < :e GROUP BY customer_id)
        SELECT count(*) AS identified, count(*) FILTER (WHERE n >= 2) AS repeat_in_period,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM invoices i WHERE i.tenant_id = :t AND i.customer_id = v.customer_id
                                              AND i.status = 'FINALIZED' AND i.finalized_at < :s)) AS returning
        FROM v""", **_pb(ctx, p))
    anon = one(conn, """SELECT count(*) AS n FROM invoices WHERE tenant_id = :t AND branch_id = ANY(:b) AND status = 'FINALIZED'
        AND customer_id IS NULL AND finalized_at >= :s AND finalized_at < :e""", **_pb(ctx, p))
    return {"active_customers": int(base["active"]), "new_customers": int(base["new"]), "marketing_opt_in": int(base["opted_in"]),
            "identified_customers": int(visits["identified"]), "repeat_customers": int(visits["repeat_in_period"]),
            "returning_customers": int(visits["returning"]), "anonymous_bills": int(anon["n"])}


def loyalty(conn, ctx, p: Period) -> dict:
    a = one(conn, "SELECT count(*) FILTER (WHERE status = 'ACTIVE') AS n FROM loyalty_accounts WHERE tenant_id = :t", **_scope(ctx))
    e = one(conn, """SELECT coalesce(sum(points) FILTER (WHERE kind IN ('EARN','BONUS') AND created_at >= :s AND created_at < :e),0) AS earned,
            coalesce(-sum(points) FILTER (WHERE kind = 'REDEEM' AND created_at >= :s AND created_at < :e),0) AS redeemed,
            coalesce(sum(points),0) AS balance
        FROM loyalty_entries WHERE tenant_id = :t""", **_pb(ctx, p))
    return {"loyalty_members": int(a["n"]), "points_earned": int(e["earned"]), "points_redeemed": int(e["redeemed"]),
            "points_outstanding": int(e["balance"])}


def staff(conn, ctx) -> dict:
    by = rows(conn, """SELECT r.name AS role, count(*) AS n FROM staff_users u JOIN roles r ON r.id = u.role_id AND r.tenant_id = :t
        WHERE u.tenant_id = :t AND u.is_active AND (u.branch_id IS NULL OR u.branch_id = ANY(:b)) GROUP BY r.name ORDER BY n DESC""", **_scope(ctx))
    return {"active_staff": sum(int(x["n"]) for x in by), "by_role": [{"role": x["role"], "staff": int(x["n"])} for x in by]}


def staff_performance(conn, ctx, p: Period, financial: bool) -> list[dict]:
    data = rows(conn, """
        SELECT u.full_name AS name,
               (SELECT count(*) FROM orders o WHERE o.tenant_id = :t AND o.branch_id = ANY(:b) AND o.created_by = u.id
                  AND o.order_day BETWEEN :d1 AND :d2) AS orders,
               (SELECT count(*) FROM invoices i WHERE i.tenant_id = :t AND i.branch_id = ANY(:b) AND i.finalized_by = u.id
                  AND i.status = 'FINALIZED' AND i.finalized_at >= :s AND i.finalized_at < :e) AS bills,
               (SELECT coalesce(sum(i.subtotal_paisa - i.discount_paisa),0) FROM invoices i WHERE i.tenant_id = :t AND i.branch_id = ANY(:b)
                  AND i.finalized_by = u.id AND i.status = 'FINALIZED' AND i.finalized_at >= :s AND i.finalized_at < :e) AS net
        FROM staff_users u WHERE u.tenant_id = :t AND u.is_active""", **_pb(ctx, p))
    out = [{"staff": r["name"], "orders_taken": int(r["orders"]), "bills_closed": int(r["bills"]),
            **({"net_sales_paisa": int(r["net"])} if financial else {})} for r in data if r["orders"] or r["bills"]]
    return sorted(out, key=lambda x: (-x["bills_closed"], -x["orders_taken"]))[:10]


def branches(conn, ctx, p: Period) -> list[dict]:
    return [{"branch": r["name"], "invoices": int(r["n"]), "net_sales_paisa": int(r["net"])} for r in rows(conn, """
        SELECT br.name, count(i.id) AS n, coalesce(sum(i.subtotal_paisa - i.discount_paisa),0) AS net
        FROM branches br LEFT JOIN invoices i ON i.branch_id = br.id AND i.tenant_id = :t AND i.status = 'FINALIZED'
             AND i.finalized_at >= :s AND i.finalized_at < :e
        WHERE br.tenant_id = :t AND br.id = ANY(:b) GROUP BY br.name ORDER BY net DESC""", **_pb(ctx, p))]
