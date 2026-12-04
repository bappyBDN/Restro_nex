"""Business periods resolved in the restaurant's timezone (Asia/Dhaka, UTC+6, no DST).
Bangladesh weeks start on Saturday, matching the rest of RestroNex."""
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone

from app.core.utils import BDT

PERIODS = ("today", "yesterday", "this_week", "last_week", "this_month", "last_month", "last_7_days", "last_30_days", "custom")

LABELS = {
    "today": ("আজ", "today"), "yesterday": ("গতকাল", "yesterday"), "this_week": ("এই সপ্তাহে", "this week"),
    "last_week": ("গত সপ্তাহে", "last week"), "this_month": ("এই মাসে", "this month"), "last_month": ("গত মাসে", "last month"),
    "last_7_days": ("গত ৭ দিনে", "in the last 7 days"), "last_30_days": ("গত ৩০ দিনে", "in the last 30 days"),
}


class PeriodError(ValueError):
    pass


@dataclass(frozen=True)
class Period:
    key: str
    start_date: date          # inclusive, local
    end_date: date            # inclusive, local
    start_utc: datetime
    end_utc: datetime         # exclusive
    label_bn: str
    label_en: str
    in_progress: bool         # period includes "now" (figures are so far)

    def as_dict(self) -> dict:
        return {"key": self.key, "start_date": self.start_date.isoformat(), "end_date": self.end_date.isoformat(),
                "timezone": "Asia/Dhaka", "label_bn": self.label_bn, "label_en": self.label_en, "in_progress": self.in_progress}


def _bounds(d1: date, d2: date) -> tuple[datetime, datetime]:
    return (datetime.combine(d1, time.min, tzinfo=BDT).astimezone(timezone.utc),
            datetime.combine(d2 + timedelta(days=1), time.min, tzinfo=BDT).astimezone(timezone.utc))


def resolve(key: str = "today", start: str | None = None, end: str | None = None, now: datetime | None = None) -> Period:
    now = now or datetime.now(timezone.utc)
    today = now.astimezone(BDT).date()
    key = (key or "today").strip().lower()
    if key not in PERIODS:
        raise PeriodError(f"Unknown period '{key}'")
    week_start = today - timedelta(days=(today.weekday() + 2) % 7)  # Saturday
    if key == "today":
        d1 = d2 = today
    elif key == "yesterday":
        d1 = d2 = today - timedelta(days=1)
    elif key == "this_week":
        d1, d2 = week_start, today
    elif key == "last_week":
        d1, d2 = week_start - timedelta(days=7), week_start - timedelta(days=1)
    elif key == "this_month":
        d1, d2 = today.replace(day=1), today
    elif key == "last_month":
        d2 = today.replace(day=1) - timedelta(days=1)
        d1 = d2.replace(day=1)
    elif key == "last_7_days":
        d1, d2 = today - timedelta(days=6), today
    elif key == "last_30_days":
        d1, d2 = today - timedelta(days=29), today
    else:
        try:
            d1, d2 = date.fromisoformat(start or ""), date.fromisoformat(end or start or "")
        except ValueError:
            raise PeriodError("Custom periods need start and end dates (YYYY-MM-DD)")
        if d2 < d1:
            d1, d2 = d2, d1
        if d1 > today:
            raise PeriodError("That period is in the future")
        if (d2 - d1).days > 400:
            raise PeriodError("Custom periods can cover at most 400 days")
        d2 = min(d2, today)
    s, e = _bounds(d1, d2)
    if key == "custom":
        lb = f"{d1.isoformat()} থেকে {d2.isoformat()}" if d1 != d2 else d1.isoformat()
        le = f"from {d1.isoformat()} to {d2.isoformat()}" if d1 != d2 else f"on {d1.isoformat()}"
    else:
        lb, le = LABELS[key]
    return Period(key, d1, d2, s, e, lb, le, d2 >= today)
