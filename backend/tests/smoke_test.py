"""End-to-end smoke test against a running API (python tests/smoke_test.py [base_url]).
Walks the PRD acceptance scenarios that matter most: idempotent orders, KDS → runner task, settlement with
loyalty, guest QR + OTP card, RBAC denial, cross-tenant isolation, append-only ledger, hash chain."""
import sys
import uuid

import httpx

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000") + "/api"
c = httpx.Client(base_url=BASE, timeout=60)
ok_count = 0


def check(cond, label):
    global ok_count
    if not cond:
        raise SystemExit(f"FAIL: {label}")
    ok_count += 1
    print(f"  ✓ {label}")


def login(email):
    r = c.post("/auth/login", json={"email": email, "password": "restonex123"})
    r.raise_for_status()
    return {"Authorization": f"Bearer {r.json()['token']}"}, r.json()["me"]


owner, me = login("owner@spicegarden.com.bd")
check("menu.price" in me["permissions"], "owner signs in with full permissions")
waiter, _ = login("rahim@spicegarden.com.bd")
chef, _ = login("chef@spicegarden.com.bd")
cashier, _ = login("cashier@spicegarden.com.bd")

menu = c.get("/menu", headers=owner).json()
items = {i["name_en"]: i for i in menu["items"]}
check(len(items) >= 16, f"menu loads ({len(items)} items)")

# RBAC: waiter cannot change prices via direct API (FR-002)
r = c.patch(f"/menu/items/{items['Plain Rice']['id']}/price", json={"price_paisa": 7000}, headers=waiter)
check(r.status_code == 403, "waiter is denied a price change by the server (403)")

# quick price edit + history
r = c.patch(f"/menu/items/{items['Plain Rice']['id']}/price", json={"price_paisa": 6500}, headers=owner)
check(r.status_code == 200, "owner changes price in one call")
hist = c.get(f"/menu/items/{items['Plain Rice']['id']}/history", headers=owner).json()
check(hist and hist[0]["new_price_paisa"] == 6500, "price change recorded in history")
c.patch(f"/menu/items/{items['Plain Rice']['id']}/price", json={"price_paisa": 6000}, headers=owner)

# mandatory modifier enforced (FR-012)
floor = c.get("/floor", headers=owner).json()
free = [t for t in floor["tables"] if t["status"] == "free"]
t1 = free[0]
r = c.post("/orders", headers={**waiter, "Idempotency-Key": str(uuid.uuid4())},
           json={"channel": "POS", "table_id": t1["id"], "lines": [{"menu_item_id": items["Chicken Tikka"]["id"], "qty": 1}]})
check(r.status_code == 400 and r.json()["error"]["code"] == "MODIFIER_REQUIRED", "missing required spice level blocks the order")

# idempotent placement (AT-03)
tikka = items["Chicken Tikka"]
spice = next(g for g in tikka["groups"] if g["is_required"])
key = str(uuid.uuid4())
body = {"channel": "POS", "table_id": t1["id"], "lines": [
    {"menu_item_id": tikka["id"], "qty": 1, "option_ids": [spice["options"][1]["id"]], "note": "no onion"},
    {"menu_item_id": items["Borhani"]["id"], "qty": 2}]}
ids = {c.post("/orders", headers={**waiter, "Idempotency-Key": key}, json=body).json()["order"]["id"] for _ in range(4)}
check(len(ids) == 1, "4 retries with the same Idempotency-Key → exactly one order")
order_id = ids.pop()
order = c.get(f"/orders/{order_id}", headers=owner).json()
check(order["items"][0]["unit_price_paisa"] == tikka["variants"][0]["price_paisa"], "price snapshot taken at order time")

