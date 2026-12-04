"""Deterministic answer templates (Bangla / English) filled ONLY with verified tool values.

These are the primary answer path for financial figures. The LLM may phrase an answer instead, but its text is
validated against the same data (validate.py) and replaced by these templates if any number does not match.
"""
import re

from .lang import day_text, hour_label, money, num, pct_text, time_text

MSG = {
    "missing": ("দুঃখিত, এই তথ্যটি বর্তমানে আপনার রেস্টুরেন্টের ডেটাবেজে পাওয়া যাচ্ছে না।",
                "Sorry, this information is not currently available in your restaurant's database."),
    "incomplete": ("বর্তমান ডেটাবেজে এই হিসাবের জন্য প্রয়োজনীয় সব তথ্য নেই। তাই সঠিক ফলাফল দেওয়া সম্ভব হচ্ছে না।",
                   "The database does not have all the records needed for this calculation, so an accurate result cannot be given."),
    "denied": ("এই তথ্যটি দেখার জন্য আপনার প্রয়োজনীয় অনুমতি নেই।", "You do not have permission to view this information."),
    "error": ("বর্তমানে ডেটাবেজ থেকে তথ্য সংগ্রহ করা যাচ্ছে না। অনুগ্রহ করে আবার চেষ্টা করুন।",
              "Data cannot be retrieved from the database right now. Please try again."),
    "invalid": ("প্রশ্নটি ঠিক বুঝতে পারিনি। অনুগ্রহ করে মেট্রিক ও সময় (যেমন: আজকের বিক্রি) উল্লেখ করে আবার জিজ্ঞেস করুন।",
                "I couldn't interpret that request. Please ask again naming the metric and period (e.g. today's sales)."),
    "ai_down": ("এই মুহূর্তে AI সেবা পাওয়া যাচ্ছে না। নিচের প্রস্তাবিত প্রশ্নগুলো এখনও সরাসরি ডেটাবেজ থেকে উত্তর দিতে পারে।",
                "The AI service is unavailable right now. The suggested questions below can still be answered directly from your database."),
    "off_topic": ("আমি শুধু আপনার রেস্টুরেন্টের ব্যবসার তথ্য (বিক্রি, অর্ডার, খরচ, লাভ, টেবিল, স্টক, গ্রাহক, কর্মী) নিয়ে সাহায্য করতে পারি।",
                  "I can only help with your restaurant's business data: sales, orders, expenses, profit, tables, stock, customers and staff."),
}

METHOD = {"CASH": ("ক্যাশ", "Cash"), "BKASH": ("বিকাশ", "bKash"), "NAGAD": ("নগদ", "Nagad"), "CARD": ("কার্ড", "Card"),
          "BANGLA_QR": ("বাংলা QR", "Bangla QR"), "AGGREGATOR": ("ফুড অ্যাপ", "Food apps"), "ROCKET": ("রকেট", "Rocket")}
CHANNEL = {"DINE_IN": ("ডাইন-ইন", "Dine-in"), "POS": ("ডাইন-ইন (POS)", "Dine-in (POS)"), "QR": ("QR অর্ডার", "QR orders"),
           "TAKEAWAY": ("টেকঅ্যাওয়ে", "Takeaway"), "DELIVERY": ("ডেলিভারি", "Delivery")}
STATUS = {"CLOSED": ("সম্পন্ন", "completed"), "CANCELLED": ("বাতিল", "cancelled"), "PLACED": ("নতুন", "placed"),
          "IN_PROGRESS": ("রান্না চলছে", "cooking"), "PARTIALLY_READY": ("আংশিক প্রস্তুত", "partly ready"), "READY": ("প্রস্তুত", "ready"),
          "SERVED": ("পরিবেশিত", "served"), "REQUESTED": ("অনুরোধ", "requested"), "CONFIRMED": ("নিশ্চিত", "confirmed"),
          "SEATED": ("বসানো হয়েছে", "seated"), "NO_SHOW": ("আসেননি", "no-show")}
METRIC_NAME = {"net_sales": ("নেট বিক্রি", "net sales"), "revenue": ("রেভিনিউ", "revenue"), "collected": ("পেমেন্ট সংগ্রহ", "payments collected"),
               "orders": ("অর্ডার", "orders"), "invoices": ("বিল", "bills"), "expenses": ("খরচ", "expenses"),
               "gross_profit": ("গ্রস প্রফিট", "gross profit"), "net_profit": ("নিট লাভ", "net profit"),
               "average_order_value": ("গড় বিল", "average bill"), "items_sold": ("বিক্রিত আইটেম", "items sold"),
               "item_sales_value": ("আইটেম বিক্রির মূল্য", "item sales value")}

_NOTES = [
    (r"(\d+) orders are still open and not yet billed; they are not included\.", "{0}টি অর্ডার এখনো বিল হয়নি, তাই এই হিসাবে ধরা হয়নি।"),
    (r"(\d+) bills have no recipe cost recorded, so COGS is understated\.", "{0}টি বিলে রেসিপি খরচ নেই, তাই খাবারের খরচ কম দেখাচ্ছে।"),
    (r"(\d+) expenses are (?:still )?awaiting approval and are not counted\.", "{0}টি খরচ এখনো অনুমোদনের অপেক্ষায়, তাই ধরা হয়নি।"),
    (r"No approved expenses are recorded for this period, so net profit may be overstated\.",
     "এই সময়ের কোনো অনুমোদিত খরচ রেকর্ড নেই, তাই নিট লাভ বেশি দেখাতে পারে।"),
    (r"Cash drawer payouts are not included to avoid double counting with expenses\.", "দ্বৈত হিসাব এড়াতে ক্যাশ ড্রয়ারের পেআউট ধরা হয়নি।"),
    (r"Only one branch is available, so there is nothing to compare\.", "আপনার একটিমাত্র শাখা, তাই তুলনা করার কিছু নেই।"),
    (r"The comparison period has no value, so a % change cannot be calculated\.", "তুলনার সময়ের মান শূন্য, তাই শতাংশ পরিবর্তন হিসাব করা যায়নি।"),
    (r"No ingredients are set up in inventory\.", "ইনভেন্টরিতে কোনো কাঁচামাল যোগ করা হয়নি।"),
    (r"No stock movements have been recorded yet, so stock levels are unknown\.", "এখনো কোনো স্টক এন্ট্রি হয়নি, তাই স্টকের পরিমাণ জানা নেই।"),
    (r"(\d+) ingredients have no stock movements recorded and are excluded\.", "{0}টি কাঁচামালের কোনো স্টক এন্ট্রি নেই, তাই বাদ দেওয়া হয়েছে।"),
    (r"No wastage was recorded for this period\.", "এই সময়ে কোনো অপচয় রেকর্ড হয়নি।"),
    (r"No tables are set up\.", "কোনো টেবিল সেটআপ করা হয়নি।"),
    (r"Bills without a linked customer cannot be attributed\.", "যেসব বিলে গ্রাহক যুক্ত নেই, সেগুলো কোনো গ্রাহকের নামে ধরা যায়নি।"),
]


