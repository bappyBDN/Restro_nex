"""Deterministic intent router (Bangla, English and mixed). Recognised questions go straight to an MCP tool with no
LLM call: cheapest, fastest and fully deterministic. Unrecognised or analytical questions return None and are
handled by the LLM tool-calling agent.

Conversation context holds only the last tool, its arguments and the periods used — never figures.
"""
import re
from dataclasses import dataclass, field

from .lang import en_digits

_P = [  # (regex, period key) — order matters (longer phrases first)
    (r"গত\s*(?:৭|7|সাত)\s*দিন|last\s*7\s*days|past\s*week", "last_7_days"),
    (r"গত\s*(?:৩০|30|ত্রিশ)\s*দিন|last\s*30\s*days", "last_30_days"),
    (r"গত\s*সপ্তাহ|আগের\s*সপ্তাহ|last\s*week|previous\s*week", "last_week"),
    (r"এই\s*সপ্তাহ|চলতি\s*সপ্তাহ|this\s*week", "this_week"),
    (r"গত\s*মাস|আগের\s*মাস|last\s*month|previous\s*month", "last_month"),
    (r"এই\s*মাস|চলতি\s*মাস|this\s*month|month\s*to\s*date", "this_month"),
    (r"গতকাল|গত\s*কাল|yesterday", "yesterday"),
    (r"আজ|এখন\s*পর্যন্ত|today|so\s*far", "today"),
]
PREVIOUS = {"today": "yesterday", "yesterday": "today", "this_week": "last_week", "last_week": "this_week",
            "this_month": "last_month", "last_month": "this_month", "last_7_days": "last_7_days", "last_30_days": "last_30_days"}

UNSUPPORTED_PATTERNS = [
    (r"রিফান্ড|ফেরত\s*(?:দেওয়া|টাকা)|refund", "refunds"),
    (r"হাজিরা|উপস্থিতি|attendance|absent|clock.?in", "staff_attendance"),
    (r"বেতন|salary|payroll", "salary"),
    (r"রিভিউ|রেটিং|review|rating|google\s*map", "online_reviews"),
]

