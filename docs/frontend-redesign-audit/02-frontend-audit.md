# 02 — Frontend Audit

Scope: the whole `frontend/src`, with depth on the customer QR experience (`pages/guest/GuestMenu.jsx`, `components/ItemOptions.jsx`, `components/ui.jsx`, the `.gx-*` section of `styles.css` L719–872). Findings come from reading the code. **No screenshots were taken**: the app could not run without `backend/.env` and dependencies.

## A. Structure inventory

### Routes (`App.jsx`)
`/` Landing · `/m/:qr` **GuestMenu** · `/login` · `/signup` · `/app/{dashboard,sales,pos,orders,floor,waiter,kitchen,menu,customers,mailbox,inventory,finance,insights,staff,settings}` (staff pages are behind `Guard` permission checks).

### Guest component hierarchy (all in one file)
```
GuestMenu (state: info, guest, closed, sess, cat, q, cart, tab, sheet, placed, orderNote, idem, busy, join, seating, prefTable)
├─ header .gx-head (letter logo, name, branch · subline, BN/EN toggle)
├─ nav .gx-tabs (Menu | Seating | My order)        ← duplicate navigation
├─ main
│  ├─ [menu]  dining card · live-order card · actions · seating card · search · chips · Dish[] · rewards card
│  ├─ Seating → SeatGlyph
│  ├─ Reserve → Select
│  ├─ MyOrder
│  ├─ CardScreen | JoinPanel
│  └─ CartView
├─ .gx-cartbar (View cart / Place order)
├─ nav .gx-bottom (Menu | Seating | Orders | Rewards)
├─ item sheet (Thumb hero, Tags, OptionsBody, QtyAdd)   ← from components/ItemOptions.jsx
├─ order-placed sheet
└─ join sheet (JoinPanel compact)
```

### Shared pieces the guest depends on (blast radius)
- `components/ItemOptions.jsx`: `OptionsBody`, `QtyAdd`, `toLine`, `initialSel`, `hasOptions`, **also imported by `pages/Pos.jsx:7`**. Restyling it changes the staff POS.
- `ui.jsx`: `Status` (admin badge colours/labels), `Thumb`, `useToast` (global toast container positioned for desktop).
- Global classes reused by the guest: `.sheet`, `.sheet-bg`, `.qty` (also used by POS `Pos.jsx:117`), `.btn.pri.lg`, `.empty`, `.page-loading`, `.spin`, `.credit`, `.otp-inp`.

### Design tokens today
- Root (`styles.css:6–24`): warm neutrals `--ink-*`, `--line*`, `--canvas`, brand green `--brand #236b50`, status colours, radii 10/16/22, `--shadow-pop`, 8-pt spacing vars (`--sp-*`, **rarely used**: most spacing is literal px).
- Guest (`styles.css:720`): a **second, separate palette** on `.gx` (`--gx-green #1d4634`, `--gx-green-2`, `--gx-ink`, `--gx-muted`, `--gx-line`, `--gx-bg`, plus status pairs `--av/oc/rs-*`). Many literal hex values bypass both (`#eceee9`, `#3b5a48`, `#47514a`, `#24402f`, `#4a2b25`, `#163a2a`…).
- `lib/format.js:61` exports `BRAND = "#6D28D9"` (purple, a leftover from the prototype). It contradicts the green brand.

### Typography
- One family (Inter, falling back to Hind Siliguri for Bangla). Weights 400–700 loaded, but the guest UI uses almost only **600** for everything (h1 26px, h2 19px, dish h3 19px, price 20px, tabs 17px, buttons 17px). There is no display face and no contrast in weight or style, so the hierarchy comes only from size.
- Sizes are ad hoc (12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 24, 26, 28, 30, 38px). There is no type scale.

### Breakpoints
Guest: max-width 480 container, `@media (max-width:380px)` and `(min-width:481px)`. Global: 1200/1100/960/760. Two separate `@media (max-width:760px)` blocks.

## B. Issues, ranked

Format: **File/component · Current · Problem · Proposal · Benefit · Priority**

### Critical

**C1. Information hierarchy of the menu tab**
- *File:* `GuestMenu.jsx:205–259`.
- *Current:* Order on load is header → tabs → "You're dining at Table T4" card → live-order card → 3 action buttons → "N seats available now" card → search → chips → dishes → rewards card.
- *Problem:* On a 390×844 phone the first dish starts roughly 600–700 px down. The first thing a guest sees after scanning is operational status (check-in, seat counts), not food. The seating card advertises *other* tables to a guest who is already seated.
- *Proposal:* Fold the table/check-in state into a slim header strip ("Table T4 · Checked in"). Move service actions behind one "Service" button or sheet. Remove the seating card from the menu. Lead with a brand masthead and a featured/popular rail, then go straight to the full sectioned menu.
- *Benefit:* Food is visible in the first viewport, and the page reads as a restaurant rather than a dashboard.

