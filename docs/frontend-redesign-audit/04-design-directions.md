# 04 — Design Directions & Theme Architecture

> **Honesty note:** No restaurant or magazine websites were browsed in this session. The directions below draw on established editorial and menu-design practice and are fitted to the constraints found in the code (bilingual EN/BN, ~16 demo photos, many tenants without professional photography, Android-heavy mid-range phones, polling-based live state). Validate them with real screenshots (Playwright) once the app runs.

## 1. Product constraints that shape the design

1. **Bangla is first-class.** Every type choice needs a Bengali partner with matching weight and colour. Bangla glyphs are taller, with a headline (মাত্রা), so line-height needs to be about 1.5 or more for BN body text.
2. **Photography is uneven.** The seed has photos for some dishes and an `emoji` fallback field. A design that *requires* great photos will look broken for most tenants. Typography must carry the menu on its own.
3. **Multi-tenant.** One design system, many identities. It must be themeable through tokens, not forks.
4. **Context of use.** Seated guests, one hand, variable restaurant lighting, mid-range Android, intermittent 4G.
5. **Operational truth.** Live status, the bill and service calls must stay clear, not decorative.

## 2. Principles (anti-generic rules)

- Structure through **typography, rules and whitespace**, not boxes. Containers only where content is a real object (loyalty card, bill).
- **One accent per restaurant.** Status colours stay muted and functional.
- Shadows only on things that float (sheets, cart bar). No gradients, no glass, no decorative icons.
- Vary the rhythm: masthead, featured rail, typographic list, occasional full-bleed photo. Do not repeat one card everywhere.
- Prices in tabular numerals, aligned. Currency `৳` set lighter than the figure.
- Motion is functional: sheet rise, add-to-cart count tick, status step change, ≤200 ms, honour reduced motion.

## 3. Three visual directions

### Direction A — "Printed Menu" (editorial, typographic) ★ recommended base
- **Look:** Warm paper ground (e.g. `#F5F1EA`), near-black ink, a single restaurant accent. A serif display for the restaurant name, section titles and dish names, with a humanist sans for UI and descriptions. Sections open with a large numeral or small-caps label and a hairline rule. Dishes are **rows**: name and price on one baseline (optional dotted leader), one-line description in sans, dietary marks as small text glyphs. Photos appear as a *featured rail* at the top and as an optional thumbnail column, never as the only structure.
- **Type candidates (all SIL OFL, Google Fonts):** Latin display *Fraunces* or *Newsreader*. Bangla display *Tiro Bangla* or *Noto Serif Bengali*. UI sans *Inter* (already loaded) or *Instrument Sans*. Bangla sans *Hind Siliguri* (already loaded) or *Anek Bangla*. **Test BN/EN pairing visually before committing.**
- **Strengths:** Distinctive and "premium" without photos. Very themeable (accent, paper tone, display font). Light on data. Reads like a real menu.
- **Weaknesses:** Less immediate appetite appeal for fast-food tenants. Serif Bangla options are fewer. Dotted leaders need care at narrow widths and with long BN names.

### Direction B — "Market Table" (photographic food-commerce)
- **Look:** Bright neutral ground. Large photo-led cards (a 2-column grid or full-width 4:3 images), bold grotesk headings, chunky add buttons, horizontal "Chef's picks" carousels.
- **Strengths:** Strongest appetite appeal and conversion when photos are good. Familiar from delivery apps.
- **Weaknesses:** Collapses with missing or poor photos. Heavier image payload. **Highest risk of the generic delivery-app look**, the opposite of the brief. Card repetition.

### Direction C — "Evening Service" (dark bistro)
- **Look:** Deep warm charcoal (`#17140F`), cream type, a brass or terracotta accent, serif display, photos glowing on dark.
- **Strengths:** Atmospheric and premium for dinner-led and fine-dining venues. Photos pop.
- **Weaknesses:** Poor in daylight and outdoor seating. Lunch-heavy Bangladeshi traffic. Accessibility contrast needs discipline. It does not suit casual or family tenants as a default.

### Recommendation
Build **Direction A as the system default**. Borrow B's *featured rail* as an optional module that appears only when a tenant has photos tagged `popular`/featured. Ship **C as a dark theme preset** of the same component set. Then all three are configurations of one implementation, not three frontends.

## 4. Theme architecture (multi-restaurant)

### 4.1 Token layers
```
primitives  →  semantic tokens  →  component tokens
(palette)      (--g-bg, --g-ink,     (--dish-name-font, --sheet-radius,
               --g-accent, --g-rule)  --cartbar-bg …)
```
- All guest styles read **only semantic tokens**, scoped under `.gx[data-theme]`.
- A theme is a plain object:
```js
{
  preset: "paper" | "evening" | "market",
  accent: "#8A3B12",          // validated for contrast against bg; fallback to preset
  accentInk: "#FFFFFF",       // auto-computed if omitted
  paper: "#F5F1EA",           // optional override of preset bg
  displayFont: "fraunces" | "newsreader" | "system-serif",  // whitelist only (no arbitrary URLs)
  radius: "sharp" | "soft",   // 2px vs 10px scale; never pill-everything
  logoUrl: "/api/public/images/<id>", // optional; falls back to wordmark in display font
  coverUrl: "/api/public/images/<id>" // optional masthead photo
}
```
- `GuestThemeProvider` maps the object to CSS custom properties on the `.gx` root, sets `<meta name="theme-color">`, and loads only the whitelisted font files needed.
- **Contrast guard:** compute WCAG contrast of the accent against bg and ink at runtime. If below 4.5:1 for text use, derive a darker or lighter shade automatically.

