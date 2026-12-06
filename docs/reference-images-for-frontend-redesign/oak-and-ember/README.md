# Oak & Ember — HTML/CSS (converted from food-app.fig)

Plain HTML + one CSS file. No build step. Open `index.html` in a browser.

## Files
- `index.html` — Menu
- `orders.html` — Your order
- `table.html` — Your table / seating
- `rewards.html` — Rewards club
- `css/styles.css` — all styles; design tokens at the top under `:root`
- `assets/img/` — food photos and the dark wood backdrop
- `assets/fonts/` — Fraunces 600 + DM Sans 400/700 (bundled, works offline)

## Common edits
- **Change the background:** replace `assets/img/dark-wood-planks.jpg`, or set `--backdrop-image` in `:root`.
  The image repeats vertically at full screen width, so a tile whose top and bottom edges join cleanly looks best.
  Change `--backdrop-vignette` to adjust the dark edges (`none` turns it off).
- **Text on the wood** uses `--on-wood`, `--on-wood-muted` and `--on-wood-accent`. If you switch back to a light
  background, set these to `--ink`, `--muted` and `--ember`.
- **Brand colors** are `--ember` (terracotta) and `--forest` (green).
- **Icons** are an inline SVG sprite at the top of each page (`<symbol id="i-...">`), used as
  `<svg class="icon"><use href="#i-arrow"/></svg>`. They take `currentColor`, so set `color` to recolor them.
- **State classes:** `.is-active` (chips, tabs, categories, nav), `.is-occupied` / `.is-yours` (table tiles),
  `.is-done` / `.is-current` (order progress).

## Layout
On screens narrower than 520px the page fills the viewport. Wider than that, it shows as a 390×844 phone frame.
The header and dock stay fixed and `.content` scrolls, as in the Figma prototype.

The header, status bar and dock are repeated in each page. If you move this to React, Vue or Django templates,
those are the parts to turn into shared components or partials.