def note_text(note: str, lang: str) -> str:
    if lang != "bn":
        return note
    for pat, bn in _NOTES:
        m = re.fullmatch(pat, note)
        if m:
            return bn.format(*(num(int(g), "bn") for g in m.groups()))
    return note


class _R:
    """Answer being assembled: text sentences, metric cards, optional table and chart."""

    def __init__(self, lang):
        self.lang, self.parts, self.cards, self.table, self.chart = lang, [], [], None, None

    def t(self, bn, en):
        return bn if self.lang == "bn" else en

    def say(self, bn, en):
        self.parts.append(self.t(bn, en))

    def card(self, bn, en, value, hint=None):
        self.cards.append({"label": self.t(bn, en), "value": value, **({"hint": hint} if hint else {})})


def _pl(env, lang):
    p = env.get("period")
    if not p:
        return "এখন" if lang == "bn" else "right now"
    if p["key"] == "custom":
        a, b = p["start_date"], p["end_date"]
        if a == b:
            return day_text(a, lang)
        return f"{day_text(a, lang)} – {day_text(b, lang)}" + (" পর্যন্ত" if lang == "bn" else "")
    return p["label_bn"] if lang == "bn" else p["label_en"]


def _cap(s: str) -> str:
    return s[:1].upper() + s[1:] if s else s


def render(env: dict, lang: str = "bn") -> dict:
    """Return {"text", "cards", "table", "chart", "status"} for one tool envelope."""
    st = env.get("status")
    r = _R(lang)
    if st in ("denied", "error", "invalid", "missing"):
        r.say(*MSG[st])
        if st == "missing":
            for n in env.get("notes") or []:
                r.parts.append(note_text(n, lang))
        return _done(r, st)
    if st == "unsupported":
        notes = env.get("notes") or []
        r.parts.extend(note_text(n, lang) for n in notes) if notes else r.say(*MSG["missing"])
        return _done(r, st)
    fn = _RENDER.get(env["tool"])
    if fn is None:
        r.say(*MSG["missing"])
        return _done(r, "missing")
    fn(r, env, env.get("data") or {}, _pl(env, lang), lang)
    if st == "partial":
        r.parts.insert(0, r.t("আংশিক হিসাব:", "Partial figure:"))
    for n in env.get("notes") or []:
        t = note_text(n, lang)
        if t not in " ".join(r.parts):
            r.parts.append(t)
    return _done(r, st)


def _done(r: _R, status: str) -> dict:
    return {"text": " ".join(p for p in r.parts if p).strip(), "cards": r.cards, "table": r.table, "chart": r.chart, "status": status}


def _m(v, lang):
    return money(v, lang)


# ---------------------------------------------------------------- renderers

def _sales_common(r, d, lang):
    if d.get("unbilled_orders"):
        r.say(f"এছাড়া {num(d['unbilled_orders'], lang)}টি অর্ডার ({_m(d['unbilled_paisa'], lang)}) এখনো বিল হয়নি, তাই এই হিসাবে ধরা হয়নি।",
              f"Another {d['unbilled_orders']} open orders ({_m(d['unbilled_paisa'], lang)}) are not billed yet and are not included.")


def r_net_sales(r, env, d, P, lang):
    so_far = r.t(" এখন পর্যন্ত", " so far") if (env.get("period") or {}).get("in_progress") else ""
    if not d.get("invoices"):
        r.say(f"{P}{so_far} কোনো বিল সম্পন্ন হয়নি, তাই রেকর্ড করা বিক্রি {_m(0, lang)}।",
              f"No bills have been completed {P}{so_far}, so recorded sales are {_m(0, lang)}.")
    else:
        r.say(f"{P}{so_far} নেট বিক্রি {_m(d['net_sales_paisa'], lang)}, মোট {num(d['invoices'], lang)}টি বিল থেকে।",
              f"Net sales {P}{so_far} are {_m(d['net_sales_paisa'], lang)} from {d['invoices']} bills.")
        if d.get("discount_paisa"):
            r.say(f"ডিসকাউন্টের আগে বিক্রি ছিল {_m(d['gross_sales_paisa'], lang)}।",
                  f"Before discounts, sales were {_m(d['gross_sales_paisa'], lang)}.")
    r.card("নেট বিক্রি", "Net sales", _m(d.get("net_sales_paisa"), lang))
    r.card("বিল", "Bills", num(d.get("invoices"), lang))
    r.card("পেমেন্ট সংগ্রহ", "Collected", _m(d.get("collected_paisa"), lang))
    _sales_common(r, d, lang)


def r_revenue(r, env, d, P, lang):
    if not d.get("invoices"):
        return r_net_sales(r, env, d, P, lang)
    r.say(f"{P} রেভিনিউ {_m(d['revenue_paisa'], lang)} (নেট বিক্রি {_m(d['net_sales_paisa'], lang)} + সার্ভিস চার্জ "
          f"{_m(d['service_charge_paisa'], lang)}; ভ্যাট বাদে)। ভ্যাটসহ মোট বিল {_m(d['billed_total_paisa'], lang)}, "
          f"আর পেমেন্ট সংগ্রহ হয়েছে {_m(d['collected_paisa'], lang)}।",
          f"Revenue {P} is {_m(d['revenue_paisa'], lang)} (net sales {_m(d['net_sales_paisa'], lang)} + service charge "
          f"{_m(d['service_charge_paisa'], lang)}, excluding VAT). Billed total including VAT is {_m(d['billed_total_paisa'], lang)} "
          f"and payments collected are {_m(d['collected_paisa'], lang)}.")
    r.card("রেভিনিউ", "Revenue", _m(d["revenue_paisa"], lang))
    r.card("ভ্যাট", "VAT", _m(d["vat_paisa"], lang))
    r.card("পেমেন্ট সংগ্রহ", "Collected", _m(d["collected_paisa"], lang))
    _sales_common(r, d, lang)


