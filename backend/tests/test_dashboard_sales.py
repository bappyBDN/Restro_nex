"""Sales report date range: custom bounds, validation, and per-day profit fields."""
from datetime import date, timedelta

from test_ai_copilot import client, env, login  # noqa: F401  (shared isolated test DB)

OWNER = "owner@spicegarden.com.bd"


def sales(client, h, **params):
    return client.get("/api/dashboard/sales", params=params, headers=h)


def test_custom_range_returns_exact_bounds_and_profit_per_day(client):
    h = login(client, OWNER)
    r = sales(client, h, period="custom", start="2024-01-10", end="2024-01-20")
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["period"] == {"start": "2024-01-10", "end": "2024-01-20", "days": 11}
    assert len(d["daily"]) == 11
    assert d["daily"][0]["date"] == "2024-01-10" and d["daily"][-1]["date"] == "2024-01-20"
    for day in d["daily"]:
        assert day["cogs_paisa"] >= 0
        assert day["gross_profit_paisa"] == day["net_paisa"] - day["cogs_paisa"]
    assert sum(x["gross_profit_paisa"] for x in d["daily"]) == d["kpis"]["gross_profit_paisa"]


def test_custom_range_accepts_reversed_dates(client):
    h = login(client, OWNER)
    d = sales(client, h, period="custom", start="2024-02-20", end="2024-02-02").json()
    assert d["period"]["start"] == "2024-02-02" and d["period"]["end"] == "2024-02-20"


def test_custom_range_limits(client):
    h = login(client, OWNER)
    today = date.today()

    assert sales(client, h, period="custom", start="not-a-date", end="2024-01-01").status_code == 422
    assert sales(client, h, period="custom", start="2024-01-01").status_code == 422
    assert sales(client, h, period="custom").status_code == 422

    too_long = sales(client, h, period="custom", start=(today - timedelta(days=400)).isoformat(), end=today.isoformat())
    assert too_long.status_code == 422
    assert too_long.json()["error"]["code"] == "VALIDATION_FAILED"

    # The cap itself is allowed (366 days, inclusive)
    longest = sales(client, h, period="custom", start=(today - timedelta(days=365)).isoformat(), end=today.isoformat())
    assert longest.status_code == 200 and longest.json()["period"]["days"] == 366


def test_top_and_bottom_are_five(client):
    h = login(client, OWNER)
    d = sales(client, h, period="30d").json()
    assert len(d["top_items"]) <= 5
    assert len(d["bottom_items"]) <= 5
    assert d["bottom_items"]
    assert all({"cogs_paisa", "gross_profit_paisa"} <= set(x) for x in d["daily"])
