# 03 — Customer User-Flow Analysis

All references are to `frontend/src/pages/guest/GuestMenu.jsx` unless stated. Line numbers are as of 2026-12-06.

## Journey trace

| Step | Frontend | API | Backend handler / data | Status |
|---|---|---|---|---|
| 1. QR scan | Printed QR encodes `{PUBLIC_APP_URL}/m/{qr_token}`, generated in `pages/Floor.jsx:219` and listed in `Settings.jsx:132` | n/a | `DiningTable.qr_token` (rotatable via `POST /floor/tables/{id}/rotate-qr`) | Done |
| 2. Table identification | `useParams().qr`. `GET /public/qr/{qr}` on mount (L106). Spinner until loaded (L175). Fatal message on 404 (L174) | `GET /api/public/qr/{qr}` | `public.scan`: table + branch + tenant + whole public menu | Done |
| 3. Customer session | `startSession()` (L107) posts the stored `rnx_guest_${qr}` as `restore_token`. Stores the new token. On 409 sets `closed` (ordering disabled, browse only) | `POST /public/qr/{qr}/session` | Restores the token if bound to the live `TableSession`. Otherwise auto-opens the table when `branch.qr_auto_open`, else 409 `TABLE_NOT_OPEN` | Done |
| 3b. Session polling | `loadSession()` + `loadSeating()` every 10 s while the tab is visible (L125). 401 clears the token and restarts | `GET /public/session`, `GET /public/qr/{qr}/seating` | | Done (seating is polled even when not viewed) |
| 3c. Returning member | Customer JWT in `localStorage rnx_cust_${restaurant.name}`. If the session has no customer, calls `/me/link` (L133) | `POST /public/me/link` | Attaches to the guest session and unpaid orders | Done (key uses restaurant **name**, so it is fragile) |
| 3d. Rewards prompt | Auto-opens the join sheet **4 s after load**, once per tab session (L134) | | | Done (intrusive) |
| 4. Menu browsing | Default category "Popular" (tag filter). Chips switch the filter. Search filters by EN/BN name and EN description (L142) | none (menu already loaded) | | Done. **Only one category visible at a time** |
| 5. Item detail | Tap the card to open a full-height sheet: hero photo, name, price, tags, description, allergens, image credit (L283) | | | Done |
| 6. Customisation | `OptionsBody` (sizes, modifier groups, note) and `QtyAdd` from `components/ItemOptions.jsx` (shared with POS) | | Server re-prices in `price_lines` | Done |
| 6b. Quick add | "+" on the card adds directly if the item has no options, else opens the sheet (L152) | | | Done |
| 7. Cart | `tab="cart"` (state, not a route). Lines with −/+ qty, client-side subtotal/SC/VAT/total, order note, rewards nudge (L547) | | | Done. No remove/edit-line, no thumbnails |
| 8. Checkout / submit | Sticky bar "Place order · ৳X" calls `place()` (L159) with an `Idempotency-Key` generated per attempt. The key is regenerated only after success | `POST /public/orders` | `order_svc.place_order`: atomic, idempotent, sets the table session ACTIVE, creates kitchen items | Done. **No review/confirm step, no payment** |
| 8b. Error paths | Toast with server message. On `ITEM_SOLD_OUT` the menu is re-fetched | | `RATE_LIMITED` 429 after 6 orders in 10 min | Partial (no inline indication of which item sold out) |
| 9. Confirmation | Short sheet "Order sent to the kitchen", `#last4`, CTA "Track my order" + "Earn points" (L306) | | | Done (no ETA although `prep_minutes`/`due_at` exist) |
| 10. Order tracking | "My order" tab: order cards with per-item `Status` badges (admin component, English labels), running bill, service actions (L512) | `GET /public/session` (poll) | Status derived from item states (`derive_status`) | Done (no timeline, untranslated statuses) |
| 11. Waiter / water / bill | Three buttons on the Menu and My-order tabs. Toast; "(reminded ×N)" on repeats (L170) | `POST /public/requests` | Creates a `ServiceTask` → waiter app; escalation worker. **`BILL_REQUEST` sets the table to `BILLING`** | Done. No confirm, no pending state shown |
| 12. Payment | n/a | n/a | Staff-side `PayModal` only | **Missing for guests** |
| 13. Rewards | Join (OTP) or Card screen (balance, tier progress, offers, history, opt-out, remove card) | `/otp/*`, `/me` | Points posted after payment | Done |
| 14. Seating | Counts + tiles per area. Tap an available tile to reserve | `/seating` | | Done |
| 15. Reservation | Date/time/guests selects, table pick, name + phone, submit, reference code. Saved references in `rnx_res_${qr}` | `/availability`, `/reservations` | | Done |

## Navigation model (current)

- One React component with `tab` state: `menu | seating | reserve | order | rewards | cart`.
- **Two navigations at once**: top tabs (Menu / Seating / My order) and a bottom nav (Menu / Seating / Orders / Rewards). Cart and rewards hide the top tabs.
- **No URL or history integration.** The Android back button or a browser back gesture leaves the menu entirely instead of closing the sheet or returning from the cart. Deep links (`/m/x/cart`) are impossible.
- `window.scrollTo(0,0)` on every tab change, so returning to the menu loses the scroll position.

## Gaps and risks in the journey

| Gap | Impact | Priority |
|---|---|---|
| Food is pushed below the fold on first load (dining card, order card, actions, seating card, search, chips, then dishes) | First impression is admin-like, not appetising | Critical |
| Back button exits the app; sheets are not in history | Lost cart context, frustration on Android (the dominant platform in Bangladesh) | High |
| Category = filter, not sections; no full-menu scroll | Hard to scan a whole menu; "Popular" hides everything else on entry | High |
| Bill request has no confirmation and silently moves the table to BILLING | Accidental tap changes operational state | High |
| No review-before-submit and no "sent to kitchen at HH:MM / ready in ~N min" | Anxiety, duplicate calls to waiter | High |
| Order status labels in English via admin `Status` (`New`, `Partly ready`) even in Bangla mode | Inconsistent bilingual experience | High |
| Rewards popup interrupts at 4 s | Interrupts the first browse | Medium |
| Cart cannot edit a customised line; no explicit remove | Friction | Medium |
| Per-phone cart only; table members can't see each other's pending cart | Group ordering is clumsy (orders are shared after submit) | Medium (product decision) |
| No guest payment | Must wait for staff | Medium (business/integration decision, out of design scope) |
| Sold-out error does not point to the line | Confusion | Medium |
| Restaurant identity is a letter in a green square | No brand presence | Critical for "premium" goal |