**C2. No restaurant branding capability**
- *File:* `GuestMenu.jsx:189`, `styles.css:720–725`, backend `models/tenancy.py`.
- *Current:* The logo is `name.charAt(0)` in a fixed green square. Colours are hard-coded on `.gx`. The data model has no logo, cover, colour or font fields.
- *Problem:* Every restaurant looks identical and generic. This cannot meet the "premium, distinctive, multi-restaurant" goal.
- *Proposal:* A theme-token architecture (see `04-design-directions.md` §4). It needs a small, **additive** backend field (`branding` JSON) that has not yet been approved.
- *Benefit:* One codebase that renders per-restaurant identity.

**C3. Monolithic guest file and duplicated i18n**
- *File:* `GuestMenu.jsx` (650 lines, 9 components, 16 `useState`s in the root), `X` dictionary (L10–35) plus `lib/i18n.jsx DICT`.
- *Problem:* Any visual change touches business logic (session, idempotency, cart persistence). Two dictionaries mean strings drift, and many strings are hard-coded English: toasts `"${name} added"`, `"in cart"`, `No dishes match`, `Nothing here yet`, `Note:`, `Status`, `Member`, `visit(s)`, `No offers right now.`, `Demo mode…`, card toasts, `TAG_TEXT` (L333), and in `ItemOptions.jsx` `Choose 1`, `Up to N`, `Choose N required`, `Update`, and the placeholder `e.g. less oil, no onion`.
- *Proposal:* Split into `pages/guest/{GuestApp,hooks/useGuestSession,hooks/useCart,screens/*,components/*}` and move all copy into one i18n namespace (`guest.*`). Do this **before** any restyle.
- *Benefit:* Safe redesign and a complete Bangla experience.

### High

**H1. Double navigation**
- *File:* `GuestMenu.jsx:197–202` and `276–281`.
- *Current:* Top tabs (Menu/Seating/My order) plus a bottom nav (Menu/Seating/Orders/Rewards) with different labels ("My order" vs "Orders").
- *Problem:* About 50 px wasted, two mental models, and "Rewards" exists only at the bottom.
- *Proposal:* Keep one bottom nav (3–4 items) with `aria-current`. Drop the top tabs.
- *Benefit:* Simpler, more vertical space.

**H2. Category navigation is a filter, not a menu**
- *File:* L142–143, L245–248, `.gx-chips` (L762).
- *Current:* One category at a time, defaulting to the "Popular" tag. Chips scroll inside the content and are **not sticky**. No section headers.
- *Problem:* Guests can't scroll the whole menu and lose orientation. Popular hides the rest on entry.
- *Proposal:* Render all categories as sections with editorial headers. Use a sticky category bar with scroll-spy (IntersectionObserver) and tap-to-scroll. Keep search as an overlay mode.
- *Benefit:* Natural "reading a menu" behaviour and faster discovery.

**H3. "Card soup": every block is the same rounded bordered card**
- *File:* `.gx-card` (`styles.css:735`) used for dining, order, nav cards, dishes, seating areas, forms, summaries.
- *Problem:* Identical 16 px-radius white boxes with 1 px borders flatten the hierarchy and read as a generic SaaS template (exactly the pattern to avoid).
- *Proposal:* Dishes become hairline-separated rows on the page surface (editorial list). Reserve containers for true groupings (bill summary, loyalty card). Introduce rules, dividers and whitespace as structure.
- *Benefit:* Calmer, more premium rhythm.

**H4. No history/back integration**
- *File:* `tab`, `sheet`, `placed` and `join` are all state. No router use beyond `useParams`.
- *Problem:* Android back exits the menu. You can't link to the cart or an item.
- *Proposal:* Nested routes `/m/:qr`, `/m/:qr/cart`, `/m/:qr/orders`, `/m/:qr/seating`, `/m/:qr/rewards`. Push history entries for the item sheet (`?item=<id>`) so back closes it. Keep `/m/:qr` as the canonical entry because **printed QR codes depend on it**.
- *Benefit:* Native-feeling navigation.