def r_cogs(r, env, d, P, lang):
    if not d.get("invoices"):
        return r_net_sales(r, env, d, P, lang)
    r.say(f"{P} বিক্রিত খাবারের খরচ (COGS) {_m(d['cogs_paisa'], lang)}, যা রেভিনিউর {pct_text(d['food_cost_pct'], lang)}।",
          f"Cost of goods sold {P} is {_m(d['cogs_paisa'], lang)}, {pct_text(d['food_cost_pct'], lang)} of revenue.")
    r.card("খাবারের খরচ", "COGS", _m(d["cogs_paisa"], lang))
    r.card("ফুড কস্ট", "Food cost", pct_text(d["food_cost_pct"], lang))


def r_gross(r, env, d, P, lang):
    if not d.get("invoices"):
        return r_net_sales(r, env, d, P, lang)
    r.say(f"{P} গ্রস প্রফিট {_m(d['gross_profit_paisa'], lang)} (রেভিনিউ {_m(d['revenue_paisa'], lang)} − খাবারের খরচ {_m(d['cogs_paisa'], lang)})।",
          f"Gross profit {P} is {_m(d['gross_profit_paisa'], lang)} (revenue {_m(d['revenue_paisa'], lang)} − COGS {_m(d['cogs_paisa'], lang)}).")
    r.card("গ্রস প্রফিট", "Gross profit", _m(d["gross_profit_paisa"], lang))
    r.card("রেভিনিউ", "Revenue", _m(d["revenue_paisa"], lang))
    r.card("খাবারের খরচ", "COGS", _m(d["cogs_paisa"], lang))


def r_discount(r, env, d, P, lang):
    if not d.get("invoices"):
        return r_net_sales(r, env, d, P, lang)
    r.say(f"{P} মোট ডিসকাউন্ট দেওয়া হয়েছে {_m(d['discount_paisa'], lang)}, যা মোট বিক্রির {pct_text(d['discount_pct'], lang)}।",
          f"Discounts given {P} total {_m(d['discount_paisa'], lang)}, {pct_text(d['discount_pct'], lang)} of gross sales.")
    r.card("ডিসকাউন্ট", "Discounts", _m(d["discount_paisa"], lang))
    r.card("ডিসকাউন্ট হার", "Discount rate", pct_text(d["discount_pct"], lang))


def r_aov(r, env, d, P, lang):
    if not d.get("invoices"):
        return r_net_sales(r, env, d, P, lang)
    r.say(f"{P} গড় বিলের পরিমাণ {_m(d['average_order_value_paisa'], lang)} ({num(d['invoices'], lang)}টি বিল)।",
          f"The average bill {P} is {_m(d['average_order_value_paisa'], lang)} across {d['invoices']} bills.")
    r.card("গড় বিল", "Average bill", _m(d["average_order_value_paisa"], lang))
    r.card("বিল", "Bills", num(d["invoices"], lang))


def r_net_profit(r, env, d, P, lang):
    if not d.get("invoices") and not d.get("expense_entries"):
        r.say(f"{P} কোনো বিক্রি বা অনুমোদিত খরচ রেকর্ড হয়নি, তাই লাভের হিসাব করার মতো তথ্য নেই।",
              f"No sales or approved expenses are recorded {P}, so there is nothing to calculate profit from.")
        return
    word = r.t("লাভ", "profit") if d["net_profit_paisa"] >= 0 else r.t("লোকসান", "loss")
    r.say(f"{P} নিট {word} {_m(abs(d['net_profit_paisa']), lang)}। হিসাব: রেভিনিউ {_m(d['revenue_paisa'], lang)} − খাবারের খরচ "
          f"{_m(d['cogs_paisa'], lang)} − অনুমোদিত খরচ {_m(d['expenses_paisa'], lang)}।",
          f"Net {word} {P} is {_m(abs(d['net_profit_paisa']), lang)}: revenue {_m(d['revenue_paisa'], lang)} − COGS "
          f"{_m(d['cogs_paisa'], lang)} − approved expenses {_m(d['expenses_paisa'], lang)}.")
    r.card("নিট লাভ", "Net profit", _m(d["net_profit_paisa"], lang))
    r.card("গ্রস প্রফিট", "Gross profit", _m(d["gross_profit_paisa"], lang))
    r.card("খরচ", "Expenses", _m(d["expenses_paisa"], lang))


def r_summary(r, env, d, P, lang):
    if not d.get("orders") and not d.get("invoices"):
        r.say(f"{P} এখনো কোনো অর্ডার বা বিল রেকর্ড হয়নি।", f"No orders or bills are recorded {P} yet.")
        return
    r.say(f"{P} {num(d['orders'], lang)}টি অর্ডার, {num(d['invoices'], lang)}টি বিল। নেট বিক্রি {_m(d['net_sales_paisa'], lang)}, "
          f"পেমেন্ট সংগ্রহ {_m(d['collected_paisa'], lang)}।",
          f"{_cap(P)}: {d['orders']} orders and {d['invoices']} bills. Net sales {_m(d['net_sales_paisa'], lang)}, "
          f"collected {_m(d['collected_paisa'], lang)}.")
    r.say(f"অনুমোদিত খরচ {_m(d['expenses_paisa'], lang)}, গ্রস প্রফিট {_m(d['gross_profit_paisa'], lang)}, নিট লাভ {_m(d['net_profit_paisa'], lang)}।",
          f"Approved expenses {_m(d['expenses_paisa'], lang)}, gross profit {_m(d['gross_profit_paisa'], lang)}, "
          f"net profit {_m(d['net_profit_paisa'], lang)}.")
    r.card("অর্ডার", "Orders", num(d["orders"], lang))
    r.card("নেট বিক্রি", "Net sales", _m(d["net_sales_paisa"], lang))
    r.card("খরচ", "Expenses", _m(d["expenses_paisa"], lang))
    r.card("নিট লাভ", "Net profit", _m(d["net_profit_paisa"], lang))
    _sales_common(r, d, lang)