### 4.2 Where the theme comes from (decision needed)
| Option | Backend change | Notes |
|---|---|---|
| **A. Additive `branding` JSONB on `tenants` (or `branches`)** + returned in `GET /public/qr` as `restaurant.branding` + a Settings → Branding form | One Alembic migration, a few lines in `public.scan` and `routers/settings.py`. **Additive, backward compatible** | Recommended. Logo/cover reuse the existing `menu_images` upload pipeline |
| B. Frontend-only registry keyed by tenant | None | `/public/qr` exposes no tenant id/slug. It would need keying by *name* (fragile), and a deploy is required per restaurant. Only suitable as a temporary demo |
| C. Defaults only | None | Phase 1 can ship with the "paper" preset for everyone while the decision is pending |

The brief says to preserve the backend. Option A is additive, but it **requires explicit owner approval**. This is listed as an open question in `08-session-handoff.md`.

## 5. Component-level design intent (summary; detail in 07)

- **Masthead:** restaurant wordmark (display font) or logo, branch line, a small table chip "Table T4 · Checked in" (or a "Browsing only" notice), language switch. Optional cover photo with a quiet bottom-aligned title (no gradient scrim heavier than needed for contrast).
- **Service:** one "Service" button in the masthead or bottom bar that opens a sheet: Call waiter / Water / Request bill (with confirm), showing pending state and time since request.
- **Category bar:** sticky, text-only tabs with an underline indicator, scroll-spy. Bangla labels when in BN.
- **Featured rail:** horizontally scrollable 3:4 photo tiles with name + price beneath (not overlaid). Only if ≥3 photographed popular items.
- **Dish row:** name (display font) · price (tabular) / description (sans, 2 lines max) / marks (veg, spicy, halal as text glyphs with labels) / optional 72–88 px square thumb / discrete add control (outlined "+", 44 px hit area). Sold out: price replaced by "Sold out", row dimmed only in ink colour, not opacity.
- **Item sheet:** large photo (or a typographic header if none), name, description, allergens in a clear note, option fieldsets, sticky footer with stepper + "Add · ৳480".
- **Cart:** review page with line edit/remove, note, estimated totals, "Place order" with explicit review language.
- **Bottom bar:** Menu · Orders (badge with live count) · Rewards, with seating reachable from the masthead or menu footer. When the cart has items, the bar shows the cart summary as its primary action.
- **Order tracking:** per-order step line (Sent, Preparing, Ready, Served) plus time placed and estimated ready time, then the bill summary.

## 6. Direction contract (locked 2026-12-06, implementation session)

Mode: **Operate** (ordering task) with a Persuade moment at the top (the masthead and the photo rail). Code-led build; no image generation.

- **THESIS:** The phone becomes the restaurant's own printed menu card: two-ink letterpress (ink and the restaurant's spot colour) on warm card stock, with real dish photographs set into it. It refuses the category default of a stack of rounded white cards with status widgets above the food.
- **OWN-WORLD:** Card-stock ground, near-black ink, one spot colour per restaurant (Spice Garden: bottle green `#1F5A43`). Young Serif + Tiro Bangla for content (restaurant name, sections, dish names). Inter + Hind Siliguri for every control, label and price. Thick-and-thin double rule under the masthead. Hairline row rules and dotted price leaders. Square-cornered photos. No shadows except on floating layers (sheet, cart bar).
- **STORY:** Scan → see whose menu it is and your table → see real food at once → read the menu like a card → add with one tap → review → send → watch it move through the kitchen. Service calls are one button away, never in the way.
- **FIRST VIEWPORT (390×844):** Slim top line (table chip left; language and Service right). Restaurant name set large at about 40 px. Double rule. "Popular here" rail of 4:5 photo tiles (dish name + price under each). The sticky category bar starts at about 520 px. Bottom nav, and the cart bar when the cart has items.
- **FORM:** Code-led. `seed: none (pinned)`, quoting "PRINTED MENU as the default design system. Borrow selected photo-led elements from Concept B. Use Concept C as an optional dark restaurant theme."
- **Signature interaction:** the "Add" control morphs in place into an inline stepper, and the cart bar rises; the category ink underline slides with scroll-spy.
- **FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

Fonts verified by rendered specimen (real dish names, EN and BN): Young Serif + Tiro Bangla chosen over Brygada 1918 + Noto Serif Bengali (weights mismatch) and Gloock (the fashion-magazine serif default). All are SIL OFL, loaded from Google Fonts with `display=swap`, and only on the guest route.
