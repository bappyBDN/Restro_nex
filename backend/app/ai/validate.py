"""Response validation: an LLM-written answer may only contain numbers that exist in verified tool results.

Allowed numbers are derived from the tool envelopes (money in taka with/without paisa, counts, percentages,
quantities, dates, hours) plus numbers the owner typed. Anything else (an invented, rounded, abbreviated or
recomputed figure) fails validation and the deterministic template answer is used instead.
"""
import re
from datetime import date
from decimal import Decimal, InvalidOperation

from .lang import en_digits

_NUM = re.compile(r"(?<![A-Za-z])(\d[\d,]*(?:\.\d+)?)")
_SCALE = re.compile(r"(\d+(?:\.\d+)?)\s*(লক্ষ|লাখ|কোটি|হাজার|lakh|lac|crore|thousand|k\b|million|mn)", re.I)


def _norm(s: str) -> str | None:
    s = s.replace(",", "").strip(".")
    try:
        d = Decimal(s)
    except InvalidOperation:
        return None
    return format(d.normalize(), "f") if d == d.to_integral() else format(d.normalize(), "f")


def _add_money(out: set, paisa: int):
    p = abs(int(paisa))
    taka, rem = divmod(p, 100)
    out.add(str(taka))
    out.add(_norm(f"{taka}.{rem:02d}"))
    if rem >= 50:
        out.add(str(taka + 1))  # "৳1,235" for 1234.50 is a display rounding of a verified value


def _walk(v, key: str, out: set):
    if isinstance(v, dict):
        for k, x in v.items():
            _walk(x, k, out)
    elif isinstance(v, list):
        for x in v:
            _walk(x, key, out)
    elif isinstance(v, bool) or v is None:
        return
    elif isinstance(v, int):
        if key.endswith("_paisa"):
            _add_money(out, v)
        else:
            out.add(str(abs(v)))
            if 0 <= v <= 23:
                out.add(str(v % 12 or 12))  # hours spoken in 12-hour form
    elif isinstance(v, float):
        n = _norm(str(abs(v)))
        if n:
            out.add(n)
    elif isinstance(v, str):
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}.*", v):
            try:
                d = date.fromisoformat(v[:10])
                out.update({str(d.year), str(d.month), str(d.day), f"{d.month:02d}", f"{d.day:02d}"})
            except ValueError:
                pass
            m = re.search(r"T(\d{2}):(\d{2})", v)
            if m:
                h, mi = int(m.group(1)), int(m.group(2))
                # times are shown in Dhaka (UTC+6)
                hl = (h + 6) % 24
                out.update({str(hl), str(hl % 12 or 12), str(mi), f"{mi:02d}"})
        else:
            for m in _NUM.finditer(en_digits(v)):
                n = _norm(m.group(1))
                if n:
                    out.add(n)


def allowed_numbers(envelopes: list[dict], question: str = "") -> set[str]:
    out: set[str] = {"0", "1", "2"}  # "one table", "2+ visits" style wording
    for env in envelopes:
        data = env.get("data") or {}
        # money values: the "value"/"rows" of paisa-unit query results are paisa too
        if data.get("unit") == "paisa":
            if isinstance(data.get("value"), int):
                _add_money(out, data["value"])
            for r in data.get("rows") or []:
                if isinstance(r.get("value"), int):
                    _add_money(out, r["value"])
                _walk({"key": r.get("key")}, "key", out)
            _walk({k: v for k, v in data.items() if k not in ("value", "rows")}, "", out)
        else:
            _walk(data, "", out)
        _walk(env.get("period") or {}, "", out)
        for n in env.get("notes") or []:
            _walk(n, "", out)
    for m in _NUM.finditer(en_digits(question or "")):
        n = _norm(m.group(1))
        if n:
            out.add(n)
    out.discard(None)
    return out