def r_expenses(r, env, d, P, lang):
    if not d.get("expense_entries"):
        r.say(f"{P} কোনো অনুমোদিত খরচ রেকর্ড হয়নি।", f"No approved expenses are recorded {P}.")
    else:
        r.say(f"{P} অনুমোদিত খরচ {_m(d['expenses_paisa'], lang)} ({num(d['expense_entries'], lang)}টি এন্ট্রি)।",
              f"Approved expenses {P} total {_m(d['expenses_paisa'], lang)} ({d['expense_entries']} entries).")
    if d.get("pending_expense_entries"):
        r.say(f"আরও {_m(d['pending_expenses_paisa'], lang)} ({num(d['pending_expense_entries'], lang)}টি) অনুমোদনের অপেক্ষায়, যা ধরা হয়নি।",
              f"Another {_m(d['pending_expenses_paisa'], lang)} ({d['pending_expense_entries']}) awaits approval and is not counted.")
    r.card("অনুমোদিত খরচ", "Approved expenses", _m(d.get("expenses_paisa"), lang))
    r.card("অপেক্ষমাণ", "Pending approval", _m(d.get("pending_expenses_paisa"), lang))


def r_expense_breakdown(r, env, d, P, lang):
    rows = d.get("by_category") or []
    if not rows:
        r.say(f"{P} কোনো অনুমোদিত খরচ রেকর্ড হয়নি।", f"No approved expenses are recorded {P}.")
        return
    top = ", ".join(f"{x['category']} {_m(x['amount_paisa'], lang)}" for x in rows[:3])
    r.say(f"{P} মোট খরচ {_m(d['expenses_paisa'], lang)}। সবচেয়ে বেশি: {top}।",
          f"Expenses {P} total {_m(d['expenses_paisa'], lang)}. Largest: {top}.")
    r.table = {"columns": [r.t("খাত", "Head"), r.t("পরিমাণ", "Amount")], "rows": [[x["category"], _m(x["amount_paisa"], lang)] for x in rows]}
    r.chart = {"type": "bar", "unit": "BDT", "points": [{"label": x["category"], "value": x["amount_paisa"] / 100} for x in rows[:8]]}


def r_payments(r, env, d, P, lang):
    rows = d.get("by_method") or []
    if not rows:
        r.say(f"{P} কোনো পেমেন্ট আসেনি।", f"No payments were received {P}.")
        return
    lst = ", ".join(f"{METHOD.get(x['method'], (x['method'],) * 2)[0 if lang == 'bn' else 1]} {_m(x['amount_paisa'], lang)}" for x in rows)
    r.say(f"{P} মোট পেমেন্ট এসেছে {_m(d['collected_paisa'], lang)} ({num(d['payments'], lang)}টি): {lst}।",
          f"Payments received {P}: {_m(d['collected_paisa'], lang)} in total ({d['payments']}): {lst}.")
    r.table = {"columns": [r.t("মাধ্যম", "Method"), r.t("পরিমাণ", "Amount"), r.t("সংখ্যা", "Count")],
               "rows": [[METHOD.get(x["method"], (x["method"],) * 2)[0 if lang == "bn" else 1], _m(x["amount_paisa"], lang), num(x["payments"], lang)] for x in rows]}
    r.card("পেমেন্ট সংগ্রহ", "Collected", _m(d["collected_paisa"], lang))


def r_cash_flow(r, env, d, P, lang):
    r.say(f"{P} টাকা এসেছে {_m(d['inflow_paisa'], lang)}, গেছে {_m(d['outflow_paisa'], lang)} (খরচ {_m(d['expense_outflow_paisa'], lang)} + "
          f"পরিশোধিত কেনাকাটা {_m(d['purchase_outflow_paisa'], lang)})। নিট ক্যাশ ফ্লো {_m(d['net_cash_flow_paisa'], lang)}।",
          f"{_cap(P)}: cash in {_m(d['inflow_paisa'], lang)}, cash out {_m(d['outflow_paisa'], lang)} (expenses "
          f"{_m(d['expense_outflow_paisa'], lang)} + paid purchases {_m(d['purchase_outflow_paisa'], lang)}). Net cash flow {_m(d['net_cash_flow_paisa'], lang)}.")
    r.card("টাকা এসেছে", "Cash in", _m(d["inflow_paisa"], lang))
    r.card("টাকা গেছে", "Cash out", _m(d["outflow_paisa"], lang))
    r.card("নিট", "Net", _m(d["net_cash_flow_paisa"], lang))


def r_outstanding(r, env, d, P, lang):
    if d["unpaid_invoices"]:
        r.say(f"এই মুহূর্তে {num(d['unpaid_invoices'], lang)}টি বিলে মোট {_m(d['unpaid_invoice_paisa'], lang)} বকেয়া।",
              f"{d['unpaid_invoices']} bills currently have {_m(d['unpaid_invoice_paisa'], lang)} unpaid.")
    else:
        r.say("কোনো সম্পন্ন বিলে বকেয়া নেই।", "No finalized bill has an unpaid balance.")
    if d["open_orders"]:
        r.say(f"এছাড়া {num(d['open_orders'], lang)}টি খোলা অর্ডারের ({_m(d['open_order_paisa'], lang)}) বিল এখনো হয়নি।",
              f"{d['open_orders']} open orders ({_m(d['open_order_paisa'], lang)}) are not billed yet.")
    r.card("বকেয়া বিল", "Unpaid bills", _m(d["unpaid_invoice_paisa"], lang))
    r.card("খোলা অর্ডার", "Open orders", _m(d["open_order_paisa"], lang))


