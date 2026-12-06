# 08 — Session Handoff

## UPDATE 2026-12-06 — Implementation mission, Phase A (audit) complete; awaiting owner decisions
**New mission scope (owner's brief):** frontend-only redesign of `/m/:qr`. **No backend, API, schema, auth, pricing, or localStorage key/shape changes.** No new branding DB fields: themes use existing data only (wordmark from `restaurant.name`, presets in frontend). POS/admin must stay unchanged.

**Environment check (verified):**
- Not a git repo. No `CLAUDE.md`. No `backend/.env`. No `frontend/node_modules`.
- Node 22.12 / npm 10.9 / Python 3.12.8 available. Docker 29.9 installed but **the daemon is not running**. No local Postgres.
- Ports 5173/8000/5432 free. MCP: **Playwright MCP not installed**. A Neon plugin MCP exists but needs authentication.
- Skills installed project-scoped (`.claude/skills`, `skills-lock.json`): `design-taste-frontend` (tasteskill 2.5.1), `impeccable` 4.13.1, `web-design-guidelines` 1.1.0, plus plugin `emil@emilkowalski` (animate, gestures, apple-design, review/improve animations, mobile-native, fix-layout-shift…). `settings.local.json` registers no hooks. Caveat: tasteskill declares a skill-scoped hook (`scripts/gate.mjs`) that runs while the skill is active, and its photo pipeline uses *stand-in stock photography*. **Do not use that pipeline**: the owner forbids presenting invented images as dishes.
- Seed is idempotent (`python -m app.seed` skips if the demo exists; only `--reset` wipes). Dish photos are fetched from Wikimedia Commons **at seed time** (needs internet).

**Skill responsibilities (agreed plan):** tasteskill = art-direction critique and anti-template review only (its marketing-site rules such as "one section per screen" don't fit an ordering app). impeccable = critique/typeset/distill/polish/audit. emil = motion: animate, gestures (sheet), review-animations, mobile-native, fix-layout-shift. web-design-guidelines = final a11y/responsive gate.

**Blocked on:** (1) a runnable dev DB (recommended: start Docker Desktop, then an isolated `postgres:16` container plus a *new* `backend/.env` pointing at it); (2) approval to add Playwright MCP (or use `npx playwright` from the scratchpad without changing project deps); (3) approval for `git init` and a baseline commit; (4) running `npm install` / `pip install -r requirements.txt` (existing lockfiles, no new deps).


_Last updated: 2026-12-06 (investigation session; no source code modified)._

## One-paragraph understanding
RestoNex is a multi-tenant restaurant operating platform for Bangladesh. The backend is FastAPI + SQLAlchemy 2 + Alembic on Neon Postgres, with APScheduler and an AI copilot. The frontend is a React 18 + Vite SPA with one global CSS file. FastAPI serves the built SPA, deployed via Docker on Render. Guests scan a table QR (`/m/:qr_token`) and get a no-signup, bilingual (EN/BN) menu. Their orders go into the same order engine as the POS (idempotent, priced server-side), then to the KDS, then to waiter tasks. Guests can call a waiter, ask for water or request the bill, track item status (10 s polling), view live seating, request reservations, and join an OTP rewards card. Guests cannot pay online. The entire guest UI lives in **`frontend/src/pages/guest/GuestMenu.jsx`** (650 lines), styled by `.gx-*` rules in `frontend/src/styles.css` L719–872, with customisation from `components/ItemOptions.jsx` (shared with POS).

## Phases completed
- [x] 1 Repository discovery → `01-project-architecture.md`
- [x] 2 Application and journey understanding → `01`, `03-user-flow-analysis.md`
- [x] 3 Frontend audit → `02-frontend-audit.md`
- [x] 4 Design directions → `04-design-directions.md` (no live website browsing was done)
- [x] 5 Skills research → `05-free-skills-research.md`
- [x] 6 MCP research → `06-mcp-tools-research.md`
- [x] 7 Roadmap → `07-redesign-roadmap.md`

## Not verified / limitations
- The app was **not run** (no `backend/.env`, no `node_modules`). There are no screenshots. All UI findings are from code.
- Not a git repo, so there is no history.
- PRD/TDD `.docx` files and `RestoNex_Prototype.html` were only skimmed (the prototype is purple-themed; the current app is green).
- Staff pages were skimmed, not audited in depth (out of the main scope).
- Skills: emil/taste/uizze/agent-browser are unverified. Impeccable's binary and the ui-ux-pro-max scripts were not inspected.

## Decisions needed from the owner
1. **Branding data:** approve an *additive* `branding` JSON field on tenants (or branches) + `restaurant.branding` in `GET /public/qr` + a Settings form? (Recommended. Otherwise only default presets are possible.)
2. **Additive API fields** for the guest ETA (`placed_at`/`due_at` per item in `_order_card`) and a tenant id/slug in `/public/qr` (to fix `rnx_cust_${name}` keying).
3. **Visual direction:** confirm Direction A "Printed Menu" as the default (with the featured rail and a dark "Evening" preset).
4. **Font pairing:** approve trying Fraunces/Newsreader + Tiro Bangla/Noto Serif Bengali with Inter + Hind Siliguri.
5. **Tooling:** approve installing Playwright MCP; the skills web-design-guidelines and impeccable (telemetry off); and dev deps Vitest/RTL/@playwright/test/ESLint.
6. **Dev database:** which DB to use for running and seeding (must not be production; `seed --reset` wipes data).
7. Bottom nav contents: Menu · Orders · Rewards (seating moved to the masthead or menu footer)? Or keep 4 items?
8. Is guest online payment in scope later? (It affects checkout layout but is not part of this redesign.)

## Must not break (contract checklist)
- **URL `/m/:qr`**: printed QR stickers depend on it.
- localStorage/sessionStorage keys and shapes: `rnx_guest_${qr}` (guest token), `rnx_cart_${qr}` (array of lines `{key, menu_item_id, variant_id, option_ids, qty, note, name, name_bn, detail, unit, _st}`), `rnx_cust_${restaurant.name}` (customer JWT), `rnx_res_${qr}` (≤5 reservations), `rnx_lang`, `sessionStorage rnx_join_seen_${qr}`.
- Headers: `X-Guest-Token`, `X-Customer-Token`, `Idempotency-Key`. **Regenerate the idempotency key only after a successful order** (retries must reuse it).
- On 401 from `/public/session`: clear the guest token and restart the session. On `ITEM_SOLD_OUT`: refetch the menu.
- Ordering disabled when `closed` is set or `table_state === "CLOSED"`. Browse and reserve still work.
- `BILL_REQUEST` moves the table to BILLING (server side). The UI should add a confirm step, not change the semantics.
- Money in paisa. `tk()` formatting. Client totals must match `services/pricing.calc_bill` (SC → VAT → round half-up to ৳1).
- `components/ItemOptions.jsx` and `.qty`/`.sheet` CSS are **used by POS**. Fork the guest presentation instead of editing them in place.
- OTP dev-mode code display (`sent.dev_code`) must remain while `OTP_DEV_MODE=true`.
- Image credit text must remain visible on the dish detail (CC BY/BY-SA licence requirement).
- Bangla must work everywhere (all new strings go in both languages).

## Exact next steps for the next session
1. Read `08` (this file), then `02` §B and `07`.
2. Ask the owner the decisions above (at least 1, 3, 5, 6) before installing anything or touching code.
3. Phase 0: set up the dev DB and `.env`, `pip install`, `alembic upgrade head`, `python -m app.seed`, `npm install`, run both servers. Install Playwright MCP (`claude mcp add playwright npx @playwright/mcp@latest`). Capture the baseline screenshots listed in `07` Phase 0.
4. Optionally run `impeccable critique` (if approved) on the running guest menu to cross-check `02`.
5. Start Phase 1 (pure refactor + routes + i18n merge) on a branch: initialise git first (`git init`, initial commit of the current tree) so every phase is reviewable and reversible.