def check(answer: str, envelopes: list[dict], question: str = "") -> tuple[bool, list[str]]:
    """Return (ok, offending_numbers)."""
    text = en_digits(answer or "")
    if not text.strip():
        return False, ["<empty>"]
    bad = []
    if _SCALE.search(text):  # abbreviated amounts (9.4 lakh, 12k) are never exact
        bad.append(_SCALE.search(text).group(0))
    allowed = allowed_numbers(envelopes, question)
    for m in _NUM.finditer(text):
        n = _norm(m.group(1))
        if n is None or n not in allowed:
            bad.append(m.group(1))
    bad.extend(_binding_errors(text, envelopes))
    return (not bad), bad


# metric label → data keys it may refer to. An amount right after a label must equal one of those values,
# so a real-but-different figure (e.g. gross sales presented as net sales) is rejected.
_BINDINGS = [
    (r"নেট\s*বিক্রি|net\s*sales", ("net_sales_paisa",)),
    (r"(?:মোট|গ্রস)\s*বিক্রি|gross\s*sales|ডিসকাউন্টের\s*আগে(?:\s*বিক্রি)?|before\s*discounts?", ("gross_sales_paisa",)),
    (r"রেভিনিউ|revenue", ("revenue_paisa",)),
    (r"সার্ভিস\s*চার্জ|service\s*charge", ("service_charge_paisa",)),
    (r"ভ্যাট(?!\s*বাদে)|\bvat\b", ("vat_paisa",)),
    (r"ভ্যাটসহ\s*মোট\s*বিল|billed\s*total(?:\s*including\s*vat)?(?:\s*is)?", ("billed_total_paisa",)),
    (r"নিট\s*(?:লাভ|লোকসান)|net\s*(?:profit|loss)", ("net_profit_paisa",)),
    (r"গ্রস\s*প্রফিট|gross\s*profit", ("gross_profit_paisa",)),
    (r"খাবারের\s*খরচ|cogs|cost\s*of\s*goods", ("cogs_paisa",)),
    (r"(?:অনুমোদিত\s*)?খরচ|expenses?", ("expenses_paisa", "expense_outflow_paisa", "pending_expenses_paisa")),
    (r"ডিসকাউন্ট|discount", ("discount_paisa",)),
    (r"পেমেন্ট|সংগ্রহ|collected|payments?", ("collected_paisa", "inflow_paisa")),
    (r"গড়\s*বিল|average\s*bill|average\s*order", ("average_order_value_paisa",)),
]
_AMOUNT = re.compile(r"(?:৳|tk\.?\s*|bdt\s*)\s?(\d(?:[\d,]*\d)?(?:\.\d{1,2})?)|(\d(?:[\d,]*\d)?(?:\.\d{1,2})?)\s*(?:টাকা|taka)", re.I)


def _money_values(envelopes: list[dict], keys: tuple) -> set[str]:
    out: set[str] = set()

    def walk(v):
        if isinstance(v, dict):
            for k, x in v.items():
                if k in keys and isinstance(x, int):
                    _add_money(out, x)
                else:
                    walk(x)
        elif isinstance(v, list):
            for x in v:
                walk(x)
    for e in envelopes:
        walk(e.get("data") or {})
    return out


def _binding_errors(text: str, envelopes: list[dict]) -> list[str]:
    errs = []
    low = text.lower()
    for m in _AMOUNT.finditer(low):
        before = low[max(0, m.start() - 48):m.start()]
        before = re.split(r"[।;(]|\.\s", before)[-1]  # a label in an earlier clause never applies
        label = None
        for pat, keys in _BINDINGS:
            hits = list(re.finditer(pat, before))
            if hits and (label is None or hits[-1].end() > label[0]):
                label = (hits[-1].end(), keys)
        if not label:
            continue
        gap = before[label[0]:]
        if not re.fullmatch(r"[\s:,\-–]*(?:ছিল|হয়েছে|দাঁড়িয়েছে|এখন\s*পর্যন্ত|so\s*far|is|are|was|were|of|totals?|came\s*to|stood\s*at)?[\s:,\-–]*", gap):
            continue
        expected = _money_values(envelopes, label[1])
        if not expected:  # metric not in the results at all → cannot be confirmed
            continue
        n = _norm((m.group(1) or m.group(2)))
        if n not in expected:
            errs.append(f"{m.group(0).strip()} ≠ {label[1][0]}")
    return errs
