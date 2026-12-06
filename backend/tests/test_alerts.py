"""Real-time staff alerts: WebSocket delivery, per-role routing, manager switches, cleaning requests.

Negative checks ("the chef did NOT get the billing alert") use a marker: after the action, a prefs change is pushed to
everyone, and the very next message a socket receives must be that marker — anything else would have arrived first.
"""
import uuid
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeout

from test_ai_copilot import client, env, login  # noqa: F401  (shared session fixtures: isolated test DB)

WAITER, CHEF, MANAGER = "rahim@spicegarden.com.bd", "chef@spicegarden.com.bd", "manager@spicegarden.com.bd"


def token(h):
    return h["Authorization"].split(" ", 1)[1]


def connect(client, h):
    ws = client.websocket_connect("/api/ws")
    s = ws.__enter__()
    s.send_json({"type": "auth", "token": token(h)})
    hello = s.receive_json()
    assert hello["type"] == "hello" and set(hello["prefs"]) == {"waiter", "cleaning", "billing", "kitchen"}
    return ws, s


_pool = ThreadPoolExecutor(max_workers=4)


def next_event(s, timeout=15):
    """Next non-ping message; fails (instead of hanging) if nothing arrives in time."""
    while True:
        try:
            m = _pool.submit(s.receive_json).result(timeout=timeout)
        except FuturesTimeout:
            raise AssertionError("expected a real-time event, none arrived") from None
        if m["type"] != "ping":
            return m


def tables(client, h):
    from sqlalchemy import select
    from app.core.db import SessionLocal
    from app.models import DiningTable, Tenant
    with SessionLocal() as db:
        tid = db.scalar(select(Tenant.id).where(Tenant.slug == "spice-garden"))
        return {code: str(i) for code, i in db.execute(select(DiningTable.code, DiningTable.id).where(DiningTable.tenant_id == tid)).all()}


def kitchen_dish(client, h):
    m = client.get("/api/menu", headers=h).json()
    items = m["items"] if "items" in m else [i for c in m.get("categories", []) for i in c.get("items", [])]
    return next(i for i in items if i.get("station_id") and not i["variants"][1:] and not i["groups"])


def test_ws_rejects_bad_token(client):
    with client.websocket_connect("/api/ws") as s:
        s.send_json({"type": "auth", "token": "not-a-token"})
        assert s.receive_json()["code"] == "UNAUTHENTICATED"


def test_prefs_permissions(client):
    w, m = login(client, WAITER), login(client, MANAGER)
    assert client.get("/api/alerts/prefs", headers=w).json()["can_edit"] is False
    assert client.put("/api/alerts/prefs", json={"billing": False}, headers=w).status_code == 403
    r = client.put("/api/alerts/prefs", json={"billing": True}, headers=m)
    assert r.status_code == 200 and r.json()["prefs"]["billing"] is True


