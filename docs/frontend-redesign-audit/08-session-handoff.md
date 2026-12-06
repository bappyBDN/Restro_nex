# UPDATE 2026-12-06 (3) — Guest look replaced with the owner's "Oak & Ember" reference + filters + glass

The owner did not like the Printed Menu look and supplied `docs/reference-images-for-frontend-redesign/oak-and-ember/`
(HTML/CSS + wood backdrop + fonts). The guest UI now follows it. **That reference is the design source of truth**;
the Printed Menu direction in 04 §6 is superseded.

## Completed
- Look: dark wood backdrop (`assets/wood.jpg`, from the reference), cream cards, ember `#a7482d` actions, forest `#425e45`
  feature cards; Fraunces 600 + DM Sans bundled locally (OFL, from the reference), Tiro Bangla / Hind Siliguri for Bangla.
  The real restaurant name/branch replace "oak & ember" (the name is not lower-cased).
- Menu: sticky glass header (brand, Service bell, table chip → seating), intro on the wood, search with filter button,
  chip row, deals banner, sticky glass category bar (scroll-spy, sliding underline), "The crowd favourites" lead section,
  2-column photo cards (3 at ≥600px), set-menu feature cards, note card. Add "+" sits on the photo and morphs into a stepper.
- Filters (`filters.js`): chips All items / Deals / Set menus / Vegetarian / Halal / Spicy / New; filter sheet with the same
  plus sort (recommended, price ↑, price ↓) and "available now only"; search respects filters; empty states; "Clear filters".
- Orders: Current/Past segmented control, forest status card (order no., status pill, ready-around time, 4-step bar),
  cream "On your table soon" card with thumbnails, bill card, "Need anything else?" and "Request bill" rows.
- Cart, seating (current-table card, room cards with legend + tile grid), reservations, rewards (club card, join card,
  note), member card restyled. Service / item / filter / sent sheets are cream.
- Glass: real `backdrop-filter` on header, category bar, dock, photo badges, add buttons/stepper; fake glass (gradient +
  hairline + inner highlight, no blur) on cards. `theme.js glassMode()` turns real blur off (solid tints, `data-glass="lite"`)
  on deviceMemory ≤ 2 GB, ≤ 4 cores, `prefers-reduced-transparency`, or no backdrop-filter support. `?glass=on|off` forces it.
- Bug fixed during testing: the hidden cart bar slid over the bottom nav and swallowed taps (now below the nav, `pointer-events: none` when hidden).

## How the filters get their data (frontend-only; no backend change)
- **Set menus** = dishes in a category named like "Set Menus / Combos / Platters / Thali / সেট মেনু" (or tagged `set`/`combo`).
- **Deals** = dishes in a category named like "Deals / Offers / Discounts / অফার / ছাড়" (or tagged `deal`/`offer`/`discount`).
- Chips and the banner appear only when such dishes exist. **The current dev DB has none**, so on the live URL the
  Deals / Set menus chips are hidden until the admin creates those categories (Menu → categories/items already supports it).
- I tried to create demo Set Menus/Deals items through the admin API; logging in as the dev owner was blocked by the
  permission check, so nothing was created. Screenshots tagged `-fixture` use a **test-only** response fixture inside
  Playwright (2 sets, 2 deals); the app never uses it.
- A "was" price / "% OFF" is shown only if the API sends `compare_at_price_paisa` (it does not today) — see backend requests.

## Tests (this update)
- Screenshots `screenshots/v2-oak/`: 360/390/430/768/1024/1440 × EN/BN with fixture, 390 EN real data, 390 EN `glass=off`.
  0 console errors, 0 horizontal overflow on every screen.
- Regression on real data: Vegetarian chip (8 dishes, all veg), sort low→high, clear filters, search hit/miss, quick add +
  stepper, `rnx_cart` line shape unchanged, `?item=` + back, cart total ৳252, **real order #0007 sent** (Idempotency-Key +
  X-Guest-Token), seen on `/api/kitchen`; tracking; water request; bill confirmation declined. Production build passes.
- Not re-verified this run: staff task list (the available staff token lacks `tasks.use`).

## Future backend requests (need approval; NOT implemented)
1. `compare_at_price_paisa` per item/variant (+ optional `deal_ends_at`) for real strike-through discounts.
2. Admin-creatable menu tags (today tags are fixed at tenant setup), so `set`/`deal` tags could be used instead of category names.
3. Structured set-menu components (which dishes, quantities) so savings could be computed instead of written in the description.
4. Unchanged from before: branding JSON, per-item `due_at`, tenant slug for the `rnx_cust` key.

# UPDATE 2026-12-06 (2) — Guest redesign built: phases 1–10 implemented, regression passed

