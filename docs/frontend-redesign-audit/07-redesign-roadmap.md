# 07 — Redesign Roadmap

Ordered plan. Each phase should end with: Playwright screenshots (360/390/430 px, EN and BN), the guest journey click-through, a `web-design-guidelines` review, and the backend smoke test still passing (`python backend/tests/smoke_test.py`, which **writes data**, so run it only on a dev DB).

## Component disposition

| Existing | Decision | Notes |
|---|---|---|
| `GuestMenu.jsx` root state + effects (session start/restore, polling, link card, idempotent place, request) | **Refactor** (extract into hooks unchanged) | `useGuestSession(qr)`, `useCart(qr)`, `useGuestRequests()`. Logic copied verbatim, then covered by tests |
| `X` copy dictionary | **Replace** (merge into `lib/i18n.jsx` under `guest.*`) | Add the missing BN strings (see 02 §C3) |
| `Ico` / `P` icon map | **Retain + reuse** (move to `guest/icons.jsx`) | Prune decorative icons |
| `Dish` | **Replace** | `DishRow` (editorial) + `FeatureTile` (rail) |
| Item sheet markup | **Replace** with `<Sheet>` + `ItemDetail` | |
| `OptionsBody`, `QtyAdd` (`components/ItemOptions.jsx`) | **Keep for POS, fork the presentation for the guest** | Keep `initialSel`, `unitPrice`, `summary`, `missingRequired`, `toLine` shared and unchanged. A new `guest/OptionGroup.jsx` and `Stepper` |
| `CartView` | **Redesign** | Line edit (reuse `_st`), remove, thumbnails, estimated totals |
| `MyOrder` | **Redesign** | Step line, ETA, guest status labels (stop using admin `Status`) |
| `Seating`, `SeatGlyph`, `Reserve`, `Select` | **Restyle**, logic retained | Neutral occupied state, keep native selects |
| `JoinPanel`, `CardScreen` | **Restyle** + change the trigger timing | Loyalty card is the one place for a "card" object |
| `.gx-*` CSS block | **Replace** with `guest.css` (tokens + components) | Delete dead `.guest-shell/.g-head/.gm-*` |
| `ui.jsx` `Thumb` | **Reuse**, extend (`srcset`, aspect box) | Shared with admin, so changes must be backward compatible |
| `ui.jsx` toasts | **Reuse provider**, add a guest positioning variant | |

## Phases

### Phase 0 — Environment & safety net *(blocking)*
- Create a dev DB (Neon branch or local Postgres), `.env`, seed, run both servers.
- Install Playwright MCP (approved list only). Capture **baseline screenshots** of: menu (open table), menu (closed table / `TABLE_NOT_OPEN`), item sheet with options, cart, order placed, My order with live items, seating, reserve, join OTP, card screen, BN variants.
- Write `docs/frontend-redesign-audit/baseline/` notes (screenshots may live in the scratchpad or a `docs/.../baseline` folder; agree on this with the owner).
- *Optional, needs approval:* add Vitest + RTL and a Playwright spec for the guest journey.
- **Exit:** the journey runs end-to-end locally and the baseline is captured.

### Phase 1 — Structural refactor (no visual change)
- Split `GuestMenu.jsx` into `pages/guest/` modules and hooks. Unify i18n.
- Introduce nested routes under `/m/:qr` (`/cart`, `/orders`, `/seating`, `/seating/reserve`, `/rewards`) plus `?item=` for the sheet. `/m/:qr` stays the canonical entry.
- Preserve every localStorage key and value shape (see 08 §Must not break).
- **Exit:** pixel-equivalent to baseline (except back-button behaviour now works). Smoke test passes.
- *Depends on:* Phase 0.

### Phase 2 — Guest design system
- `guest.css` semantic tokens + `GuestThemeProvider` (preset "paper" default, "evening" preset). Type scale (e.g. 12/14/16/18/22/28/36), spacing scale, rule/line tokens, motion tokens.
- Fonts: choose the EN+BN pair, self-host or `display=swap`, load only the needed weights.
- Primitives: `Button` (primary/quiet), `Sheet`, `Stepper`, `CategoryBar`, `SectionHeader`, `PriceTag`, `DietMarks`, `StatusSteps`, `Toast` placement, `Skeleton`.
- **Exit:** a primitives demo route (dev-only) reviewed with `frontend-design` / `impeccable critique`.

### Phase 3 — Menu screen (highest impact)
1. Masthead: branding, table chip, language switch, service entry.
2. Service sheet (waiter, water, bill with confirm and pending state).
3. Sticky category bar + full sectioned menu with scroll-spy. Search as an overlay.
4. Featured rail (conditional on photos).
5. `DishRow` with add control, in-cart count, sold-out state.
- **Exit:** first dish visible in the first viewport at 390×844.

### Phase 4 — Item detail & customisation
- `ItemDetail` in `<Sheet>`, `OptionGroup` (fieldset/radio/checkbox), note field, sticky footer with stepper + live price, required-option guidance.
- Verify POS is visually unchanged (it still uses the old `OptionsBody`).

### Phase 5 — Cart bar & checkout
- Unified bottom bar (nav + cart summary). Cart review page: edit/remove lines, order note, estimated totals labelled as such, place order, sold-out line highlighting on `ITEM_SOLD_OUT`.
- Order-placed confirmation with time and an estimate.

### Phase 6 — Order tracking
- Per-order step line, item list, running bill, contextual service actions. Polling cadence tuned (M9).
- *Optional additive API:* expose `due_at`/`placed_at` per item in `_order_card` for a true ETA (needs approval).

### Phase 7 — Seating, reservations, rewards
- Restyle seating (neutral occupied) and reserve. Loyalty card as a themed object. Join-prompt trigger moved to after add-to-cart or after an order.

### Phase 8 — Multi-restaurant branding *(needs backend decision)*
- Additive `branding` JSON column + `restaurant.branding` in `GET /public/qr` + Settings → Branding (logo/cover via the existing image upload, accent with contrast check, preset, display font).
- Fix `rnx_cust_${name}` keying (with migration of the old key).
- `theme-color` meta follows the theme.

### Phase 9 — QA & polish
- `web-design-guidelines` + `impeccable audit/polish`. Chrome DevTools MCP performance trace on throttled mobile (LCP, CLS, font loading). Keyboard and screen-reader pass (TalkBack). Reduced motion. BN typography review with a native reader.
- Remove dead CSS. Reconcile `format.js BRAND` and the README polling note.

## Dependency graph
```
P0 ─► P1 ─► P2 ─► P3 ─► P4 ─► P5 ─► P6
                    └──► P7
P8 (backend approval) can run in parallel after P2; P9 last.
```

## Effort (rough, one developer + Claude)
P0 0.5–1 d · P1 1–1.5 d · P2 1.5 d · P3 2 d · P4 1 d · P5 1 d · P6 0.5–1 d · P7 1 d · P8 1–1.5 d · P9 1 d.
