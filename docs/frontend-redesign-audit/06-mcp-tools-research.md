# 06 — MCP Servers & Tools Research

_Researched 2026-12-06 from each project's README. Nothing installed._

| Tool | Purpose | License / free | Install for Claude Code (verbatim where the README gives one) | Requirements | Need for this project | Status |
|---|---|---|---|---|---|---|
| **Playwright MCP** (`microsoft/playwright-mcp`) | Browser automation via accessibility snapshots (optional screenshots with `--caps vision`). Mobile emulation `--device "iPhone 15"` or `--mobile`, `--viewport-size`, `--headless`, `--isolated` | Apache-2.0, free | `claude mcp add playwright npx @playwright/mcp@latest` | Node ≥ 20. A browser install may be needed on first run (the README's "Browser installation" section was not fully read) | Baseline and after screenshots of every guest state at 360/390/430 px, click through QR → cart → order, verify sheets, back button, focus | **Essential** |
| **Context7** (`upstash/context7`) | Pulls current, version-specific docs (React 18, React Router 6, Vite 5, FastAPI) into context | MIT for the MCP client. Backend service is proprietary. Free API key optional (higher limits; limits not stated) | README's recommended path: `npx ctx7 setup` (has a `--claude` target). Manual: remote server `https://mcp.context7.com/mcp` with header `Authorization: Bearer <KEY>`. The README gives **no** verbatim `claude mcp add` line | `ctx7` CLI needs Node ≥ 22.13 | Helpful when touching React Router nested routes or the View Transitions API. Not critical: the stack is small and stable | Optional |
| **Chrome DevTools MCP** (`ChromeDevTools/chrome-devtools-mcp`) | Live Chrome: performance traces and insights (LCP), network, console with source maps, a11y debugging | Apache-2.0, free | `/plugin marketplace add ChromeDevTools/chrome-devtools-mcp` then `/plugin install chrome-devtools-mcp@chrome-devtools-plugins` | Node LTS, Chrome stable | Performance pass (fonts, images, CLS, LCP on throttled mobile) | Optional (Phase 9) |
| Figma MCP (`figma/mcp-server-guide`) | Read Figma designs | Hosted service. Starter/View seats limited to 6 tool calls/month. Full use needs a Dev/Full seat on paid plans | `claude mcp add --transport http figma https://mcp.figma.com/mcp` | Figma account + OAuth | Only if a Figma design is produced | Not needed now |

## Caveats
- **Playwright MCP is not a security boundary.** `--allowed-origins` is documented as not a security control. Run it against localhost and the demo tenant only. Use `--isolated` to avoid a persisted profile.
- **Chrome DevTools MCP sends usage statistics by default** and may send trace URLs to Google's CrUX API. Add `--no-usage-statistics` and `--no-performance-crux` (or set `CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS`).
- **Context7 remote** sends your queries to Upstash's service. Docs are community-sourced.
- Passing extra flags: Claude Code's standard form is `claude mcp add <name> -- <command> <args…>`, for example `claude mcp add playwright -- npx @playwright/mcp@latest --device "iPhone 15" --isolated`. The Playwright README does not show this exact line, so confirm with `claude mcp add --help` before relying on it.

## Non-MCP tooling worth adding later (needs approval: these change dependencies)
- **Vitest + @testing-library/react** for the extracted guest hooks (`useCart`, pricing, `useGuestSession`). Gives a safety net before the visual refactor.
- **@playwright/test** with a small guest-journey spec and screenshot comparisons (can run against `vite preview` + a seeded backend).
- **ESLint** (`eslint-plugin-react-hooks`, `eslint-plugin-jsx-a11y`). The code already contains `eslint-disable` comments but has no ESLint config.

## Prerequisites to actually run the app (blocker for visual work)
1. `backend/.env` with `DATABASE_URL` pointing at a **separate Neon branch or a local Postgres**, never production. Note that `python -m app.seed --reset` wipes data.
2. `cd backend && pip install -r requirements.txt && alembic upgrade head && python -m app.seed`.
3. `cd frontend && npm install && npm run dev`, then sign in as `owner@spicegarden.com.bd` / `restonex123`, go to Floor → table → Show QR → open `/m/<token>`.