def test_realtime_routing_and_switches(client):
    w, c, m = login(client, WAITER), login(client, CHEF), login(client, MANAGER)
    tbl = tables(client, m)
    wctx, ws_w = connect(client, w)
    cctx, ws_c = connect(client, c)
    try:
        # 1) table cleaning request → waiter gets a 'cleaning' alert with the table
        assert client.post("/api/tasks", json={"table_id": tbl["T9"], "type": "CLEAN_TABLE"}, headers=m).status_code == 200
        ev = next_event(ws_w)
        assert ev["type"] == "task.new" and ev["category"] == "cleaning" and ev["task"]["table"] == "T9"
        assert "assignee_name" in ev["task"] and ev["task"]["reassigned"] is False
        # a reassignment rings again, flagged so only the new waiter (and managers) are alerted
        r = client.post(f"/api/tasks/{ev['task']['id']}/reassign", json={}, headers=m)
        assert r.status_code == 200, r.text
        again = next_event(ws_w)
        assert again["type"] == "task.new" and again["task"]["reassigned"] is True and again["task"]["id"] == ev["task"]["id"]
        # ...and the chef did not: the next thing the chef sees is the marker
        client.put("/api/alerts/prefs", json={"waiter": True}, headers=m)
        assert next_event(ws_c)["type"] == "prefs"
        assert next_event(ws_w)["type"] == "prefs"

        # 2) bill request → 'billing' category
        client.post("/api/tasks", json={"table_id": tbl["T10"], "type": "BILL_REQUEST"}, headers=m)
        ev = next_event(ws_w)
        assert ev["category"] == "billing" and ev["task"]["table"] == "T10"

        # 3) manager switches billing OFF → no billing alert reaches the waiter
        r = client.put("/api/alerts/prefs", json={"billing": False}, headers=m)
        assert r.json()["prefs"]["billing"] is False
        assert next_event(ws_w) == {"type": "prefs", "need": None, "prefs": r.json()["prefs"]}
        next_event(ws_c)
        client.post("/api/tasks", json={"table_id": tbl["T11"], "type": "BILL_REQUEST"}, headers=m)
        client.put("/api/alerts/prefs", json={"billing": True}, headers=m)  # marker (and restore)
        assert next_event(ws_w)["type"] == "prefs", "billing alert must not be sent while switched off"
        next_event(ws_c)

        # 4) new order → chef gets 'order.new'; the waiter does not
        dish = kitchen_dish(client, m)
        r = client.post("/api/orders", json={"channel": "POS", "table_id": tbl["T12"], "lines": [{"menu_item_id": dish["id"], "qty": 2}]},
                        headers={**m, "Idempotency-Key": uuid.uuid4().hex})
        assert r.status_code == 200, r.text
        ev = next_event(ws_c)
        assert ev["type"] == "order.new" and ev["order"]["table"] == "T12" and ev["order"]["items"] == 1
        client.put("/api/alerts/prefs", json={"kitchen": True}, headers=m)
        assert next_event(ws_w)["type"] == "prefs", "waiters must not receive kitchen tickets"

        # 5) kitchen alerts OFF → chef gets no ticket alert
        client.put("/api/alerts/prefs", json={"kitchen": False}, headers=m)
        next_event(ws_c), next_event(ws_w)
        client.post("/api/orders", json={"channel": "TAKEAWAY", "guest_label": "Rafi", "lines": [{"menu_item_id": dish["id"], "qty": 1}]},
                    headers={**m, "Idempotency-Key": uuid.uuid4().hex})
        client.put("/api/alerts/prefs", json={"kitchen": True}, headers=m)
        assert next_event(ws_c)["type"] == "prefs", "kitchen alert must not be sent while switched off"
    finally:
        wctx.__exit__(None, None, None)
        cctx.__exit__(None, None, None)
        client.put("/api/alerts/prefs", json={"waiter": True, "cleaning": True, "billing": True, "kitchen": True}, headers=m)


def test_guest_cleaning_request_type_is_accepted():
    from app.routers.public import RequestIn
    from app.services.alerts import CATEGORY
    assert CATEGORY["CLEAN_TABLE"] == "cleaning" and RequestIn(type="CLEAN_TABLE").type == "CLEAN_TABLE"


def _settled_session(client, m, code):
    """Seat `code` and mark its bill settled (the state a table is in right after payment)."""
    from sqlalchemy import select
    from app.core.db import SessionLocal
    from app.models import TableSession
    tbl = tables(client, m)[code]
    r = client.post(f"/api/floor/tables/{tbl}/open", json={"guests": 2}, headers=m)
    assert r.status_code == 200, r.text
    with SessionLocal() as db:
        ts = db.scalars(select(TableSession).where(TableSession.table_id == tbl, TableSession.state != "CLOSED")).first()
        ts.state = "SETTLED"
        db.commit()
        return tbl, str(ts.id)


def _table_status(client, h, tbl):
    return next(x for x in client.get("/api/floor", headers=h).json()["tables"] if str(x["id"]) == tbl)["status"]


def test_cleaning_done_frees_settled_table_any_waiter(client):
    w, m = login(client, WAITER), login(client, MANAGER)
    tbl, _ = _settled_session(client, m, "T7")
    task = client.post("/api/tasks", json={"table_id": tbl, "type": "CLEAN_TABLE"}, headers=m).json()
    task_id = task.get("id") or task.get("task", {}).get("id")
    # every waiter sees guest requests, whoever they were assigned to
    assert any(str(x["id"]) == str(task_id) for x in client.get("/api/tasks", headers=w).json()["tasks"])
    r = client.post(f"/api/tasks/{task_id}/complete", headers=w)
    assert r.status_code == 200, r.text
    assert r.json()["freed_table"] == "T7"
    assert _table_status(client, m, tbl) == "free"


def test_waiter_can_mark_settled_table_clean_and_free(client):
    w, m = login(client, WAITER), login(client, MANAGER)
    tbl, sid = _settled_session(client, m, "T8")
    r = client.post(f"/api/floor/sessions/{sid}/close", json={}, headers=w)
    assert r.status_code == 200, r.text
    assert _table_status(client, m, tbl) == "free"


def test_reserved_demo_addresses_are_never_sent():
    from app.services.mailer import undeliverable
    assert undeliverable("guest@example.com") and undeliverable("x@shop.test") and not undeliverable("owner@gmail.com")
