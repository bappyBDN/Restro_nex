# 01 — Project Architecture

_Investigation date: 2026-12-06. Code-based audit. The app was **not run**: `backend/.env` and `frontend/node_modules` are absent, and the database is a remote Neon Postgres instance. The repository is **not a git repo** (no `.git`), so "git-tracked files" could not be used. The file tree was used instead, with dependency/build folders excluded._

## 1. Stack summary

| Concern | Finding | Evidence |
|---|---|---|
| Frontend framework | React **18.3** (JSX, no TypeScript) | `frontend/package.json` |
| Build tool | Vite **5.4** + `@vitejs/plugin-react` 4.3. Dev proxy `/api → 127.0.0.1:8000` | `frontend/vite.config.js` |
| Routing | `react-router-dom` **6.28**, `BrowserRouter`. Pages lazy-loaded with `React.lazy` | `frontend/src/App.jsx` |
| State management | Local `useState` and three React contexts: `LangProvider`, `ToastProvider`/`ApprovalProvider`, `AuthProvider`. No Redux, Zustand or React Query | `src/main.jsx`, `src/lib/*.jsx` |
| Data fetching | Hand-written `fetch` wrapper `api()` (JSON, `ApiError`, bearer token), plus a `useData(fetcher, deps, {poll})` hook with polling | `src/lib/api.js`, `src/components/ui.jsx:194` |
| Styling | **One global stylesheet**, `src/styles.css` (998 lines), with CSS custom properties. No Tailwind, CSS modules or CSS-in-JS. Heavy inline `style={{}}` (GuestMenu has 40) | `src/styles.css` |
| UI component library | None. In-house `components/ui.jsx` (Modal, Toast, Status, Kpi, Thumb, Tabs, Switch, PIN approval) | |
| Icons | Inline SVG path maps: `IC` in `ui.jsx` and a separate `P` map in `GuestMenu.jsx`. No icon library | |
| Animation | CSS keyframes only (`sup` sheet slide, `tin` toast, `gxpulse`, spinners). No animation library. Has a `prefers-reduced-motion` rule | `styles.css:610` |
| Charts | Recharts 2.13 (admin only) | `components/charts.jsx` |
| QR | `qrcode.react` 4.2 (Floor page prints table QR codes) | `pages/Floor.jsx:3` |
| Fonts | Google Fonts: Inter 400–700 and Hind Siliguri 400–700, render-blocking `<link>` | `frontend/index.html` |
| i18n | Own dictionary `DICT {en, bn}` + `useLang()`. **The guest page has a second dictionary `X`** inside `GuestMenu.jsx` | `lib/i18n.jsx`, `GuestMenu.jsx:10` |
| Backend | **FastAPI 0.128.8**, Uvicorn 0.49, Pydantic 2.12, Python 3.11+ (Docker uses 3.12) | `backend/requirements.txt` |
| ORM / DB | SQLAlchemy **2.0.45** ORM, Alembic 1.17 (5 migrations), PostgreSQL via psycopg 3 (Neon) | `backend/alembic/versions/` |
| Auth (staff) | JWT (PyJWT) bearer, bcrypt passwords. RBAC with 34 permission keys. Four-eyes PIN approvals | `core/security.py`, `core/rbac.py`, `core/deps.py` |
| Auth (guest) | Opaque **guest token** (sha256-hashed in `guest_sessions`, 6 h TTL), sent as `X-Guest-Token`. Optional **customer JWT** (`kind=customer`) after OTP, sent as `X-Customer-Token` | `routers/public.py` |
| Images | Stored **in Postgres** (`menu_images.data` bytes). Pillow re-encodes uploads (max 1200 px, JPEG). Served at `/api/public/images/{id}?w=160/320/480/640/960`, `lru_cache` 256, immutable cache headers | `routers/public.py:287`, `services/images.py` |
| Background jobs | APScheduler in-process: task escalation every 10 s, email every 15 s, win-back every 30 min | `app/worker.py` |
| AI | "খবর নিন" copilot: DeepSeek/Groq LLM, MCP tool layer, Azure/Edge/gTTS voice | `app/ai/*`, `docs/AI_COPILOT.md` |
| Tests | Backend: `tests/smoke_test.py` (36 end-to-end checks against a live DB), pytest AI suite, URL unit tests. **Frontend: none** (no Vitest, ESLint, Prettier or Playwright) | `backend/tests/` |
| Package managers | npm (`package-lock.json`), pip | |
| Build/deploy | Multi-stage `Dockerfile` (node:20-alpine builds the SPA, python:3.12-slim serves API + `frontend/dist`). `docker-compose.yml`. `render.yaml` (Render, Singapore). `start.sh` runs `alembic upgrade head`, optionally seeds, then starts uvicorn | |

