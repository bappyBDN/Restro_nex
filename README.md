# RestoNex — Restaurant Operating Platform (Bangladesh)

A multi-tenant SaaS built from `RestoNex_Prototype.html`, the PRD v2.0 and the TDD v1.0.
**Backend:** FastAPI · SQLAlchemy 2.0 ORM · Alembic · PostgreSQL (Neon). **Frontend:** React 18 · Vite · Recharts.

## Run it

```bash
# 1) backend  (Python 3.11+)
cd backend
pip install -r requirements.txt
alembic upgrade head            # creates the 56-table schema in DATABASE_URL (.env)
python -m app.seed              # demo restaurant "Spice Garden · Gulshan" (+30 days of sales)
python -m uvicorn app.main:app --port 8000

# 2) frontend
cd frontend
npm install
npm run dev                     # http://localhost:5173  (proxies /api → :8000)
```

`python -m app.seed --reset` drops and rebuilds the schema, then reseeds. **It wipes all data.**
Production: `npm run build` in `frontend/`. FastAPI then serves `frontend/dist` itself, so one process serves everything.
API docs: http://localhost:8000/docs · End-to-end checks: `python backend/tests/smoke_test.py` (36 checks; it writes test data).

### Demo logins (password `restonex123`, manager approval PIN `1234`)
`owner@`, `manager@`, `cashier@`, `rahim@` (waiter), `chef@`, `host@`, `store@`, `accountant@` — all `@spicegarden.com.bd`.
The login page has one-tap buttons for each role. Guest QR menu: Floor → table → “Show QR”, or Settings → Tables & QR.

## What each role gets
| Area | What it does |
|---|---|
| Overview | Today vs yesterday at the same time, 7-day average, gross profit/food cost, open tables, “needs attention” (escalations, late dishes, low stock, approvals), 14-day trend, hourly sales, payment mix, top dishes |
| Revenue & analytics | Today / 7d / 30d / month / last month: net sales, bills, average bill, VAT, discounts, member share, daily trend, busiest hours, weekday pattern (Sat–Fri week), categories, order types, payment mix, top dishes, Z report |
| POS & Billing | Dine-in / takeaway / delivery, sizes & add-ons, kitchen notes, idempotent send, split tender (cash with change, bKash, Nagad, Bangla QR, card with TrxID), discounts (>10% needs a manager PIN), rewards card lookup/enrol, pay with points, offers, Mushak-style receipt, cash shift with blind count |
| Floor / Waiter / Kitchen | Table sessions (seat, move, close; closing an unpaid table needs PIN + reason), printable table QR codes, closed-loop waiter tasks (auto-assign → reassign → escalate), per-station KDS with due timers, 86/sold-out |
| Menu manager | **Tap a price to change it**, bulk % / ৳ change per category with preview and rounding, availability switch, full editor (bilingual, photo/emoji, tags, sizes, add-on groups, station, prep time), recipe & food cost %, price history, archive/restore |
| Customers & Loyalty | Card members (tier, points, visits, spend), points ledger, audited adjustments, offers (points rewards, tier % off, minimum bill, usage caps, end date), versioned earn/burn rule, tiers |
| Mailbox | Outbox of every email/WhatsApp message, campaigns to segments (all opted-in, a tier, inactive N days, min points) with reach preview, automations: Welcome, Points earned, New dish, New offer, Win-back |
| Inventory / Finance | Ingredients, receiving with weighted-average cost, waste, blind counts (big variance needs a second approver), stock ledger; P&L, expenses (four-eyes above ৳10,000), VAT sales register, hash-chain verification, CSV journal |
| Staff & Roles / Settings | Staff accounts, permission matrix per role, custom roles, waiter sections; VAT category, service charge, QR policy, tables & QR replacement, audit log |

### QR + rewards card flow
Guest scans the table QR → menu opens with no sign-up → after a moment it offers the **rewards card**: enter email or WhatsApp → 6-digit OTP → card issued (`RNX-XXXX-XXXX`) with welcome points.
The card token is saved on the phone, so on the next visit the guest is recognised and the visit is linked automatically.
Points are added only after the bill is paid (1 pt per ৳100 by default; tier multipliers). Guests see balance, tier progress, offers and history. The cashier sees the same card at billing.