# (regex, tool, compare-metric or None) — first match wins; specific before generic
_M = [
    (r"(?:ক্যাশ|cash)\s*(?:ফ্লো|flow)|টাকা\s*(?:আসা|এসেছে).*(?:যাওয়া|গেছে)", "get_cash_flow", None),
    (r"সাপ্লায়ার|সরবরাহকারী|supplier|vendor|payable|দেনা", "get_supplier_payables", None),
    (r"বকেয়া|বাকি\s*(?:বিল|টাকা)|due|outstanding|unpaid|পাওনা", "get_outstanding_payments", None),
    (r"(?:কেনাকাটা|ক্রয়|purchase|বাজার\s*খরচ)", "get_purchase_summary", None),
    (r"নষ্ট|অপচয়|wast", "get_food_wastage", None),
    (r"(?:স্টক|মজুদ|stock|inventory|ইনভেন্টরি).*(?:মূল্য|দাম|value|worth)|(?:মূল্য|value).*(?:স্টক|stock)", "get_inventory_valuation", None),
    (r"(?:কাঁচামাল|উপকরণ|ingredient|স্টক|stock|মজুদ|ইনভেন্টরি|inventory).*(?:শেষ\s*হয়ে\s*(?:যাচ্ছে|আসছে)|ফুরিয়ে|কম|low|running\s*out|reorder)"
     r"|(?:শেষ\s*হয়ে\s*(?:যাচ্ছে|আসছে)|ফুরিয়ে|running\s*out|low\s*stock).*(?:কাঁচামাল|উপকরণ|ingredient|স্টক|stock)?", "get_low_stock_items", None),
    (r"(?:কাঁচামাল|উপকরণ|ingredient|স্টক|stock).*(?:নেই|শেষ\s*হয়ে\s*গেছে|out\s*of\s*stock|zero)|out\s*of\s*stock", "get_out_of_stock_items", None),
    (r"(?:কাঁচামাল|উপকরণ|ingredient).*(?:ব্যবহার|খরচ\s*হয়েছে|consum|used|usage)|consumption", "get_ingredient_consumption", None),
    (r"স্টক|মজুদ|stock|inventory|ইনভেন্টরি|কাঁচামাল|ingredient", "get_inventory_summary", None),
    (r"(?:সবচেয়ে|সব\s*থেকে|most).*(?:কম|least|slow|worst)|(?:কম|least|slow|worst).*(?:বিক্রি|selling|sold).*(?:খাবার|আইটেম|ডিশ|item|dish|menu)"
     r"|slow.?moving|least\s*(?:popular|sold)", "get_low_selling_items", None),
    (r"(?:কোন|কোনটি|কী|which|what|top|best|popular|জনপ্রিয়).*(?:খাবার|আইটেম|ডিশ|item|dish|menu|পদ)"
     r"|(?:খাবার|আইটেম|ডিশ|item|dish|পদ).*(?:সবচেয়ে\s*বেশি|বেশি\s*বিক্রি|best|top|most)|best.?sell|top.?sell", "get_top_selling_items", None),
    (r"ক্যাটাগরি|বিভাগ\s*অনুযায়ী|category", "get_sales_by_category", None),
    (r"চ্যানেল|channel|ডেলিভারি|delivery|টেকঅ্যাওয়ে|takeaway|ডাইন.?ইন|dine.?in|order\s*type", "get_sales_by_order_type", None),
    (r"কোন\s*সময়|কয়টায়|ঘণ্টা|ব্যস্ত\s*সময়|peak|busiest|hour", "get_hourly_sales", None),
    (r"শাখা|branch", "compare_branch_performance", None),
    (r"(?:খালি|ফাঁকা|available|free|vacant).*(?:টেবিল|table|সিট|আসন|seat)|(?:টেবিল|table|সিট|আসন|seat).*(?:খালি|ফাঁকা|available|free|occup|ব্যস্ত)"
     r"|টেবিল|table|আসন|seat|অকুপেন্সি|occupancy", "get_table_status", None),
    (r"(?:আসন্ন|সামনের|পরবর্তী|upcoming|next|আজ\s*রাতে|tonight).*(?:রিজার্ভেশন|বুকিং|reservation|booking)", "get_upcoming_reservations", None),
    (r"রিজার্ভেশন|বুকিং|reservation|booking", "get_reservation_summary", None),
    (r"লয়্যালটি|লয়ালটি|পয়েন্ট|রিওয়ার্ড|loyalty|points|reward", "get_loyalty_summary", None),
    (r"গ্রাহক|কাস্টমার|খদ্দের|customer|guest|রিপিট|repeat|returning", "get_customer_summary", None),
    (r"(?:স্টাফ|কর্মী|কর্মচারী|staff|employee|waiter|ওয়েটার).*(?:পারফরম্যান্স|ভালো|বেশি|সেরা|performance|best|top|most)", "get_staff_performance", None),
    (r"স্টাফ|কর্মী|কর্মচারী|staff|employee", "get_staff_summary", None),
    (r"(?:পেমেন্ট|payment|বিকাশ|bkash|নগদে|nagad|কার্ড|card|bangla\s*qr)", "get_payment_summary", None),
    (r"ডিসকাউন্ট|ছাড়|discount", "get_discount_summary", None),
    (r"গড়|average|aov", "get_average_order_value", "average_order_value"),
    (r"(?:খরচের|ব্যয়ের)\s*(?:খাত|ভাগ)|কোন\s*খাতে|expense\s*(?:breakdown|head|categor)|breakdown.*expense", "get_expense_breakdown", None),
    (r"(?:খাবারের|খাদ্য)\s*খরচ|food\s*cost|cogs|cost\s*of\s*goods", "get_cost_of_goods_sold", None),
    (r"গ্রস\s*(?:প্রফিট|লাভ)|gross\s*(?:profit|margin)", "get_gross_profit", "gross_profit"),
    (r"লাভ|মুনাফা|প্রফিট|লোকসান|ক্ষতি|profit|loss|margin", "get_net_profit", "net_profit"),
    (r"খরচ|ব্যয়|expense|cost|spend", "get_total_expenses", "expenses"),
    (r"রেভিনিউ|রাজস্ব|আয়|ইনকাম|revenue|income|turnover", "get_total_revenue", "revenue"),
    (r"(?:টাকা|পেমেন্ট)\s*(?:এসেছে|উঠেছে|সংগ্রহ)|collect", "get_payment_summary", "collected"),
    (r"বিক্রি|বিক্রয়|সেল|sales?|sold|বেচা", "get_net_sales", "net_sales"),
    (r"অর্ডার|order|বিল\s*(?:কয়টি|কতগুলো)|কয়টি\s*বিল", "get_order_summary", "orders"),
    (r"সারসংক্ষেপ|সারাংশ|কেমন\s*(?:চলছে|গেল|হয়েছে)|ব্যবসা\s*কেমন|summary|overview|how.*(?:business|doing)|কী\s*অবস্থা", "get_business_summary", None),
]
_COMPARE = r"তুলনা|compare|comparison|\bvs\.?\b|versus|পার্থক্য|ব্যবধান|difference|বেড়েছে|কমেছে|বাড়ল|কমল|increase|decrease|growth|change"
_WHY = r"কেন|কারণ|why|reason|explain|ব্যাখ্যা|analy|বিশ্লেষণ|পরামর্শ|suggest|recommend|improve"
_FOLLOWUP = r"^(?:আর|এবং|and|what\s*about|how\s*about|তাহলে)?\s*(?:গতকাল|আজ|গত|এই|yesterday|today|last|this)[^?]{0,30}(?:কত|কেমন|ছিল|\?|$)"
_LIMIT = re.compile(r"(?:top|শীর্ষ|সেরা|প্রথম)\s*(\d{1,2})|(\d{1,2})\s*(?:টি|টা|items?|dishes)")
COMPARE_TOOLS = {"get_net_sales": "net_sales", "get_total_revenue": "revenue", "get_order_summary": "orders", "get_total_expenses": "expenses",
                 "get_gross_profit": "gross_profit", "get_net_profit": "net_profit", "get_average_order_value": "average_order_value",
                 "get_payment_summary": "collected", "get_business_summary": "net_sales"}