### Environment variable names (values not read)
`backend/.env.example`: `DATABASE_URL, JWT_SECRET, PUBLIC_APP_URL, CORS_ORIGINS, OTP_DEV_MODE, SMTP_HOST/PORT/USER/PASSWORD/FROM/TLS, AI_ENABLED, AI_DB_ROLE, DEEPSEEK_API_KEY, DEEPSEEK_MODEL, GROQ_API_KEYS, GROQ_CHAT_MODEL, GROQ_STT_MODEL, AI_PRIMARY_PROVIDER, HF_TOKEN, HF_TTS_*, AZURE_SPEECH_KEY/REGION, AZURE_TTS_VOICE_BN, AI_PLAN_LIMITS, AI_MONTHLY_BUDGET_USD, TTS_ENGINES, EDGE_TTS_VOICE_BN`. Docker adds `PORT`, `SEED_DEMO` and `RUN_WORKER`.

## 2. Repository layout

```
backend/
  app/main.py              FastAPI app, error envelope {"error":{code,message,details}}, SPA fallback
  app/core/                config, db session, deps (Actor, get_owned, ApiError), rbac, security, utils
  app/models/              one file per bounded context (tenancy, floor, catalog, ordering, billing,
                           customers, marketing, inventory, finance, access, ai)
  app/routers/             HTTP: auth, staff, settings, menu, floor, orders, billing, public,
                           reservations, customers, mailbox, inventory, finance, dashboard, insights
  app/services/            domain: pricing, orders, tasks, billing, loyalty, identity(OTP), mailer,
                           inventory, images, tenant_setup
  app/ai/                  copilot (agent, tools, MCP server, speech, quota)
  app/seed.py              demo tenant "Spice Garden · Gulshan" + 30 days of sales
  alembic/                 5 migrations (initial, AI tables, reservations, menu images/payment settings,
                           append-only ledgers via DB triggers)
frontend/src/
  App.jsx                  routes: "/", "/m/:qr" (guest), "/login", "/signup", "/app/*" (staff)
  components/              ui.jsx, Layout.jsx (staff shell), ItemOptions.jsx (shared POS + guest),
                           PayModal.jsx, Receipt.jsx, charts.jsx
  lib/                     api.js, auth.jsx, i18n.jsx, format.js (money in paisa, ৳ lakh grouping)
  pages/                   staff pages (Dashboard, Sales, Pos, Orders, Floor, Waiter, Kitchen, Menu,
                           Customers, Mailbox, Inventory, Finance, Insights, Settings, Staff, Login,
                           Signup, Landing)
  pages/guest/GuestMenu.jsx  ENTIRE customer QR experience in one 650-line file
  styles.css               all styles (admin + landing + login + guest + AI)
RestoNex_Prototype.html    original purple prototype (design source of the PRD)
*.docx                     PRD v2 and TDD v1 (not opened in this session)
```

## 3. Module responsibilities

| # | Module | Backend | Frontend | Status |
|---|---|---|---|---|
| 1 | Customer QR ordering | `routers/public.py` | `pages/guest/GuestMenu.jsx` | Implemented |
| 2 | Restaurant info and branding | `Tenant.name`, `Branch.name/address/phone` only | Logo = first letter of the name | **Branding missing**: no logo, colour, cover image or theme fields anywhere in the schema |
| 3 | Table identification and session | `DiningTable.qr_token` (unique), `TableSession` (one active per table, partial unique index), `GuestSession` (hashed token, 6 h TTL, restore on refresh) | `startSession` / `loadSession` in GuestMenu | Implemented |
| 4 | Menu categories and items | `MenuCategory`, `MenuItem` (bilingual, emoji, image, allergens, prep_minutes, availability), `MenuTag` M:N, `serialize_menu(public=True)` | Category chips + list | Implemented |
| 5 | Customisation and add-ons | `ItemVariant` (sizes), `ModifierGroup` (single/multi, required, max_select), `ModifierOption` (price delta), priced server-side in `services/pricing.price_lines` | `components/ItemOptions.jsx` (shared with POS) | Implemented |
| 6 | Cart | No server cart | `localStorage rnx_cart_${qr}`, per-phone | Client-only. **No shared table cart** |
| 7 | Order placement | `POST /public/orders`: idempotent via `Idempotency-Key`, rate limit 6 per 10 min per guest, `place_order()` atomic, per-day order numbers | `place()` | Implemented |
| 8 | Order tracking | `GET /public/session`: orders + item statuses + running bill. Status derived from item states | `MyOrder`, polling every 10 s | Implemented (polling; no ETA shown although `due_at` exists) |
| 9 | Seating / floor plan | `reservations.floor_status`, `GET /public/qr/{t}/seating` (available/occupied/reserved, no PII) | `Seating` | Implemented (a list of tiles, not a spatial plan; no table coordinates in the schema) |
| 10 | Reservations | `GET availability`, `POST reservations`, status lookup. Hours 11:00–22:30, 2 h slot, max 3 per phone | `Reserve` | Implemented |
| 11 | Waiter requests | `POST /public/requests` with type `CALL_WAITER` or `WATER` creates a `ServiceTask` (auto-assign, ack deadline, escalation, repeat_count) | Quick action buttons | Implemented |
| 12 | Bill requests | Same endpoint, `BILL_REQUEST`. **Also sets table state to `BILLING`** | Quick action button (no confirm step) | Implemented |
| 13 | Payment | Staff-side only: `routers/billing.py`, `PayModal` (cash, bKash, Nagad, Bangla QR, card with TrxID, split tender). No gateway, no webhooks | Guest cannot pay | **Guest online payment missing** |
| 14 | Customer rewards | OTP (email/WhatsApp; dev mode shows the code), `Customer`, loyalty ledger (append-only), tiers, offers. Points posted after payment | `JoinPanel`, `CardScreen`, auto popup after 4 s | Implemented |
| 15 | Restaurant admin | Menu, Settings, Staff/Roles, Customers, Mailbox, Inventory, Finance, Dashboard, Insights | `/app/*` pages | Implemented |
| 16 | Kitchen / waiter workflows | `GET /kitchen` (tickets per station, lanes), item transitions PLACED→PREPARING→READY→SERVED, `ServiceTask` RUN_FOOD, escalation worker | `Kitchen.jsx` (poll 4 s), `Waiter.jsx` (poll 5 s) | Implemented |