# kitchen → ready → runner task (FR-021/022), partial fulfilment (AT-06)
bor = next(i for i in order["items"] if i["name"] == "Borhani")
r = c.post(f"/orders/{order_id}/items/{bor['id']}/transition", json={"to": "READY"}, headers=waiter)
check(r.status_code == 403, "waiter cannot mark food ready (kitchen-only)")
c.post(f"/orders/{order_id}/items/{bor['id']}/transition", json={"to": "READY"}, headers=chef).raise_for_status()
o2 = c.get(f"/orders/{order_id}", headers=owner).json()
check(o2["status"] == "PARTIALLY_READY", "order status derives PARTIALLY_READY from items")
tasks = c.get("/tasks", headers=owner).json()["tasks"]
run = next(t for t in tasks if t["type"] == "RUN_FOOD" and t["order_no"] == o2["public_no"])
check(run["assignee"] is not None, f"RUN_FOOD task auto-assigned to {run['assignee']}")
c.post(f"/tasks/{run['id']}/ack", headers=owner).raise_for_status()
c.post(f"/tasks/{run['id']}/complete", headers=owner).raise_for_status()
o3 = c.get(f"/orders/{order_id}", headers=owner).json()
check(next(i for i in o3["items"] if i["name"] == "Borhani")["status"] == "SERVED", "completing the task marks the drink SERVED")

# void after cooking started requires manager approval (FR-016)
tk = next(i for i in o3["items"] if i["name"] == "Chicken Tikka")
c.post(f"/orders/{order_id}/items/{tk['id']}/transition", json={"to": "PREPARING"}, headers=chef).raise_for_status()
r = c.post(f"/orders/{order_id}/items/{tk['id']}/cancel", json={"reason": "guest changed mind"}, headers=cashier)
check(r.status_code == 403 and r.json()["error"]["code"] == "APPROVAL_REQUIRED", "cashier void of a cooking item needs manager PIN")
c.post(f"/orders/{order_id}/items/{tk['id']}/transition", json={"to": "READY"}, headers=chef).raise_for_status()

# settle with a rewards card: lookup, redeem points, earn points
cust = c.get("/billing/customers/lookup", params={"q": "ayesha.rahman@example.com"}, headers=cashier).json()
check(len(cust) == 1, f"card lookup by email finds {cust[0]['name']} ({cust[0]['card_number']}, {cust[0]['balance']} pts)")
cust = cust[0]
redeem = min(cust["balance"], 50) if cust["balance"] >= 50 else 0
pv = c.post("/billing/preview", headers=cashier, json={"table_session_id": o3["table_session_id"], "customer_id": cust["customer_id"],
                                                      "redeem_points": redeem}).json()
total = pv["bill"]["total"]
check(pv["bill"]["vat"] > 0, f"bill preview: subtotal {pv['bill']['subtotal']/100:.0f} Tk, VAT {pv['bill']['vat']/100:.2f} Tk, total {total/100:.0f} Tk")
r = c.post("/billing/invoices", headers=cashier, json={"table_session_id": o3["table_session_id"], "customer_id": cust["customer_id"],
                                                      "redeem_points": redeem, "payments": [{"method": "CASH", "amount_paisa": total, "tendered_paisa": total + 10000}]})
check(r.status_code == 200, f"invoice {r.json().get('serial')} finalized with cash change {r.json()['payments'][0]['change_paisa']/100:.0f} Tk")
after = c.get(f"/customers/{cust['customer_id']}", headers=owner).json()
check(after["ledger"][0]["kind"] == "EARN", f"points earned after payment (balance {cust['balance']} → {after['balance']})")
r = c.post("/billing/invoices", headers=cashier, json={"table_session_id": o3["table_session_id"], "payments": [{"method": "CASH", "amount_paisa": 100}]})
check(r.status_code == 400, "a settled table cannot be billed twice")
chain = c.get("/billing/verify-chain", headers=owner).json()
check(chain["ok"], f"invoice hash chain verifies ({chain['checked']} invoices)")

# guest QR + rewards card (FR-005..008)
t_free = [t for t in c.get("/floor", headers=owner).json()["tables"] if t["status"] == "free"][0]
qr = t_free["qr_url"].rsplit("/", 1)[1]
scan = c.get(f"/public/qr/{qr}").json()
check(scan["table"]["code"] == t_free["code"] and scan["menu"]["items"], "QR scan shows table + menu without sign-up")
g = c.post(f"/public/qr/{qr}/session", json={}).json()
gh = {"X-Guest-Token": g["guest_token"]}
restored = c.post(f"/public/qr/{qr}/session", json={"restore_token": g["guest_token"]}).json()
check(restored["restored"], "browser refresh restores the same guest session (FR-008)")
gkey = str(uuid.uuid4())
r = c.post("/public/orders", headers={**gh, "Idempotency-Key": gkey},
           json={"lines": [{"menu_item_id": items["Mango Lassi"]["id"], "qty": 1,
                            "option_ids": [items["Mango Lassi"]["groups"][0]["options"][0]["id"]]}]})
