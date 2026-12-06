"""Authorized MCP tool registry for খবর নিন.

Each tool: typed input (pydantic, unknown fields rejected → tenant/branch/user can never be passed in), typed output
envelope, a metric definition, a permission tier, and audit logging. Tools read through `ai_read` (read-only
transaction, restricted role, row-level security). There is deliberately no raw-SQL tool.

Metrics with no backing data in RestroNex (refunds, staff attendance) are NOT registered; they are listed in
UNSUPPORTED so the assistant can say so honestly.
"""
import logging
import time
from datetime import datetime, timezone
from typing import Any, Callable, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.core.db import SessionLocal
from app.models import AIToolCall
from . import metrics as M
from .context import FINANCIAL, USE, AISecurityContext, current_context
from .db import AIDataError, ai_read
from .periods import PeriodError, resolve

log = logging.getLogger("restonex.ai.tools")

PeriodKey = Literal["today", "yesterday", "this_week", "last_week", "this_month", "last_month", "last_7_days", "last_30_days", "custom"]

UNSUPPORTED = {
    "refunds": ("রিফান্ডের কোনো রেকর্ড RestroNex-এ রাখা হয় না, তাই রিফান্ডের হিসাব দেওয়া সম্ভব নয়।",
                "RestroNex does not record refunds, so refund figures are not available."),
    "staff_attendance": ("কর্মীদের হাজিরা (attendance) RestroNex-এ রেকর্ড করা হয় না।",
                         "Staff attendance is not recorded in RestroNex."),
    "salary": ("কর্মীদের বেতনের আলাদা হিসাব নেই; শুধু খরচ হিসেবে অনুমোদিত বেতন এন্ট্রি থাকলে খরচের মধ্যে দেখা যাবে।",
               "Payroll is not tracked separately; approved salary expenses appear inside expenses."),
    "online_reviews": ("অনলাইন রিভিউ বা রেটিং RestroNex-এর ডেটাবেজে নেই।", "Online reviews or ratings are not stored in RestroNex."),
}