**H5. Item sheet accessibility and behaviour**
- *File:* L283–304, `.sheet` (`styles.css:559`).
- *Current:* A `div` with no `role="dialog"`/`aria-modal`/label, no focus move or trap, no Escape, no body scroll lock, the close button is a text "×". It opens at `top:32px` (a fixed near-full-screen sheet) with no drag handle. The CTA uses the admin `.btn.pri.lg` while other guest buttons use `.gx-btn`.
- *Proposal:* A reusable `<Sheet>` primitive (dialog semantics, focus management, Esc/back to close, scroll lock, drag handle, `inert` background, `env(safe-area-inset-bottom)` footer). The CTA is a guest primary button showing the live price.
- *Benefit:* Screen-reader and keyboard support, and consistent feel.

**H6. Customisation UI uses text glyphs and admin styling**
- *File:* `ItemOptions.jsx:52–88`, `.cz-*` (`styles.css:376`).
- *Current:* Radio and checkbox are emulated with `✓` characters in 18 px boxes. Required state is a red "Required" chip. The textarea is styled inline. `Choose 1` / `Up to N` are English only.
- *Problem:* Weak affordance. It is not exposed as a radio group or checkbox to assistive tech, and it doesn't match the guest look.
- *Proposal:* A guest-specific `OptionGroup` using real `<input type=radio|checkbox>` (visually styled) inside a `<fieldset><legend>`, 48 px rows, price deltas right-aligned in tabular numerals, and an inline "Pick 1" hint that turns into a gentle highlight on an attempted add. **Keep the pure functions (`initialSel`, `unitPrice`, `toLine`, `missingRequired`) shared. Fork only the presentation** so POS is unaffected.
- *Benefit:* Clarity, accessibility, no POS regression.

**H7. Touch targets in cart and quantity steppers**
- *File:* `.qty` (`styles.css:281`: 30 px high, buttons 28 px wide) used in `CartView` L557. `QtyAdd` buttons are 38×42.
- *Problem:* Below the 44×44 minimum, and these are the most-tapped controls.
- *Proposal:* A guest `Stepper` with 44 px+ hit areas. Swipe-to-remove or an explicit remove. "Edit" reopens the sheet with `_st` (already stored on the line).
- *Benefit:* Fewer mis-taps.

**H8. Bill request has no confirmation and changes state**
- *File:* L233, L541, backend `public.py:187`.
- *Problem:* One tap sets the table to `BILLING` (operational impact) and repeated taps escalate "reminded ×N".
- *Proposal:* A confirm sheet ("Request the bill for Table T4? Your waiter will bring it"). After the request, show a persistent "Bill requested · 2 min ago" state and disable the button for a cooldown. Same pattern for waiter/water with lighter confirmation.
- *Benefit:* Avoids accidental billing and reassures the guest.

**H9. Order tracking is a list of admin badges**
- *File:* `MyOrder` L512, `ui.jsx Status` (English `STATUS_TEXT`, admin colours).
- *Proposal:* A guest-side status model: Sent → Being prepared → Ready → Served, as a compact progress line per order, with an ETA from `prep_minutes` (needs `due_at` in `_order_card`; an additive API field, or estimate client-side from menu prep times). Translated labels.
- *Benefit:* Fewer "where is my food" calls.

**H10. Language toggle and Bangla typography**
- *File:* L194 (`BN / EN` button shows both, so the current state is unclear). Fonts in `index.html`.
- *Proposal:* A toggle that shows the *other* language ("বাংলা" / "English"). Load a Bangla face with a deliberate pairing (see 04). Use `font-display: swap`, subset weights, and preload the critical one.
- *Benefit:* Clear state and better Bangla rendering.

### Medium

