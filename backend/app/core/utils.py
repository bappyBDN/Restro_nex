"""Small shared helpers: Bangladesh time, money formatting, identifier normalisation."""
import re
from datetime import date, datetime, time, timedelta, timezone

# Bangladesh Standard Time — UTC+6, no daylight saving.
BDT = timezone(timedelta(hours=6), name="Asia/Dhaka")


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def now_bd() -> datetime:
    return datetime.now(BDT)


def business_day(at: datetime | None = None) -> date:
    return (at or now_utc()).astimezone(BDT).date()


def day_bounds(d: date) -> tuple[datetime, datetime]:
    """UTC start/end of a Dhaka calendar day."""
    start = datetime.combine(d, time.min, tzinfo=BDT)
    return start.astimezone(timezone.utc), (start + timedelta(days=1)).astimezone(timezone.utc)


def taka(paisa: int) -> str:
    """৳ with South-Asian digit grouping (1,23,456)."""
    neg = paisa < 0
    p = abs(int(paisa))
    whole, frac = divmod(p, 100)
    s = str(whole)
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        head = re.sub(r"(\d)(?=(\d{2})+$)", r"\1,", head)
        s = f"{head},{tail}"
    out = f"৳{s}" + (f".{frac:02d}" if frac else "")
    return f"-{out}" if neg else out


EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def normalize_identity(kind: str, value: str) -> str | None:
    value = (value or "").strip()
    if kind == "EMAIL":
        v = value.lower()
        return v if EMAIL_RE.match(v) else None
    if kind == "WHATSAPP":
        digits = re.sub(r"\D", "", value)
        # Accept 01XXXXXXXXX, 8801XXXXXXXXX, +8801XXXXXXXXX → E.164 +8801XXXXXXXXX
        if digits.startswith("880") and len(digits) == 13:
            digits = digits[3:]
        if digits.startswith("0") and len(digits) == 11 and digits[1] == "1":
            return "+880" + digits[1:]
        if len(digits) == 10 and digits.startswith("1"):
            return "+880" + digits
        return None
    return None


def mask_identity(kind: str, value: str) -> str:
    if kind == "EMAIL" and "@" in value:
        name, dom = value.split("@", 1)
        return (name[:2] + "***@" + dom) if len(name) > 2 else ("***@" + dom)
    if len(value) > 7:
        return value[:6] + "*****" + value[-3:]
    return "***"