def r_hourly(r, env, d, P, lang):
    rows = d.get("rows") or []
    if not rows:
        r.say(f"{P} কোনো বিক্রি রেকর্ড হয়নি।", f"No sales are recorded {P}.")
        return
    best = max(rows, key=lambda x: x["value"])
    r.say(f"{P} সবচেয়ে বেশি বিক্রি হয়েছে {hour_label(best['key'], lang)}-এর ঘণ্টায় ({_m(best['value'], lang)})।",
          f"The busiest hour {P} was {hour_label(best['key'], lang)} with {_m(best['value'], lang)} in net sales.")
    r.chart = {"type": "bar", "unit": "BDT", "points": [{"label": hour_label(x["key"], lang), "value": x["value"] / 100} for x in rows]}


def r_category(r, env, d, P, lang):
    rows = d.get("rows") or []
    if not rows:
        r.say(f"{P} কোনো আইটেম বিক্রি হয়নি।", f"No items were sold {P}.")
        return
    b = rows[0]
    r.say(f"{P} সবচেয়ে বেশি বিক্রি {b['category']} ক্যাটাগরিতে: {_m(b['sales_value_paisa'], lang)} ({num(b['qty_sold'], lang)}টি আইটেম)।",
          f"The top category {P} was {b['category']}: {_m(b['sales_value_paisa'], lang)} ({b['qty_sold']} items).")
    r.table = {"columns": [r.t("ক্যাটাগরি", "Category"), r.t("বিক্রি", "Sales"), r.t("পরিমাণ", "Qty")],
               "rows": [[x["category"], _m(x["sales_value_paisa"], lang), num(x["qty_sold"], lang)] for x in rows]}
    r.chart = {"type": "bar", "unit": "BDT", "points": [{"label": x["category"], "value": x["sales_value_paisa"] / 100} for x in rows]}


def r_channel(r, env, d, P, lang):
    rows = d.get("rows") or []
    if not rows:
        r.say(f"{P} কোনো বিক্রি রেকর্ড হয়নি।", f"No sales are recorded {P}.")
        return
    lst = ", ".join(f"{CHANNEL.get(x['channel'], (x['channel'],) * 2)[0 if lang == 'bn' else 1]} {_m(x['net_sales_paisa'], lang)}" for x in rows)
    r.say(f"{P} চ্যানেল অনুযায়ী নেট বিক্রি: {lst}।", f"Net sales by channel {P}: {lst}.")
    r.table = {"columns": [r.t("চ্যানেল", "Channel"), r.t("নেট বিক্রি", "Net sales"), r.t("বিল", "Bills")],
               "rows": [[CHANNEL.get(x["channel"], (x["channel"],) * 2)[0 if lang == "bn" else 1], _m(x["net_sales_paisa"], lang), num(x["invoices"], lang)] for x in rows]}


def r_compare(r, env, d, P, lang):
    m = d["metric"]
    name = METRIC_NAME.get(m, (m, m))[0 if lang == "bn" else 1]
    money_ = "a_paisa" in d
    k = "paisa" if money_ else "count"
    fmt = (lambda v: _m(v, lang)) if money_ else (lambda v: num(v, lang))
    pa, pb = d["period_a"], d["period_b"]
    la = pa["label_bn"] if lang == "bn" else pa["label_en"]
    lb = pb["label_bn"] if lang == "bn" else pb["label_en"]
    va, vb, diff = d[f"a_{k}"], d[f"b_{k}"], d[f"difference_{k}"]
    if diff is None:
        r.say(*MSG["missing"])
        return
    so_far = r.t(" (এখন পর্যন্ত)", " (so far)") if pa.get("in_progress") else ""
    if diff == 0:
        r.say(f"{la}{so_far} {name} {fmt(va)}, {lb}ও ঠিক একই ছিল।", f"{_cap(name)} {la}{so_far} is {fmt(va)}, exactly the same as {lb}.")
    else:
        up = diff > 0
        ch = f" ({pct_text(d['change_pct'].lstrip('-'), lang)})" if d.get("change_pct") else ""
        r.say(f"{la}{so_far} {name} {fmt(va)}, {lb} ছিল {fmt(vb)}। অর্থাৎ {fmt(abs(diff))}{ch} {'বেশি' if up else 'কম'}।",
              f"{_cap(name)} {la}{so_far} is {fmt(va)} versus {fmt(vb)} {lb}: {fmt(abs(diff))}{ch} {'higher' if up else 'lower'}.")
    r.card(_cap(la), _cap(la), fmt(va))
    r.card(_cap(lb), _cap(lb), fmt(vb))
    r.card("পার্থক্য", "Difference", fmt(diff))


def r_branches(r, env, d, P, lang):
    rows = d.get("rows") or []
    lst = ", ".join(f"{x['branch']} {_m(x['net_sales_paisa'], lang)}" for x in rows)
    r.say(f"{P} শাখাভিত্তিক নেট বিক্রি: {lst}।", f"Net sales by branch {P}: {lst}.")
    r.table = {"columns": [r.t("শাখা", "Branch"), r.t("নেট বিক্রি", "Net sales"), r.t("বিল", "Bills")],
               "rows": [[x["branch"], _m(x["net_sales_paisa"], lang), num(x["invoices"], lang)] for x in rows]}


def r_query(r, env, d, P, lang):
    m, unit = d["metric"], d["unit"]
    name = METRIC_NAME.get(m, (m, m))[0 if lang == "bn" else 1]
    fmt = (lambda v: _m(v, lang)) if unit == "paisa" else (lambda v: num(v, lang))
    g = d["group_by"]

    def key(k):
        if g == "hour":
            return hour_label(int(k), lang)
        if g == "day":
            return day_text(k, lang)
        if g == "weekday":
            return [r.t(*x) for x in [("সোম", "Mon"), ("মঙ্গল", "Tue"), ("বুধ", "Wed"), ("বৃহস্পতি", "Thu"), ("শুক্র", "Fri"), ("শনি", "Sat"), ("রবি", "Sun")]][int(k) - 1]
        if g == "channel":
            return CHANNEL.get(k, (k, k))[0 if lang == "bn" else 1]
        if g == "payment_method":
            return METHOD.get(k, (k, k))[0 if lang == "bn" else 1]
        if g == "order_status":
            return STATUS.get(k, (k, k))[0 if lang == "bn" else 1]
        return str(k)

    r.say(f"{P} মোট {name}: {fmt(d['value'])}।", f"Total {name} {P}: {fmt(d['value'])}.")
    if d["rows"]:
        r.table = {"columns": [r.t("বিভাগ", "Group"), _cap(name)], "rows": [[key(x["key"]), fmt(x["value"])] for x in d["rows"]]}
        r.chart = {"type": "bar", "unit": "BDT" if unit == "paisa" else "count",
                   "points": [{"label": key(x["key"]), "value": x["value"] / 100 if unit == "paisa" else x["value"]} for x in d["rows"]]}