| # | File | Current | Problem | Proposal | Benefit |
|---|---|---|---|---|---|
| M1 | `.gx-cartbar` + `.gx-bottom` | Cart bar fixed at `bottom:88px` above a 78 px bottom nav | ~150 px of fixed chrome on small phones | Merge: the cart summary becomes part of the bottom bar (or the bottom nav collapses while the cart has items) | More content |
| M2 | `ui.jsx ToastProvider`, `.toasts` | `right:24px; bottom:24px; min-width:260px` | Overlaps the bottom nav/cart bar on mobile | Guest toast region above the bottom chrome, centred, `aria-live="polite"` | Visible feedback |
| M3 | Join popup L134 | Auto-opens after 4 s | Interrupts first browse | Trigger after the first add-to-cart or after order placed; inline nudge in the cart | Less annoyance, better conversion moment |
| M4 | `Dish` L339 | 116 px thumb on the right, overlapping "+" with a 3 px white border, sold-out = whole card at opacity .55, tags as "Popular · Halal" text | Photo too small to sell. Low-contrast sold-out state. Tags not scannable. `emoji` field unused for photo-less items | Two dish presentations: an editorial text row (name, dotted leader or price, one-line description, dietary marks) and a feature card for photographed/featured items. Sold-out as explicit text with the price struck. Dietary icons with text labels | Appetite and scannability |
| M5 | Loading | Centred spinner (L175) | Blank screen on slow 3G/4G | Skeleton masthead + rows. Render the restaurant name ASAP | Perceived speed |
| M6 | Empty/error states | Bare text (`Nothing here yet`, fatal message) | No guidance, English only | Designed states with an action ("Call a waiter", "Clear search") | Recovery |
| M7 | Seating tab | 4 tinted stat tiles + red/amber/green tiles | Red "Occupied" reads as an error. Colour carries meaning | Neutral occupied, accent available, dashed outline reserved. Keep text labels | Calmer, colour-blind-safe |
| M8 | Client pricing (L147–180) | Re-implements SC/VAT/rounding | Can drift from `services/pricing.calc_bill` | Label as "estimated" or add a `POST /public/quote` (additive) later. Keep in a single `lib/guestPricing.js` | Correctness |
| M9 | Polling L125 | Session + seating every 10 s regardless of tab | Wasted requests/battery | Poll seating only on the seating tab. Back off when there are no live orders | Performance |
| M10 | Images `Thumb` | `loading=lazy`, no `width/height`, no `srcset` | Layout shift, blurry on 3× screens | Explicit aspect-ratio boxes, `srcset` with `w=320/640/960`, `decoding=async` | CLS and sharpness |
| M11 | `custKey` L98 | `rnx_cust_${restaurant.name}` | Renaming the restaurant drops members' cards. Tenants with the same name collide | Key by a stable id (needs tenant id/slug in `/public/qr`; additive). Migrate the old key on read | Robustness (not visual, but touches guest code) |
| M12 | Dish `<article onClick>` | Not focusable, no role | Keyboard/screen-reader users can't open dishes | Use a `<button>` (or link) for the row and a separate add button | A11y |
| M13 | Tabs `role="tablist"` | No `tabpanel`, no arrow keys | Incorrect ARIA | Remove tab semantics when moving to bottom nav + routes | A11y |
| M14 | Reserve phone field | `+880` prefix shown, but the placeholder/regex expect `01XXXXXXXXX` | Ambiguous input | Show the prefix and accept `1XXXXXXXXX`, or drop the prefix | Fewer errors |

### Low

- L1 `styles.css`: dead CSS `.guest-shell`, `.guest-app`, `.g-head`, `.gm-*` (L537–579, the old guest), `.rolecard`, `.auth*`. Override layers redefine `.site`, `.snav`, `.hero-s`, `.chip`, `.ph`, `.card .hd`, `.badge` later in the file. Clean up during the guest CSS extraction.
- L2 `format.js:61` `BRAND = "#6D28D9"` is a purple leftover. `index.html` `theme-color #1c1b19` is static (should follow the restaurant theme).
- L3 `.credit` 11 px `#96918a` on white is about 3:1, which fails WCAG AA. Image-licence credit text must stay readable (licence obligation).
- L4 `--gx-muted #6b736d` on `--gx-bg #f6f6f3` is about 4.5:1, borderline. Fine on white.
- L5 No PWA manifest/icons. No `apple-touch-icon`.
- L6 The README says guest polling is 8 s; the code uses 10 s.
- L7 Hours 11:00–22:30 are duplicated in front and back (`GuestMenu.jsx:65`, `reservations.py:28`).
- L8 No frontend lint, format or test tooling.

## C. Accessibility summary
Positives: `aria-label` on search, add buttons, seat tiles. `:focus-visible` outline. Reduced-motion rule. 16 px inputs (no iOS zoom).
Gaps: dialogs (H5), option controls (H6), clickable article (M12), tab ARIA (M13), touch targets (H7), toast live region (M2), contrast (L3), `alt` always English even in Bangla mode, the language toggle has no `aria-pressed`/`lang` attributes on content.

## D. Performance summary
- Bundle: guest is lazy-loaded (good). Recharts and qrcode stay out of the guest chunk thanks to lazy pages. **Verify with `vite build --report`-style analysis once dependencies are installed.**
- Whole menu in one request (fine at demo scale of about 20 items; revisit beyond about 200).
- Google Fonts are render-blocking with 8 weights. Preconnect exists, preload doesn't.
- Images are resized server-side and cached immutable (good). Add srcset/aspect boxes (M10).
- 10 s dual polling (M9).

## E. Dependencies
Minimal and justified (`react`, `react-dom`, `react-router-dom`, `recharts`, `qrcode.react`). **No unnecessary dependencies found.** Do not add a UI kit. If animation is needed, CSS plus the View Transitions API is enough. Consider `motion` only if sheet drag physics becomes a requirement.