## 4. Public (guest) API contract: preserve exactly

| Method & path | Headers | Returns / notes |
|---|---|---|
| `GET /api/public/qr/{qr_token}` | none | `{restaurant{name,branch,address,phone}, table{code,capacity}, session{open,state}, policy{vat_rate_bp,service_charge_bp,qr_auto_open}, menu_version, menu{categories[],tags[],items[]}}`. 404 `QR_INVALID` |
| `POST /api/public/qr/{qr}/session` | `X-Customer-Token?` | body `{restore_token}` returns `{guest_token, restored, table_state}`. 409 `TABLE_NOT_OPEN` / `TABLE_SESSION_INACTIVE` |
| `GET /api/public/session` | `X-Guest-Token` | `{table_state, orders[{id,public_no,status,is_paid,mine,created_at,items[{name,name_bn,detail,qty,status,line_total_paisa}]}], bill{subtotal,service_charge,vat,rounding,total,...}, customer}`. 401 restarts the session |
| `POST /api/public/orders` | `X-Guest-Token`, **`Idempotency-Key`** | body `{lines[{menu_item_id,variant_id,option_ids[],qty(1–20),note}], note, guest_label}`. Errors include `ITEM_SOLD_OUT`, `RATE_LIMITED` |
| `POST /api/public/requests` | `X-Guest-Token` | `{type: CALL_WAITER, WATER or BILL_REQUEST}` returns `{ok, repeat_count}` |
| `POST /api/public/otp/start`, `/otp/verify` | `X-Guest-Token` | verify returns `{customer_token, created, card}` |
| `GET/PATCH /api/public/me`, `POST /api/public/me/link` | `X-Customer-Token` (+ guest) | card, offers, history |
| `GET /api/public/qr/{qr}/seating`, `/availability?day&at&guests`, `/reservation-contact`, `POST /reservations`, `GET /reservations/{code}` | `X-Customer-Token?` | reservations |
| `GET /api/public/images/{id}?w=` | none | JPEG, immutable cache |

Menu item shape (public): `id, category_id, name_en, name_bn, description_en, description_bn, emoji, image_url, image_credit, allergens, base_price_paisa, price_from_paisa, is_available, prep_minutes, tags[keys], variants[{id,name,price_paisa}], groups[{id,name_en,name_bn,selection,is_required,max_select,options[{id,name,price_delta_paisa}]}]`.

## 5. Cross-cutting invariants

- **Money is integer paisa** everywhere. `tk()` formats with lakh grouping. Server order of operations: lines → discount → service charge → VAT → round half-up to ৳1 (`services/pricing.py`). The guest cart **re-implements** this on the client (`GuestMenu.jsx:147–180`).
- Multi-tenant shared schema (`tenant_id` on every row, `get_owned()` 404s cross-tenant IDs).
- Order/ledger integrity is enforced in the DB (unique idempotency key, append-only triggers, hash-chained invoices).
- Real-time is **polling**: guest 10 s (README says 8 s, a mismatch), KDS 4 s, waiter 5 s.
- Bangladesh time (`Asia/Dhaka`). Opening hours 11:00–22:30 are **hard-coded in both** `reservations.py:28` and `GuestMenu.jsx:65`.