def r_orders(r, env, d, P, lang):
    if not d.get("orders"):
        r.say(f"{P} এখনো কোনো অর্ডার আসেনি।", f"No orders have been placed {P} yet.")
        return
    r.say(f"{P} মোট অর্ডার {num(d['orders'], lang)}টি: সম্পন্ন {num(d['completed_orders'], lang)}টি, বাতিল {num(d['cancelled_orders'], lang)}টি, "
          f"চলমান {num(d['open_orders'], lang)}টি।",
          f"{_cap(P)}: {d['orders']} orders: {d['completed_orders']} completed, {d['cancelled_orders']} cancelled, {d['open_orders']} still open.")
    ch = ", ".join(f"{CHANNEL.get(x['channel'], (x['channel'],) * 2)[0 if lang == 'bn' else 1]} {num(x['orders'], lang)}টি" if lang == "bn"
                   else f"{CHANNEL.get(x['channel'], (x['channel'],) * 2)[1]} {x['orders']}" for x in d["by_channel"])
    r.say(f"চ্যানেল: {ch}।", f"By channel: {ch}.")
    if d.get("cancelled_items"):
        r.say(f"বাতিল আইটেম: {num(d['cancelled_items'], lang)}টি।", f"Cancelled items: {d['cancelled_items']}.")
    r.card("অর্ডার", "Orders", num(d["orders"], lang))
    r.card("সম্পন্ন", "Completed", num(d["completed_orders"], lang))
    r.card("চলমান", "Open", num(d["open_orders"], lang))


def _items(r, env, d, P, lang, low):
    rows = d.get("rows") or []
    if not rows:
        r.say(f"{P} কোনো আইটেম বিক্রি হয়নি।", f"No items were sold {P}.")
        return

    def nm(x):
        return (x.get("item_bn") or x["item"]) if lang == "bn" else x["item"]

    def q(x):
        return r.t(f"{num(x['qty_sold'], lang)}টি", f"{x['qty_sold']} sold") if x["qty_sold"] else r.t("একটিও বিক্রি হয়নি", "none sold")

    first, rest = rows[0], rows[1:4]
    more = ", ".join(f"{nm(x)} ({q(x)})" for x in rest)
    if low:
        r.say(f"{P} সবচেয়ে কম বিক্রি হয়েছে {nm(first)} ({q(first)})।" + (f" এরপর {more}।" if more else ""),
              f"The slowest seller {P} was {nm(first)} ({q(first)})." + (f" Then {more}." if more else ""))
    else:
        r.say(f"{P} সবচেয়ে বেশি বিক্রি হয়েছে {nm(first)} ({q(first)})।" + (f" এরপর {more}।" if more else ""),
              f"The best seller {P} was {nm(first)} ({q(first)})." + (f" Then {more}." if more else ""))
    cols = [r.t("খাবার", "Dish"), r.t("বিক্রি (সংখ্যা)", "Qty")]
    has_v = "sales_value_paisa" in first
    if has_v:
        cols.append(r.t("মূল্য", "Value"))
    r.table = {"columns": cols, "rows": [[nm(x), num(x["qty_sold"], lang)] + ([_m(x["sales_value_paisa"], lang)] if has_v else []) for x in rows]}


def r_stock(r, env, d, P, lang):
    rows = d.get("rows") or []
    tool = env["tool"]
    if tool == "get_inventory_valuation":
        r.say(f"বর্তমান স্টকের মূল্য {_m(d['stock_value_paisa'], lang)} ({num(d['ingredients_tracked'], lang)}টি কাঁচামাল, ক্রয়মূল্যে)।",
              f"Current stock is worth {_m(d['stock_value_paisa'], lang)} at cost ({d['ingredients_tracked']} ingredients).")
        r.card("স্টকের মূল্য", "Stock value", _m(d["stock_value_paisa"], lang))
        return
    if tool in ("get_low_stock_items", "get_out_of_stock_items"):
        out = tool == "get_out_of_stock_items"
        if not rows:
            r.say("এই মুহূর্তে কোনো কাঁচামাল শেষ হয়ে যায়নি।" if out else "এই মুহূর্তে কোনো কাঁচামাল ন্যূনতম স্টকের নিচে নেই।",
                  "No ingredient is out of stock right now." if out else "No ingredient is at or below its minimum stock right now.")
        else:
            lst = ", ".join(f"{x['ingredient']} ({num(x['on_hand'], lang)} {x['unit']})" for x in rows[:6])
            r.say(f"{num(len(rows), lang)}টি কাঁচামাল {'শেষ' if out else 'শেষ হয়ে আসছে'}: {lst}।",
                  f"{len(rows)} ingredients are {'out of stock' if out else 'running low'}: {lst}.")
    else:
        if len(rows) == 1:
            x = rows[0]
            r.say(f"{x['ingredient']}: এখন {num(x['on_hand'], lang)} {x['unit']} আছে (ন্যূনতম {num(x['min_stock'], lang)} {x['unit']})।",
                  f"{x['ingredient']}: {x['on_hand']} {x['unit']} on hand (minimum {x['min_stock']} {x['unit']}).")
        else:
            r.say(f"{num(d['ingredients_tracked'], lang)}টি কাঁচামালের স্টক ট্র্যাক করা হচ্ছে; কম স্টক {num(d['low_stock'], lang)}টি, শেষ {num(d['out_of_stock'], lang)}টি।",
                  f"{d['ingredients_tracked']} ingredients are tracked: {d['low_stock']} low and {d['out_of_stock']} out of stock.")
        r.card("ট্র্যাক করা", "Tracked", num(d["ingredients_tracked"], lang))
        r.card("কম স্টক", "Low", num(d["low_stock"], lang))
        r.card("শেষ", "Out", num(d["out_of_stock"], lang))
    if rows:
        state = {"ok": r.t("ঠিক আছে", "OK"), "low": r.t("কম", "Low"), "out": r.t("শেষ", "Out")}
        r.table = {"columns": [r.t("কাঁচামাল", "Ingredient"), r.t("স্টক", "On hand"), r.t("ন্যূনতম", "Minimum"), r.t("অবস্থা", "State")],
                   "rows": [[x["ingredient"], f"{num(x['on_hand'], lang)} {x['unit']}", f"{num(x['min_stock'], lang)} {x['unit']}", state.get(x["state"], x["state"])] for x in rows]}