## Completed
- Guest QR experience (`/m/:qr`) rebuilt as the **Printed Menu** system: card-stock ground, ink, one restaurant spot colour (Spice Garden green `#1F5A43`), Young Serif + Tiro Bangla for content, Inter + Hind Siliguri for every control/price. Evening dark preset via `?theme=evening`.
- All 10 surfaces in the brief's order: menu page, masthead (table chip, language, Service), sticky category bar with scroll-spy + sliding underline + search, "Popular here" photo rail, printed dish rows (dotted price leaders, square photos, one feature photo per section that does not repeat the rail), item detail sheet (drag-to-dismiss, focus trap, Esc, back button via `?item=`), guest option groups (POS `OptionsBody` untouched), Add → inline stepper morph, cart (edit/remove/note, totals), send-to-kitchen + "sent" sheet with approximate ready time, order tracking (4-step progress, per-item status, bill so far), Service sheet (waiter/water/bill with confirmation and "requested N min ago"), seating floor + reservations, rewards join (OTP) + card.
- Nested routes: `/m/:qr`, `/cart`, `/orders`, `/seating`, `/seating/reserve`, `/rewards`. The back button works throughout.
- The timed 4-second rewards popup was removed; joining is offered after an order is sent and from the cart.
- Toasts moved to the top centre (they no longer cover the cart bar).

## Files
- New: `frontend/src/pages/guest/{copy.js, theme.js, icons.jsx, kit.jsx, parts.jsx, MenuScreen.jsx, ItemSheet.jsx, CartScreen.jsx, OrdersScreen.jsx, ServiceSheet.jsx, SeatingScreen.jsx, RewardsScreen.jsx, guest.css}`
- Rewritten: `frontend/src/pages/guest/GuestMenu.jsx` (shell: state + routing; session/cart/order/request logic carried over unchanged)
- `frontend/src/App.jsx`: route `/m/:qr` → `/m/:qr/*` (one line)
- `frontend/src/styles.css`: removed the old guest-only `.gx*` block (lines 719–872; it was used by nothing else). Replaced by the scoped `guest.css`, which is loaded only in the guest chunk.
- **Not touched:** backend (git diff empty), `components/ItemOptions.jsx`, `components/ui.jsx`, `lib/*`, POS, admin.

## Preserved contracts (verified)
- Storage keys/shapes unchanged: `rnx_guest_${qr}`, `rnx_cart_${qr}` (line keys verified: key, menu_item_id, variant_id, option_ids, qty, note, name, name_bn, detail, unit, _st), `rnx_cust_${restaurant}`, `rnx_res_${qr}`, `rnx_lang`, sessionStorage `rnx_join_seen_${qr}`.
- Headers: `X-Guest-Token`, `X-Customer-Token`, `Idempotency-Key` (regenerated only after a successful order). 401 → session restart; `ITEM_SOLD_OUT` → menu refetch. Client totals use the same formula.

## Tests performed
- Screenshots (Playwright Chromium, DPR 2): 360/390/430/768/1024/1440 × EN/BN, plus 390 evening. In `docs/frontend-redesign-audit/screenshots/v1/` (baseline in `screenshots/baseline/`). No console errors and no horizontal overflow at any width.
- E2E on the dev DB (`scratchpad/pw-scripts/e2e.cjs`): quick add → stepper → `?item=` sheet + back closes → `/cart` → real order #0005 sent with idempotency + guest headers → `/orders` tracking → live strip → water request → bill confirmation declined (no request sent). Staff side: the order appears on `/api/kitchen`, and the WATER task is in `/api/tasks`.
- POS `/app/pos` screenshot: renders unchanged, no errors.
- `vite build` passes. The guest chunk is 66 kB (22.6 kB gzip).

## Design decisions
- Fonts: Young Serif + Tiro Bangla (SIL OFL, Google Fonts, `display=swap`, injected only on the guest route). Young Serif stays first in the stack so Latin names keep one face in Bangla mode.
- Numbers (counts, points) use the UI font: Young Serif's old-style numerals read poorly as data.
- The theme's accent is auto-darkened until it reaches 4.5:1 on paper. No `color-mix` (older Android WebViews lack it).
- Theme config is frontend-only (`theme.js` RESTAURANTS map keyed by restaurant name), because no backend branding fields exist.
- Motion follows Emil's guidance: transform/opacity only. Sheet 460 ms in (iOS-style drawer curve), 300 ms out. Cart bar 420 ms. Category underline 250 ms. Number ticks 180 ms. Press feedback 160 ms scale 0.97. Drag-to-dismiss uses a distance or velocity threshold. Reduced motion keeps fades and drops movement.

## Skills used
impeccable (direction contract, anti-default checks), design-taste-frontend (art direction only), emil:animate (motion values/recipes), web-design-guidelines (pending, Phase D).

## Remaining / next steps
1. Phase D critique pass: impeccable critique/polish/audit references, emil review-animations, web-design-guidelines, then fix the findings.
2. Real-device feel check of the sheet drag and the stepper morph (cannot be judged from screenshots).
3. OTP join and reservation flows have been screenshotted but not yet submitted end-to-end in this pass.
4. Write DESIGN.md (tokens, type, motion) for the guest system.

## Known issues
- Full-page screenshots show lazy images below the fold as empty boxes. This is a capture artifact; images load on scroll.
- In dev the session POST fires twice on load (React StrictMode double effect). This is pre-existing behaviour and harmless (`restore_token`).
- The ETA is an estimate from menu `prep_minutes` (no guest-facing due time in the API). It is labelled "about"/"around".

## Future backend requests (documented only, not implemented)
- `branding` JSON on the public restaurant payload (accent, preset, logo).
- Order `due_at`/`placed_at` per item for exact ready times.
- A tenant id/slug for the `rnx_cust_` key (currently the restaurant name).

---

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