_CHRONO = {"today": 0, "yesterday": 1, "this_week": 0, "last_week": 1, "this_month": 0, "last_month": 1}
PERIOD_TOOLS_SKIP = {"get_table_status", "get_outstanding_payments", "get_supplier_payables", "get_staff_summary", "get_upcoming_reservations",
                     "get_inventory_summary", "get_low_stock_items", "get_out_of_stock_items", "get_inventory_valuation"}


@dataclass
class Route:
    tool: str | None = None
    args: dict = field(default_factory=dict)
    unsupported: str | None = None
    analytical: bool = False
    reason: str = ""


def _periods(q: str) -> list[str]:
    found = []
    taken = q
    for pat, key in _P:
        for m in re.finditer(pat, taken, re.I):
            found.append((m.start(), key))
        taken = re.sub(pat, lambda m: "#" * len(m.group(0)), taken, flags=re.I)
    return [k for _, k in sorted(found)]


def route(question: str, context: dict | None = None) -> Route:
    q = en_digits(question or "").strip().lower()
    if not q:
        return Route(reason="empty")
    context = context or {}
    for pat, key in UNSUPPORTED_PATTERNS:
        if re.search(pat, q, re.I):
            return Route(unsupported=key, reason="unsupported")
    periods = _periods(q)
    analytical = bool(re.search(_WHY, q, re.I))
    # any named month, explicit date, weekday or year → the LLM resolves it to a custom period (never guessed as "today")
    has_custom_date = bool(re.search(
        r"\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.]\d{1,2}|\b20\d{2}\b|জানুয়ারি|ফেব্রুয়ারি|মার্চ|এপ্রিল|(?<![ঀ-৿])মে(?![ঀ-৿])|জুন|জুলাই|আগস্ট|"
        r"সেপ্টেম্বর|অক্টোবর|নভেম্বর|ডিসেম্বর|\b(?:jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b|\bmay\b|"
        r"শনিবার|রবিবার|সোমবার|মঙ্গলবার|বুধবার|বৃহস্পতিবার|শুক্রবার|monday|tuesday|wednesday|thursday|friday|saturday|sunday|"
        r"(?:গত|last)\s*\d+\s*(?:দিন|সপ্তাহ|মাস|days?|weeks?|months?)|পরশু|day\s*before", q, re.I))
    if has_custom_date and not re.search(r"গত\s*(?:৭|7|৩০|30)\s*দিন|last\s*(?:7|30)\s*days", q, re.I):
        return Route(analytical=True, reason="custom_date")
    if analytical:
        return Route(analytical=True, reason="analytical")
    # a period word without a recognisable period (e.g. a mis-heard "বত মাসে") must never silently become "today"
    if not periods and re.search(r"মাস|সপ্তাহ|দিন|বছর|তারিখ|month|week|day|year|date", q, re.I) and not (
            context.get("tool") and re.search(_COMPARE, q, re.I)):
        return Route(analytical=True, reason="unclear_period")

    tool, cmetric = None, None
    hits = []
    for pat, t, cm in _M:
        if re.search(pat, q, re.I):
            hits.append((t, cm))
    if hits:
        tool, cmetric = hits[0]
    # two different questions joined ("... আর ...", "... and ...") → let the LLM call both tools
    if len({h[0] for h in hits}) >= 2 and re.search(r"\sআর\s|\sএবং\s|\sও\s|\band\b|\balso\b|,\s*(?:কোন|কত|which|what|how)", q, re.I):
        primary = {"get_net_sales", "get_total_revenue", "get_payment_summary", "get_order_summary", "get_total_expenses", "get_net_profit",
                   "get_top_selling_items", "get_low_selling_items", "get_table_status", "get_low_stock_items", "get_customer_summary"}
        if len({h[0] for h in hits} & primary) >= 2:
            return Route(analytical=True, reason="multi_intent")
    is_compare = bool(re.search(_COMPARE, q, re.I))

    # follow-up with no metric: reuse the previous tool (or compare its last two periods)
    if tool is None and context.get("tool"):
        last_tool, last_args = context["tool"], dict(context.get("args") or {})
        if is_compare:
            hist = context.get("periods") or []
            metric = context.get("metric") or COMPARE_TOOLS.get(last_tool)
            if metric and (len(periods) >= 2 or len(hist) >= 2 or periods):
                pa, pb = (periods + hist)[:2] if len(periods) < 2 else periods[:2]
                if pa == pb:
                    pb = PREVIOUS.get(pa, "yesterday")
                if _CHRONO.get(pa, 0) > _CHRONO.get(pb, 0):  # newer period first: "today vs yesterday"
                    pa, pb = pb, pa
                return Route("compare_periods", {"metric": metric, "period_a": pa, "period_b": pb}, reason="followup_compare")
        if periods and last_tool not in PERIOD_TOOLS_SKIP and (re.search(_FOLLOWUP, q, re.I) or len(q) < 40):
            if last_tool == "compare_periods":
                return Route("compare_periods", {**last_args, "period_a": periods[0], "period_b": periods[1] if len(periods) > 1 else PREVIOUS.get(periods[0], "yesterday")},
                             reason="followup_compare_period")
            last_args["period"] = periods[0]
            last_args.pop("start_date", None)
            last_args.pop("end_date", None)
            return Route(last_tool, last_args, reason="followup_period")
        return Route(reason="no_match")
    if tool is None:
        return Route(reason="no_match")

    if is_compare and (cmetric or COMPARE_TOOLS.get(tool)) and tool != "compare_branch_performance":
        metric = cmetric or COMPARE_TOOLS[tool]
        if len(periods) >= 2:
            a, b = periods[0], periods[1]
            # "গতকালের তুলনায় আজকের বিক্রি" → the period attached to তুলনায়/than is the baseline
            m = re.search(r"(গতকাল|গত\s*কাল|yesterday|গত\s*সপ্তাহ|last\s*week|গত\s*মাস|last\s*month)\S*\s*(?:তুলনায়|থেকে|চেয়ে)", q, re.I)
            if m or re.search(r"(?:than|vs\.?|versus|compared\s*(?:to|with))\s*(?:yesterday|last)", q, re.I):
                base = _periods(m.group(1))[0] if m else [p for p in periods if p in ("yesterday", "last_week", "last_month")][0]
                a, b = next((p for p in periods if p != base), PREVIOUS.get(base, "today")), base
        else:
            a = periods[0] if periods else "today"
            b = PREVIOUS.get(a, "yesterday")
            if a == b:
                return Route(analytical=True, reason="compare_same_period")
        return Route("compare_periods", {"metric": metric, "period_a": a, "period_b": b}, reason="compare")

    args: dict = {}
    if tool not in PERIOD_TOOLS_SKIP:
        args["period"] = periods[0] if periods else ("this_month" if tool in ("get_expense_breakdown", "get_purchase_summary", "get_staff_performance")
                                                     else "today")
    if tool in ("get_top_selling_items", "get_low_selling_items"):
        m = _LIMIT.search(q)
        if m:
            args["limit"] = max(1, min(20, int(m.group(1) or m.group(2))))
    if tool == "get_inventory_summary":
        m = re.search(r"([a-z][a-z ]{2,30}|[ঀ-৿]{2,20})\s*(?:কতটুকু|কত\s*(?:কেজি|লিটার|আছে)|how\s*much|stock\s*of)", q)
        if m and not re.search(r"স্টক|stock|কাঁচামাল", m.group(1)):
            args["search"] = m.group(1).strip()
    if len(periods) >= 2 and not is_compare:
        return Route(analytical=True, reason="multi_period")
    return Route(tool, args, reason="match")


def remember(context: dict | None, tool: str, args: dict) -> dict:
    """Next follow-up context: last tool/args and the last two distinct periods. No figures are stored."""
    ctx = dict(context or {})
    hist = list(ctx.get("periods") or [])
    for p in ([args.get("period_a"), args.get("period_b")] if tool == "compare_periods" else [args.get("period")]):
        if p and p != "custom":
            if p in hist:
                hist.remove(p)
            hist.insert(0, p)
    metric = args.get("metric") if tool == "compare_periods" else COMPARE_TOOLS.get(tool, ctx.get("metric"))
    return {"tool": tool, "args": {k: v for k, v in args.items() if k not in ("start_date", "end_date")}, "periods": hist[:2], "metric": metric}