def r_moves(r, env, d, P, lang):
    rows = d.get("rows") or []
    waste = env["tool"] == "get_food_wastage"
    if not rows:
        r.say(f"{P} কোনো অপচয় রেকর্ড হয়নি।" if waste else f"{P} বিক্রির কারণে কোনো কাঁচামাল খরচ রেকর্ড হয়নি।",
              f"No wastage was recorded {P}." if waste else f"No ingredient usage from sales was recorded {P}.")
        return
    lst = ", ".join(f"{x['ingredient']} {num(x['qty'], lang)} {x['unit']}" for x in rows[:5])
    if waste:
        total = d.get("waste_value_paisa")
        r.say(f"{P} {num(len(rows), lang)}টি কাঁচামাল নষ্ট হিসেবে রেকর্ড হয়েছে" + (f", মোট {_m(total, lang)}" if total is not None else "") + f": {lst}।",
              f"{len(rows)} ingredients were recorded as waste {P}" + (f", worth {_m(total, lang)}" if total is not None else "") + f": {lst}.")
    else:
        r.say(f"{P} সবচেয়ে বেশি ব্যবহৃত কাঁচামাল: {lst}।", f"Most-used ingredients {P}: {lst}.")
    has_v = "value_paisa" in rows[0]
    r.table = {"columns": [r.t("কাঁচামাল", "Ingredient"), r.t("পরিমাণ", "Qty")] + ([r.t("মূল্য", "Value")] if has_v else []),
               "rows": [[x["ingredient"], f"{num(x['qty'], lang)} {x['unit']}"] + ([_m(x["value_paisa"], lang)] if has_v else []) for x in rows]}


def r_purchases(r, env, d, P, lang):
    payables = env["tool"] == "get_supplier_payables"
    rows = d.get("by_supplier") or []
    if not rows:
        r.say("কোনো সাপ্লায়ারের কাছে বকেয়া নেই।" if payables else f"{P} কোনো কেনাকাটা রেকর্ড হয়নি।",
              "Nothing is owed to suppliers." if payables else f"No purchases were recorded {P}.")
        return
    if payables:
        lst = ", ".join(f"{x['supplier']} {_m(x['unpaid_paisa'], lang)}" for x in rows[:5])
        r.say(f"সাপ্লায়ারদের কাছে বর্তমানে মোট বকেয়া {_m(d['unpaid_paisa'], lang)}: {lst}।",
              f"You currently owe suppliers {_m(d['unpaid_paisa'], lang)} in total: {lst}.")
    else:
        r.say(f"{P} {num(d['purchases'], lang)}টি কেনাকাটা, মোট {_m(d['purchase_total_paisa'], lang)}; এর মধ্যে বাকি {_m(d['unpaid_paisa'], lang)}।",
              f"{_cap(P)}: {d['purchases']} purchases totalling {_m(d['purchase_total_paisa'], lang)}, of which {_m(d['unpaid_paisa'], lang)} is unpaid.")
    r.table = {"columns": [r.t("সাপ্লায়ার", "Supplier"), r.t("মোট", "Total"), r.t("বাকি", "Unpaid")],
               "rows": [[x["supplier"], _m(x["total_paisa"], lang), _m(x["unpaid_paisa"], lang)] for x in rows]}


def r_tables(r, env, d, P, lang):
    free = [c for a in d["areas"] for c in a["available"]]
    codes = ", ".join(free[:12])
    r.say(f"এখন {num(d['available_tables'], lang)}টি টেবিল খালি" + (f" ({codes})" if codes else "") +
          f", {num(d['occupied_tables'], lang)}টি ব্যস্ত, " + (f"{num(d['reserved_tables'], lang)}টি রিজার্ভড।" if d['reserved_tables'] else "কোনো টেবিল রিজার্ভড নেই।") + f" মোট {num(d['tables'], lang)}টি টেবিলে "
          f"{num(d['total_seats'], lang)}টি আসন; এখন খালি আসন {num(d['available_seats'], lang)}টি।",
          f"{d['available_tables']} tables are free right now" + (f" ({codes})" if codes else "") +
          f", {d['occupied_tables']} occupied and {d['reserved_tables']} reserved. {d['tables']} tables with {d['total_seats']} seats; "
          f"{d['available_seats']} seats are free.")
    r.card("খালি টেবিল", "Free tables", num(d["available_tables"], lang))
    r.card("ব্যস্ত", "Occupied", num(d["occupied_tables"], lang))
    r.card("খালি আসন", "Free seats", num(d["available_seats"], lang))
    r.card("অকুপেন্সি", "Occupancy", pct_text(d["occupancy_pct"], lang))


def r_res(r, env, d, P, lang):
    if not d.get("reservations"):
        r.say(f"{P} কোনো রিজার্ভেশন নেই।", f"There are no reservations {P}.")
        return
    lst = ", ".join(f"{STATUS.get(x['status'], (x['status'],) * 2)[0 if lang == 'bn' else 1]} {num(x['reservations'], lang)}" for x in d["by_status"])
    r.say(f"{P} {num(d['reservations'], lang)}টি রিজার্ভেশন ({num(d['guests'], lang)} জন অতিথি): {lst}।",
          f"{_cap(P)}: {d['reservations']} reservations for {d['guests']} guests: {lst}.")