## Design system (frontend)
One stylesheet (`frontend/src/styles.css`) defines the whole look:
- **Colour:** charcoal sidebar, warm off-white canvas, white surfaces, hairline borders. Forest green (`--brand`) is the only accent; other colour is reserved for status.
- **Type and spacing:** Inter, with Hind Siliguri for Bangla and ৳. 8px spacing scale, 36px controls, 44px table rows.
- **No decoration:** no gradients, no glow, and shadows only on overlays.

Shared components live in `components/ui.jsx`: `PageHead`, `Kpi`, `Status`, `Thumb`, `Modal`, `Tabs`, `Switch`, toasts, the PIN approval prompt and loading/empty states. Charts are in `components/charts.jsx`: one hue, one axis, tooltips.

### Dish photos (stored in the database)
- Photos live in the `menu_images` table (bytes + author/licence credit) and are served at `/api/public/images/{id}`, with `?w=320|480|640|960` for resized copies (cached).
- Uploads from the menu editor are decoded and re-encoded with Pillow: metadata is stripped, the longest side is limited to 1200px, and the result is saved as JPEG.
- The demo uses 16 real photographs from Wikimedia Commons (CC0 / CC BY / CC BY-SA), imported by `app/services/images.py`. The credit is stored with each image and shown in the editor and on the guest dish page, as those licences require. Menu → "Add sample photos" re-imports any that are missing.

## Architecture & data model
- **Modular monolith** (TDD ADR-01): `routers/` (HTTP), `services/` (domain: pricing, orders, tasks, billing, loyalty, identity, mailer, inventory, tenant setup), `models/` (ORM, one file per bounded context), `worker.py` (APScheduler: task escalation every 10s, email delivery every 15s, win-back every 30 min).
- **Multi-tenant shared schema:** `tenant_id` on every business row. Every lookup goes through `get_owned()`, which returns 404 for another tenant's IDs. SaaS signup (`/signup`) provisions roles, stations, categories, tiers, rules and automations.
- **Normalised (3NF)**: e.g. tags ↔ items many-to-many, sizes/add-on groups/options as their own tables, invoice ↔ orders link table, verified identities separate from customers, loyalty balance never stored (it is `SUM(ledger)`), recipes as lines, permissions catalogue + role grants.
- **Money is integer paisa** (ADR-04). UUID keys. Bangladesh time (UTC+6) for business days.
- **Integrity:** order placement is atomic and idempotent (`UNIQUE(tenant, branch, idempotency_key)`), per-day order numbers via row-locked counter, one active session per table (partial unique index), one verified identity per tenant (partial unique index), unique `source_key` on loyalty entries and stock postings (no double posting), gapless hash-chained invoices, **database triggers make ledgers append-only** (loyalty, stock, payments, invoice lines, events, audit, price history).
- **RBAC:** 34 permission keys checked server-side on every endpoint; four-eyes PIN approval for voids of started items, unpaid table close, big discounts, cash variances, large stock adjustments and expenses.

## Configuration notes
- **Email:** set `SMTP_HOST/PORT/USER/PASSWORD/FROM` in `backend/.env` (Gmail app password, Zoho, Mailgun SMTP…). Without it, messages are stored as **Simulated** in the Mailbox. Nothing claims to be sent when it wasn't.
- **WhatsApp:** messages and OTPs are recorded, but sending needs a WhatsApp Business API provider (not integrated). Until then, with `OTP_DEV_MODE=true` the code is shown on screen. **Set `OTP_DEV_MODE=false` in production** once SMTP/WhatsApp delivery is connected.
- **Secrets:** `backend/.env` contains your Neon password and a JWT secret. Rotate the JWT secret before going live, and don't commit `.env` (it's in `.gitignore`).

## Not built (from the PRD/TDD) — honest scope
- Offline **edge gateway**, LAN sync, outbox replay and printer spooling (FR-041–044). The app is cloud-only; it shows an offline banner but cannot take orders without internet.
- Live bKash/Nagad/card **gateway integration**: payments are recorded with the provider's transaction ID; there are no webhooks.
- PostgreSQL RLS and PII encryption at rest (isolation is enforced in the application layer); delivery-app connectors; CCTV (P3); table-release forecasting; SaaS billing.
- VAT rates and the Mushak format are sample configuration. Confirm them with a VAT adviser before claiming NBR compliance.
- Real-time uses polling (KDS 4s, waiter 5s, guest 8s), not WebSockets.