check(r.status_code == 200, f"guest places QR order {r.json()['order']['public_no']}")
otp = c.post("/public/otp/start", headers=gh, json={"kind": "WHATSAPP", "value": "01700000999"}).json()
check("dev_code" in otp, f"OTP sent to {otp['to']} (dev mode shows code)")
r = c.post("/public/otp/verify", headers=gh, json={"kind": "WHATSAPP", "value": "01700000999", "code": "000000"})
check(r.status_code == 400, "wrong OTP is rejected")
v = c.post("/public/otp/verify", headers=gh, json={"kind": "WHATSAPP", "value": "01700000999", "code": otp["dev_code"],
                                                   "name": "Test Guest"}).json()
check(v["card"]["card_number"].startswith("RNX-") and v["card"]["balance"] > 0, f"card {v['card']['card_number']} issued with {v['card']['balance']} welcome points")
me_card = c.get("/public/me", headers={**gh, "X-Customer-Token": v["customer_token"]}).json()
check(me_card["name"] == "Test Guest", "customer token opens the saved card on return")
r = c.post("/public/requests", headers=gh, json={"type": "CALL_WAITER"}).json()
r2 = c.post("/public/requests", headers=gh, json={"type": "CALL_WAITER"}).json()
check(r2["repeat_count"] == 2, "repeat waiter call is de-duplicated (×2), not a new task")

# AT-02: photographed QR after close cannot order
sess = c.get("/public/session", headers=gh).json()
tsid = [t for t in c.get("/floor", headers=owner).json()["tables"] if t["code"] == t_free["code"]][0]["session"]["id"]
r = c.post(f"/floor/sessions/{tsid}/close", headers=owner, json={"reason": "test walk-out"})
check(r.status_code == 200, "owner closes unpaid table with reason (has table.unpaid_close)")
r = c.post("/public/orders", headers={**gh, "Idempotency-Key": str(uuid.uuid4())},
           json={"lines": [{"menu_item_id": items["Borhani"]["id"], "qty": 1}]})
check(r.status_code == 401, "old guest capability cannot order after the table closes (AT-02)")

# cross-tenant isolation (AT-18)
email = f"owner{uuid.uuid4().hex[:6]}@example.com"
r = c.post("/auth/signup", json={"restaurant": "Test Kitchen", "branch_name": "Test Kitchen · Mirpur", "branch_code": "MIR",
                                 "owner_name": "Test Owner", "email": email, "password": "secret123"})
check(r.status_code == 200, "SaaS signup provisions a new restaurant with default roles/stations")
other = {"Authorization": f"Bearer {r.json()['token']}"}
r = c.get(f"/orders/{order_id}", headers=other)
check(r.status_code == 404, "another tenant gets 404 for Spice Garden's order (no data leak)")
check(len(c.get("/menu", headers=other).json()["items"]) == 0, "new tenant sees an empty menu, not another restaurant's")

# dashboards & mailbox
ov = c.get("/dashboard/overview", headers=owner).json()
check(len(ov["last14"]) == 14, f"owner dashboard: today net {ov['kpis']['net_sales_paisa']/100:,.0f} Tk")
sales = c.get("/dashboard/sales", params={"period": "30d"}, headers=owner).json()
check(sales["kpis"]["invoices"] > 500, f"sales dashboard 30d: {sales['kpis']['invoices']} invoices, net {sales['kpis']['net_paisa']/100:,.0f} Tk")
mb = c.get("/mailbox/messages", headers=owner).json()
check(any(m["kind"] == "WELCOME" for m in mb), "welcome message queued in the mailbox for the new card holder")
check(c.get("/mailbox/messages", headers=waiter).status_code == 403, "waiter cannot open the mailbox")
print(f"\nAll {ok_count} checks passed.")