class _Args(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class PeriodArgs(_Args):
    period: PeriodKey = Field("today", description="Business period in the restaurant's timezone (Asia/Dhaka).")
    start_date: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$", description="YYYY-MM-DD, only with period=custom")
    end_date: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$", description="YYYY-MM-DD, only with period=custom")


class NoArgs(_Args):
    pass


class ItemArgs(PeriodArgs):
    limit: int = Field(5, ge=1, le=20)


class StockArgs(_Args):
    search: str | None = Field(None, max_length=60, description="Optional ingredient name filter")


class UpcomingArgs(_Args):
    hours: int = Field(24, ge=1, le=168)


CompareMetric = Literal["net_sales", "revenue", "collected", "orders", "invoices", "expenses", "gross_profit", "net_profit", "average_order_value"]


class CompareArgs(_Args):
    metric: CompareMetric
    period_a: PeriodKey = Field("today", description="The period of interest")
    period_b: PeriodKey = Field("yesterday", description="The period to compare against")
    a_start: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    a_end: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    b_start: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    b_end: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class QueryArgs(PeriodArgs):
    metric: Literal["net_sales", "invoices", "orders", "items_sold", "item_sales_value", "expenses", "collected"]
    group_by: Literal["none", "day", "hour", "weekday", "channel", "order_status", "category", "payment_method", "expense_category", "branch"] = "none"


class ToolSpec(BaseModel):
    model_config = ConfigDict(arbitrary_types_allowed=True)
    name: str
    title: str
    description: str
    args: type[_Args]
    tier: str  # insights.use | insights.financial
    metric: str
    handler: Callable[..., Any]


REGISTRY: dict[str, ToolSpec] = {}


def tool(name: str, title: str, description: str, args: type[_Args], *, financial: bool, metric: str):
    def deco(fn):
        REGISTRY[name] = ToolSpec(name=name, title=title, description=description, args=args,
                                  tier=FINANCIAL if financial else USE, metric=metric, handler=fn)
        return fn
    return deco


def _period(a) -> Any:
    return resolve(a.period, a.start_date, a.end_date)


def _empty_if(cond: bool) -> str:
    return "empty" if cond else "ok"


# ---------------------------------------------------------------- financial

@tool("get_business_summary", "Business summary", "One-call snapshot for a period: orders, bills, net sales, revenue, collected payments, "
      "expenses, gross and net profit, open (unbilled) orders. Use for 'how is business today' style questions.",
      PeriodArgs, financial=True, metric="business_summary")
def _summary(conn, ctx, a):
    p = _period(a)
    pr, o = M.profit(conn, ctx, p), M.orders(conn, ctx, p)
    data = {**{k: v for k, v in pr.items() if k not in ("notes", "complete")}, "orders": o["orders"],
            "completed_orders": o["completed_orders"], "cancelled_orders": o["cancelled_orders"]}
    status = "empty" if not (o["orders"] or pr["invoices"]) else ("partial" if not pr["complete"] else "ok")
    return p, data, pr["invoices"] + o["orders"], status, pr["notes"]


def _sales_tool(name, title, desc, metric):
    @tool(name, title, desc, PeriodArgs, financial=True, metric=metric)
    def _h(conn, ctx, a):
        p = _period(a)
        s = M.sales(conn, ctx, p)
        notes = []  # open (unbilled) orders are reported inside the answer from data.unbilled_orders
        if metric in ("cogs", "gross_profit") and s["uncosted_invoices"]:
            notes.append(f"{s['uncosted_invoices']} bills have no recipe cost recorded, so COGS is understated.")
            return p, s, s["invoices"], "partial", notes
        return p, s, s["invoices"], _empty_if(s["invoices"] == 0), notes
    return _h


_sales_tool("get_total_revenue", "Revenue", "Revenue (net sales + service charge, excluding VAT), with gross sales, discounts, "
            "VAT, billed total and collected payments for a period.", "revenue")
_sales_tool("get_net_sales", "Net sales", "Net sales (gross sales minus discounts) from finalized bills for a period.", "net_sales")
_sales_tool("get_cost_of_goods_sold", "Cost of goods sold", "Cost of goods sold (recipe cost of dishes sold) and food-cost % for a period.", "cogs")
_sales_tool("get_gross_profit", "Gross profit", "Gross profit = revenue − cost of goods sold, for a period.", "gross_profit")
_sales_tool("get_discount_summary", "Discounts", "Total discounts given and discount % of gross sales for a period.", "discounts")
_sales_tool("get_average_order_value", "Average bill value", "Average bill value (net sales ÷ finalized bills) for a period.", "average_order_value")


@tool("get_net_profit", "Net profit", "Net profit = gross profit − approved expenses for a period. Flags incomplete data "
      "(unapproved expenses, missing recipe costs, no expenses recorded).", PeriodArgs, financial=True, metric="net_profit")
def _net_profit(conn, ctx, a):
    p = _period(a)
    pr = M.profit(conn, ctx, p)
    status = "empty" if pr["invoices"] == 0 and pr["expense_entries"] == 0 else ("partial" if not pr["complete"] else "ok")
    return p, {k: v for k, v in pr.items() if k not in ("notes", "complete")}, pr["invoices"], status, pr["notes"]


@tool("get_total_expenses", "Expenses", "Approved expenses for a period, plus expenses still awaiting approval (not counted).",
      PeriodArgs, financial=True, metric="expenses")
def _expenses(conn, ctx, a):
    p = _period(a)
    x = M.expenses(conn, ctx, p)
    notes = [f"{x['pending_expense_entries']} expenses are awaiting approval and are not counted."] if x["pending_expense_entries"] else []
    return p, x, x["expense_entries"], _empty_if(x["expense_entries"] == 0), notes


@tool("get_expense_breakdown", "Expense breakdown", "Approved expenses grouped by expense head (rent, salary, gas, etc.) for a period.",
      PeriodArgs, financial=True, metric="expenses")
def _expense_breakdown(conn, ctx, a):
    p = _period(a)
    r = M.expense_breakdown(conn, ctx, p)
    return p, {"expenses_paisa": sum(x["amount_paisa"] for x in r), "by_category": r}, len(r), _empty_if(not r), []


@tool("get_payment_summary", "Payments by method", "Confirmed payments received in a period, by method (cash, bKash, Nagad, card, Bangla QR, aggregator).",
      PeriodArgs, financial=True, metric="collected")
def _payments(conn, ctx, a):
    p = _period(a)
    r = M.payments_by_method(conn, ctx, p)
    return p, {"collected_paisa": sum(x["amount_paisa"] for x in r), "payments": sum(x["payments"] for x in r), "by_method": r}, \
        len(r), _empty_if(not r), []


@tool("get_cash_flow", "Cash flow", "Cash in (confirmed payments) vs cash out (approved expenses + paid purchases) for a period.",
      PeriodArgs, financial=True, metric="cash_flow")
def _cash_flow(conn, ctx, a):
    p = _period(a)
    c = M.cash_flow(conn, ctx, p)
    return p, c, None, _empty_if(not (c["inflow_paisa"] or c["outflow_paisa"])), \
        ["Cash drawer payouts are not included to avoid double counting with expenses."]


@tool("get_outstanding_payments", "Outstanding payments", "Unpaid balances right now: finalized bills not fully paid, and open orders not yet billed.",
      NoArgs, financial=True, metric="outstanding")
def _outstanding(conn, ctx, a):
    o = M.outstanding(conn, ctx)
    return None, o, o["unpaid_invoices"] + o["open_orders"], _empty_if(not (o["unpaid_invoices"] or o["open_orders"])), []


@tool("get_hourly_sales", "Sales by hour", "Net sales and bills by hour of day (Asia/Dhaka) for a period — busiest hours.",
      PeriodArgs, financial=True, metric="net_sales")
def _hourly(conn, ctx, a):
    p = _period(a)
    r = M.query_metric(conn, ctx, p, "net_sales", "hour")
    return p, r, len(r["rows"]), _empty_if(not r["rows"]), []


@tool("get_sales_by_category", "Sales by category", "Item sales value and quantity by menu category for a period (item prices before bill-level discount).",
      PeriodArgs, financial=True, metric="item_sales_value")
def _by_cat(conn, ctx, a):
    p = _period(a)
    v = M.query_metric(conn, ctx, p, "item_sales_value", "category")
    q = {r["key"]: r["value"] for r in M.query_metric(conn, ctx, p, "items_sold", "category")["rows"]}
    data = {"rows": [{"category": r["key"], "sales_value_paisa": r["value"], "qty_sold": q.get(r["key"], 0)} for r in v["rows"]]}
    return p, data, len(v["rows"]), _empty_if(not v["rows"]), []


@tool("get_sales_by_order_type", "Sales by channel", "Net sales and bills by channel (dine-in POS, QR, takeaway, delivery) for a period.",
      PeriodArgs, financial=True, metric="net_sales")
def _by_channel(conn, ctx, a):
    p = _period(a)
    v = M.query_metric(conn, ctx, p, "net_sales", "channel")
    n = {r["key"]: r["value"] for r in M.query_metric(conn, ctx, p, "invoices", "channel")["rows"]}
    data = {"rows": [{"channel": r["key"], "net_sales_paisa": r["value"], "invoices": n.get(r["key"], 0)} for r in v["rows"]]}
    return p, data, len(v["rows"]), _empty_if(not v["rows"]), []


@tool("compare_periods", "Compare periods", "Compare one metric between two periods (e.g. today vs yesterday, this month vs last month). "
      "Returns both values, the difference and % change.", CompareArgs, financial=False, metric="comparison")
def _compare(conn, ctx, a):
    if a.metric not in ("orders", "invoices") and not ctx.can(FINANCIAL):
        raise PermissionError("financial metric")
    pa, pb = resolve(a.period_a, a.a_start, a.a_end), resolve(a.period_b, a.b_start, a.b_end)

    def val(p):
        if a.metric == "orders":
            return M.orders(conn, ctx, p)["orders"]
        if a.metric in ("expenses",):
            return M.expenses(conn, ctx, p)["expenses_paisa"]
        if a.metric == "net_profit":
            return M.profit(conn, ctx, p)["net_profit_paisa"]
        s = M.sales(conn, ctx, p)
        return {"net_sales": s["net_sales_paisa"], "revenue": s["revenue_paisa"], "collected": s["collected_paisa"],
                "invoices": s["invoices"], "gross_profit": s["gross_profit_paisa"], "average_order_value": s["average_order_value_paisa"]}[a.metric]

    va, vb = val(pa), val(pb)
    money = a.metric not in ("orders", "invoices")
    key = "paisa" if money else "count"
    diff = None if va is None or vb is None else va - vb
    data = {"metric": a.metric, f"a_{key}": va, f"b_{key}": vb, f"difference_{key}": diff,
            "change_pct": M.pct(diff, abs(vb)) if diff is not None and vb else None,
            "period_a": pa.as_dict(), "period_b": pb.as_dict()}
    status = "missing" if va is None or vb is None else "ok"
    return pa, data, None, status, ([] if vb else ["The comparison period has no value, so a % change cannot be calculated."])


@tool("compare_branch_performance", "Branch comparison", "Net sales and bills per authorized branch for a period.",
      PeriodArgs, financial=True, metric="net_sales")
def _branches(conn, ctx, a):
    p = _period(a)
    if len(ctx.authorized_branch_ids) < 2:
        return p, {}, 0, "unsupported", ["Only one branch is available, so there is nothing to compare."]
    r = M.branches(conn, ctx, p)
    return p, {"rows": r}, len(r), _empty_if(not any(x["invoices"] for x in r)), []


@tool("query_metric", "Flexible metric query", "Controlled query builder: one approved metric, optionally grouped by one approved dimension, "
      "for a period. Use when no specific tool fits (e.g. orders by day, collected by payment method, expenses by day).",
      QueryArgs, financial=False, metric="query")
def _query(conn, ctx, a):
    if a.metric in M.FINANCIAL_METRICS and not ctx.can(FINANCIAL):
        raise PermissionError("financial metric")
    p = _period(a)
    r = M.query_metric(conn, ctx, p, a.metric, a.group_by)
    return p, r, len(r["rows"]) if a.group_by != "none" else None, _empty_if(r["value"] == 0 and not r["rows"]), []


# ---------------------------------------------------------------- orders & menu (operational)

@tool("get_order_summary", "Orders", "Order count for a period with completed, cancelled and still-open orders, by status and by channel, "
      "items sold and cancelled items. Use for total/completed/cancelled/pending order questions.", PeriodArgs, financial=False, metric="orders")
def _orders(conn, ctx, a):
    p = _period(a)
    o = M.orders(conn, ctx, p)
    return p, o, o["orders"], _empty_if(o["orders"] == 0), []


@tool("get_top_selling_items", "Top-selling dishes", "Best-selling dishes by quantity for a period.", ItemArgs, financial=False, metric="items")
def _top(conn, ctx, a):
    p = _period(a)
    r = M.items(conn, ctx, p, limit=a.limit)
    if not ctx.can(FINANCIAL):
        r = [{k: v for k, v in x.items() if k != "sales_value_paisa"} for x in r]
    return p, {"rows": r}, len(r), _empty_if(not r), []


@tool("get_low_selling_items", "Slow-selling dishes", "Dishes on the menu that sold the least (including zero) in a period.",
      ItemArgs, financial=False, metric="items")
def _low(conn, ctx, a):
    p = _period(a)
    r = M.items(conn, ctx, p, limit=a.limit, lowest=True)
    if not ctx.can(FINANCIAL):
        r = [{k: v for k, v in x.items() if k != "sales_value_paisa"} for x in r]
    return p, {"rows": r}, len(r), _empty_if(not r), []


# ---------------------------------------------------------------- inventory

def _stock_tool(name, title, desc, states, financial=False, metric="stock"):
    @tool(name, title, desc, StockArgs, financial=financial, metric=metric)
    def _h(conn, ctx, a):
        all_rows = M.stock(conn, ctx, a.search)
        tracked = [r for r in all_rows if r["state"] != "untracked"]
        if not all_rows:
            return None, {"rows": []}, 0, "missing", ["No ingredients are set up in inventory."]
        if not tracked:
            return None, {"rows": []}, 0, "missing", ["No stock movements have been recorded yet, so stock levels are unknown."]
        sel = [r for r in tracked if r["state"] in states] if states else tracked
        data = {"ingredients_tracked": len(tracked), "untracked_ingredients": len(all_rows) - len(tracked),
                "low_stock": sum(r["state"] == "low" for r in tracked), "out_of_stock": sum(r["state"] == "out" for r in tracked),
                "rows": [({k: v for k, v in r.items() if k != "value_paisa"} if not ctx.can(FINANCIAL) else r) for r in sel[:20]]}
        if financial:
            data["stock_value_paisa"] = sum(r["value_paisa"] or 0 for r in tracked)
        notes = [f"{data['untracked_ingredients']} ingredients have no stock movements recorded and are excluded."] if data["untracked_ingredients"] else []
        return None, data, len(sel), _empty_if(not sel and bool(states)), notes
    return _h


_stock_tool("get_inventory_summary", "Inventory summary", "Current stock of every tracked ingredient with low / out-of-stock counts. "
            "Optional name filter for a single ingredient's stock.", None)
_stock_tool("get_low_stock_items", "Low stock", "Ingredients at or below their minimum stock level (running out).", {"low", "out"})
_stock_tool("get_out_of_stock_items", "Out of stock", "Ingredients with zero or negative stock.", {"out"})
_stock_tool("get_inventory_valuation", "Stock value", "Value of current stock at ingredient cost.", None, financial=True, metric="stock_value")


@tool("get_food_wastage", "Food wastage", "Ingredients recorded as waste in a period, with quantity and cost.", PeriodArgs, financial=False, metric="waste")
def _waste(conn, ctx, a):
    p = _period(a)
    r = M.inventory_moves(conn, ctx, p, "WASTE")
    if not ctx.can(FINANCIAL):
        r = [{k: v for k, v in x.items() if k != "value_paisa"} for x in r]
    return p, {"rows": r, **({"waste_value_paisa": sum(x["value_paisa"] for x in r)} if ctx.can(FINANCIAL) else {})}, len(r), \
        _empty_if(not r), ([] if r else ["No wastage was recorded for this period."])


@tool("get_ingredient_consumption", "Ingredient usage", "Ingredients consumed by sales (from recipes) in a period.", PeriodArgs, financial=False, metric="consumption")
def _consumption(conn, ctx, a):
    p = _period(a)
    r = M.inventory_moves(conn, ctx, p, "SALE")
    if not ctx.can(FINANCIAL):
        r = [{k: v for k, v in x.items() if k != "value_paisa"} for x in r]
    return p, {"rows": r}, len(r), _empty_if(not r), []


@tool("get_purchase_summary", "Purchases", "Stock purchases in a period by supplier, with unpaid amounts.", PeriodArgs, financial=True, metric="purchases")
def _purchases(conn, ctx, a):
    p = _period(a)
    r = M.purchases(conn, ctx, p)
    return p, r, r["purchases"], _empty_if(r["purchases"] == 0), []


@tool("get_supplier_payables", "Supplier dues", "Amounts currently owed to suppliers (unpaid purchases), by supplier.", NoArgs, financial=True, metric="payables")
def _payables(conn, ctx, a):
    r = M.purchases(conn, ctx, None)
    return None, r, r["purchases"], _empty_if(r["purchases"] == 0), []


# ---------------------------------------------------------------- floor & reservations

@tool("get_table_status", "Tables right now", "Live floor: total tables and seats, available / occupied / reserved tables (with table codes), occupancy %.",
      NoArgs, financial=False, metric="tables")
def _tables(conn, ctx, a):
    f = M.floor(conn, ctx)
    return None, f, f["tables"], "missing" if f["tables"] == 0 else "ok", ([] if f["tables"] else ["No tables are set up."])


@tool("get_reservation_summary", "Reservations", "Reservations for a period by status (requested, confirmed, seated, cancelled, no-show) with guest counts.",
      PeriodArgs, financial=False, metric="reservations")
def _res(conn, ctx, a):
    p = _period(a)
    r = M.reservations(conn, ctx, p)
    return p, r, r["reservations"], _empty_if(r["reservations"] == 0), []


@tool("get_upcoming_reservations", "Upcoming reservations", "Requested and confirmed bookings in the next N hours (default 24).",
      UpcomingArgs, financial=False, metric="reservations")
def _upcoming(conn, ctx, a):
    r = M.upcoming_reservations(conn, ctx, a.hours)
    return None, {"hours": a.hours, "rows": r}, len(r), _empty_if(not r), []


# ---------------------------------------------------------------- customers & staff

@tool("get_customer_summary", "Customers", "Customers: active, new in period, identified diners, repeat (2+ bills in period) and returning customers.",
      PeriodArgs, financial=False, metric="customers")
def _customers(conn, ctx, a):
    p = _period(a)
    c = M.customers(conn, ctx, p)
    return p, c, c["identified_customers"], "ok", (["Bills without a linked customer cannot be attributed."] if c["anonymous_bills"] else [])


@tool("get_loyalty_summary", "Loyalty", "Loyalty members, points earned and redeemed in a period, and points outstanding.",
      PeriodArgs, financial=False, metric="loyalty")
def _loyalty(conn, ctx, a):
    p = _period(a)
    r = M.loyalty(conn, ctx, p)
    return p, r, r["loyalty_members"], _empty_if(r["loyalty_members"] == 0), []


@tool("get_staff_summary", "Staff", "Active staff accounts by role.", NoArgs, financial=False, metric="staff")
def _staff(conn, ctx, a):
    r = M.staff(conn, ctx)
    return None, r, r["active_staff"], _empty_if(r["active_staff"] == 0), []


@tool("get_staff_performance", "Staff activity", "Orders taken and bills closed per staff member in a period (net sales closed if permitted).",
      PeriodArgs, financial=False, metric="staff_performance")
def _staff_perf(conn, ctx, a):
    p = _period(a)
    r = M.staff_performance(conn, ctx, p, ctx.can(FINANCIAL))
    return p, {"rows": r}, len(r), _empty_if(not r), []


# ---------------------------------------------------------------- execution

def envelope(name: str, status: str, ctx: AISecurityContext, *, period=None, data=None, record_count=None, notes=None, error=None) -> dict:
    spec = REGISTRY.get(name)
    return {
        "tool": name, "status": status, "metric": spec.metric if spec else None,
        "definition": M.DEFINITIONS.get(spec.metric) if spec else None,
        "period": period.as_dict() if period else None, "data": data or {}, "record_count": record_count,
        "notes": notes or [], "error": error, "branch_scope": ctx.scope_label,
        "retrieved_at": datetime.now(timezone.utc).isoformat(), "source": "restaurant_database",
    }


def _audit(ctx: AISecurityContext, name: str, args: dict | None, status: str, ms: int, count) -> None:
    try:
        with SessionLocal() as db:
            db.add(AIToolCall(tenant_id=ctx.tenant_id, user_id=ctx.user_id, request_id=ctx.request_id, tool=name[:60],
                              arguments=args, status=status, duration_ms=ms, record_count=count))
            db.commit()
    except Exception:  # noqa: BLE001 — auditing must never break the answer, but is logged
        log.exception("failed to write AI tool audit")


def execute(name: str, raw_args: dict | None) -> dict:
    """Run one tool for the *current verified context*. Never raises: always returns an envelope with an honest status."""
    ctx = current_context()
    started = time.monotonic()
    spec = REGISTRY.get(name)
    status, period, data, count, notes, error = "error", None, None, None, [], None
    args_logged = None
    try:
        if spec is None:
            status, error = "invalid", "unknown_tool"
        elif not ctx.can(spec.tier) or not ctx.can(USE):
            status, error = "denied", "permission_denied"
            log.info("ai tool denied tenant=%s user=%s tool=%s", ctx.tenant_id, ctx.user_id, name)
        else:
            args = spec.args.model_validate(raw_args or {})
            args_logged = args.model_dump(exclude_none=True)
            with ai_read(ctx) as conn:
                period, data, count, status, notes = spec.handler(conn, ctx, args)
    except ValidationError as e:
        status, error = "invalid", "invalid_arguments: " + "; ".join(f"{'.'.join(map(str, x['loc']))}: {x['msg']}" for x in e.errors()[:3])
        log.info("ai tool invalid args tenant=%s tool=%s", ctx.tenant_id, name)
    except (PeriodError, M.QueryNotSupported) as e:
        status, error = "invalid", str(e)
    except PermissionError:
        status, error = "denied", "permission_denied"
    except AIDataError as e:
        status, error = "error", f"database_unavailable ({e})"
    except Exception as e:  # noqa: BLE001
        log.exception("ai tool %s crashed", name)
        status, error = "error", f"internal_error ({type(e).__name__})"
    ms = int((time.monotonic() - started) * 1000)
    _audit(ctx, name, args_logged if args_logged is not None else ({"_rejected": True} if raw_args else None), status, ms, count)
    return envelope(name, status, ctx, period=period, data=data, record_count=count, notes=notes, error=error)


def visible_tools(ctx: AISecurityContext) -> list[ToolSpec]:
    return [t for t in REGISTRY.values() if ctx.can(t.tier)]