## Deploy

### Docker (local)
```bash
docker compose up --build        # http://localhost:8000 — uses backend/.env for DATABASE_URL etc.
```
The image builds the React app, then FastAPI serves the API and the frontend from one container. On start, `backend/start.sh` runs `alembic upgrade head`, seeds the demo if `SEED_DEMO=true`, and then starts uvicorn on `$PORT`.

### Render
Render runs a **Dockerfile**, not docker-compose. `render.yaml` points Render at the same Dockerfile.
1. Render dashboard → **New → Blueprint** → connect `bappyBDN/Restro_nex` → Apply.
2. Fill in `DATABASE_URL` (Neon connection string) and SMTP details if you have them. `JWT_SECRET` is generated automatically. The blueprint sets `PUBLIC_APP_URL` and `CORS_ORIGINS` to `https://restro-nex.onrender.com`; change both if you use a different domain.
3. For the first deploy only, set `SEED_DEMO=true` to load the demo restaurant, then set it back to `false`.
4. For an existing service, confirm `PUBLIC_APP_URL=https://restro-nex.onrender.com` in Render's Environment tab and deploy the updated code. If this setting is missing or still points to localhost, the backend uses Render's automatic `RENDER_EXTERNAL_URL`. An explicit public/custom domain takes precedence.
5. Open **Tables → Print QR codes** after deployment and reprint any stickers containing localhost. Existing table tokens are preserved; there is no need to rotate QR codes. Scan a new code on your phone to confirm it opens the deployed `/m/...` guest menu.

URL regression checks (no running database needed): `cd backend` then `python -m unittest discover -s tests -p test_public_url.py -v`.

Notes: the free plan sleeps when idle, which pauses the background worker (task escalation, email delivery). Use Starter or higher for a restaurant in service.

## Real-time alerts & sounds

Guest requests (call waiter, water, table cleaning, bill) and new kitchen orders reach staff instantly over a
WebSocket with a loud alert sound; managers switch each type on/off in **Settings → Alerts & sounds**.
Custom sounds go in `frontend/public/sounds/` as `service-alert.mp3|wav` and `kitchen-order.mp3|wav`.
Details: [docs/REALTIME_ALERTS.md](docs/REALTIME_ALERTS.md).

## Guest QR: seating & reservations
The guest page (`/m/<table-code>`) has four tabs: **Menu**, **Seating**, **My order** and **Rewards**.

- **Seating** shows each table as available, occupied or reserved, based on live table sessions and confirmed bookings. Guests never see bills or names.
- **Guests request a booking:** date, time, party size, preferred table and contact details. Requests are checked against overlapping bookings (2-hour slot), opening hours (11:00–22:30), and the number of upcoming bookings per phone (at most 3). Tables with guests right now are skipped for bookings starting within two hours.
- **Staff handle bookings** in **Tables → Reservations**: Confirm, Seat now (opens the table), No-show or Cancel, plus "New reservation" for phone bookings. Confirming or cancelling queues a WhatsApp message to the guest in the Mailbox.
- **Rewards members** get their name and phone pre-filled. Reservation references are kept on the guest's phone, so they can check the status later.

## খবর নিন · Business Insights (RestroNex AI Copilot)

Owners (and accountants; managers without money figures) can ask business questions in Bangla or English, by voice or text, at
**/app/insights**. Every figure is read from the restaurant's own database through a private MCP tool layer and is never generated
by the LLM. See **[docs/AI_COPILOT.md](docs/AI_COPILOT.md)** for architecture, tools, metric definitions, security and deployment.

Quick setup: add `DEEPSEEK_API_KEY` and `GROQ_API_KEYS` (and optionally `AZURE_SPEECH_KEY` / `AZURE_SPEECH_REGION` for the
Bangla voice) to `backend/.env` locally or to the Render dashboard. Run the AI test suite with `cd backend && python -m pytest`
(it creates an isolated `<db>_ai_test` database; your live data is never touched).