def r_upcoming(r, env, d, P, lang):
    rows = d.get("rows") or []
    h = d.get("hours", 24)
    if not rows:
        r.say(f"আগামী {num(h, lang)} ঘণ্টায় কোনো রিজার্ভেশন নেই।", f"There are no reservations in the next {h} hours.")
        return
    lst = "; ".join(f"{time_text(x['time'], lang)} {x['guest']} ({num(x['guests'], lang)} {r.t('জন', 'guests')}"
                    + (f", {x['table']}" if x["table"] else "") + ")" for x in rows[:6])
    r.say(f"আগামী {num(h, lang)} ঘণ্টায় {num(len(rows), lang)}টি রিজার্ভেশন: {lst}।", f"{len(rows)} reservations in the next {h} hours: {lst}.")
    r.table = {"columns": [r.t("সময়", "Time"), r.t("অতিথি", "Guest"), r.t("জন", "Guests"), r.t("টেবিল", "Table"), r.t("অবস্থা", "Status")],
               "rows": [[time_text(x["time"], lang), x["guest"], num(x["guests"], lang), x["table"] or "—",
                         STATUS.get(x["status"], (x["status"],) * 2)[0 if lang == "bn" else 1]] for x in rows]}


def r_customers(r, env, d, P, lang):
    r.say(f"{P} {num(d['identified_customers'], lang)}জন পরিচিত গ্রাহক এসেছেন; তাঁদের মধ্যে {num(d['returning_customers'], lang)}জন আগেও এসেছিলেন, "
          f"আর {num(d['repeat_customers'], lang)}জন এই সময়ে একাধিকবার এসেছেন। নতুন যুক্ত হয়েছেন {num(d['new_customers'], lang)}জন। "
          f"মোট সক্রিয় গ্রাহক {num(d['active_customers'], lang)}জন।",
          f"{_cap(P)}: {d['identified_customers']} known customers visited; {d['returning_customers']} had visited before and "
          f"{d['repeat_customers']} came more than once in this period. {d['new_customers']} new customers joined. "
          f"{d['active_customers']} active customers in total.")
    r.card("পরিচিত গ্রাহক", "Known customers", num(d["identified_customers"], lang))
    r.card("ফিরে আসা", "Returning", num(d["returning_customers"], lang))
    r.card("নতুন", "New", num(d["new_customers"], lang))


def r_loyalty(r, env, d, P, lang):
    r.say(f"রিওয়ার্ড কার্ডধারী {num(d['loyalty_members'], lang)}জন। {P} পয়েন্ট দেওয়া হয়েছে {num(d['points_earned'], lang)}, "
          f"ব্যবহার হয়েছে {num(d['points_redeemed'], lang)}; মোট অব্যবহৃত পয়েন্ট {num(d['points_outstanding'], lang)}।",
          f"{d['loyalty_members']} rewards members. {_cap(P)}: {d['points_earned']} points earned, {d['points_redeemed']} redeemed; "
          f"{d['points_outstanding']} points outstanding.")
    r.card("সদস্য", "Members", num(d["loyalty_members"], lang))
    r.card("অব্যবহৃত পয়েন্ট", "Outstanding points", num(d["points_outstanding"], lang))


def r_staff(r, env, d, P, lang):
    lst = ", ".join(f"{x['role']} {num(x['staff'], lang)}" for x in d.get("by_role") or [])
    r.say(f"সক্রিয় কর্মী {num(d['active_staff'], lang)}জন: {lst}।", f"{d['active_staff']} active staff: {lst}.")


def r_staff_perf(r, env, d, P, lang):
    rows = d.get("rows") or []
    if not rows:
        r.say(f"{P} কোনো কর্মীর নামে অর্ডার বা বিল রেকর্ড হয়নি।", f"No orders or bills are attributed to staff {P}.")
        return
    b = rows[0]
    r.say(f"{P} সবচেয়ে বেশি বিল সম্পন্ন করেছেন {b['staff']} ({num(b['bills_closed'], lang)}টি বিল, {num(b['orders_taken'], lang)}টি অর্ডার)।",
          f"{_cap(P)}, {b['staff']} closed the most bills ({b['bills_closed']} bills, {b['orders_taken']} orders).")
    has_v = "net_sales_paisa" in b
    r.table = {"columns": [r.t("কর্মী", "Staff"), r.t("অর্ডার", "Orders"), r.t("বিল", "Bills")] + ([r.t("নেট বিক্রি", "Net sales")] if has_v else []),
               "rows": [[x["staff"], num(x["orders_taken"], lang), num(x["bills_closed"], lang)] + ([_m(x["net_sales_paisa"], lang)] if has_v else []) for x in rows]}


_RENDER = {
    "get_business_summary": r_summary, "get_total_revenue": r_revenue, "get_net_sales": r_net_sales, "get_cost_of_goods_sold": r_cogs,
    "get_gross_profit": r_gross, "get_discount_summary": r_discount, "get_average_order_value": r_aov, "get_net_profit": r_net_profit,
    "get_total_expenses": r_expenses, "get_expense_breakdown": r_expense_breakdown, "get_payment_summary": r_payments,
    "get_cash_flow": r_cash_flow, "get_outstanding_payments": r_outstanding, "get_hourly_sales": r_hourly,
    "get_sales_by_category": r_category, "get_sales_by_order_type": r_channel, "compare_periods": r_compare,
    "compare_branch_performance": r_branches, "query_metric": r_query, "get_order_summary": r_orders,
    "get_top_selling_items": lambda r, e, d, P, l: _items(r, e, d, P, l, False),
    "get_low_selling_items": lambda r, e, d, P, l: _items(r, e, d, P, l, True),
    "get_inventory_summary": r_stock, "get_low_stock_items": r_stock, "get_out_of_stock_items": r_stock, "get_inventory_valuation": r_stock,
    "get_food_wastage": r_moves, "get_ingredient_consumption": r_moves, "get_purchase_summary": r_purchases,
    "get_supplier_payables": r_purchases, "get_table_status": r_tables, "get_reservation_summary": r_res,
    "get_upcoming_reservations": r_upcoming, "get_customer_summary": r_customers, "get_loyalty_summary": r_loyalty,
    "get_staff_summary": r_staff, "get_staff_performance": r_staff_perf,
}
