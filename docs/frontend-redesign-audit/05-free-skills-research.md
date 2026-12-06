# 05 — Free Claude Code Skills Research

_Researched 2026-12-06 by fetching the repos and SKILL.md/LICENSE files listed at the bottom. Nothing was installed. Star and install counts are snapshots. "Last updated" dates were not visible on the fetched pages. Items marked **unverified** were seen only in listings._

## Important context
- **`frontend-design` is already available in this Claude Code environment** (listed as `frontend-design:frontend-design`). It does not need to be installed again.
- `critique`, `polish`, `distill`, `delight` and `extract` are **not standalone skills**. They are commands inside **impeccable**. No skill named `extract-design-system` was found. No standalone accessibility-only skill was found.
- Target stack: React 18 + Vite + plain CSS. No Next.js, Tailwind or TypeScript.

## Evaluation table

| Skill | Maintainer / repo | Install (verbatim from docs) | License | Free | What it does | Runs code / network | Stack fit | Overlap | Security notes | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| **frontend-design** | Anthropic. `github.com/anthropics/skills` (`skills/frontend-design`) | `/plugin marketplace add anthropics/skills` then `/plugin install example-skills@anthropic-agent-skills` | Apache 2.0 (`LICENSE.txt` in the skill) | Yes | Design-lead instructions: commit to an aesthetic direction, avoid generic defaults, deliberate type, colour and layout, self-critique | **No** (instructions only) | Framework-agnostic: full fit | impeccable is derived from it | Minimal | **Use (already installed)** |
| **web-design-guidelines** | Vercel. `github.com/vercel-labs/agent-skills` | `npx skills add vercel-labs/agent-skills` (adds the repo's bundle; select skills if the CLI prompts) | MIT (repo) | Yes | Reviews UI files against 100+ rules (a11y, focus, forms, motion, typography, images, i18n). Outputs `file:line` findings | No script. Reads a bundled, pinned rules snapshot. States "do not fetch rules from the network" | Framework-agnostic: full fit | Partly with impeccable `audit` | Minimal. Installing via the `npx skills` CLI runs npm code once | **Recommend** (audit gate) |
| **impeccable** | Paul Bakaus. `github.com/pbakaus/impeccable` | `npx impeccable install` or `/plugin marketplace add pbakaus/impeccable` then install from `/plugin` | Apache 2.0 | Yes | One skill with 24 commands: `critique`, `audit`, `polish`, `distill`, `delight`, `typeset`, `colorize`, `layout`, `animate`, `quieter`, `bolder`, `harden`, `adapt`, `optimize`, `extract`, `document`, `shape`, `init`, `live`, etc. Includes a 62-rule deterministic "slop detector" | **Yes**: bundled or downloaded engine binary (`~/.impeccable/bin/`), `Bash(npx impeccable *)`, an **edit hook that scans every UI file the agent edits (runs even when commands are denied)**, URL scanning with local Chrome, catalog fetch from impeccable.style. **Telemetry ON by default** (`DO_NOT_TRACK=1` or `npx impeccable telemetry off`) | Framework-agnostic | Overlaps frontend-design and web-design-guidelines | Highest-privilege candidate. Review the hook config and disable telemetry before use | **Recommend conditionally**: most aligned with the brief (critique/distill/polish/audit), but install project-scoped with telemetry off after reading its hook config |
| webapp-testing | Anthropic. `anthropics/skills` (in `example-skills`) | same as frontend-design (same plugin bundle) | Apache 2.0 | Yes | Writes Python Playwright scripts to start and screenshot local apps | Yes: runs `scripts/with_server.py`, headless Chromium, localhost | Works (needs Python Playwright) | **Overlaps Playwright MCP** | Low (localhost) | Optional. Prefer Playwright MCP. Arrives anyway with `example-skills` |
| vercel-react-best-practices | Vercel. `vercel-labs/agent-skills` | `npx skills add vercel-labs/agent-skills` | MIT | Yes | ~70 React/Next performance rules (waterfalls, bundle, re-renders) | No | **Partial**: much is Next.js/RSC-specific | | Minimal | Optional, low value here |
| react-view-transitions | Vercel. `vercel-labs/agent-skills` | same | MIT (repo) | Yes | View Transitions guidance for React | Not checked | Possibly useful for sheet/route transitions | | Not checked | Optional, **unverified** |
| ui-ux-pro-max | nextlevelbuilder. `github.com/nextlevelbuilder/ui-ux-pro-max-skill` | `/plugin marketplace add nextlevelbuilder/ui-ux-pro-max-skill` then `/plugin install ui-ux-pro-max@ui-ux-pro-max-skill` (also an npm CLI `uipro init --ai claude`) | MIT | Basic tier free; a **paid Premium tier** exists | BM25 search over local CSV catalogs of styles, palettes, font pairs and UX rules. Generates a `design-system/MASTER.md` | Yes: `python scripts/search.py`. The CLI writes files into the project. The README says no network (not verified) | Framework-agnostic | Overlaps all of the above | Moderate (npm CLI + Python) | **Not recommended**: catalog-driven style picking pushes toward template aesthetics, the opposite of a distinctive editorial direction. Also adds tooling |
| theme-factory | Anthropic | `example-skills` bundle | (per-skill LICENSE.txt, not fetched) | Yes | Applies preset themes to slides/docs/landing pages | Reads bundled theme files | Poor (artifact theming, not app theming) | | | Not recommended |
| emil-design-eng / review-animations / apple-design | emilkowalski/skills | seen on skills.sh | **unverified** | ? | Animation and design-engineering guidance | **unverified** | ? | | | Not evaluated. Could be revisited for motion polish |
| design-taste-frontend and family | leonxlnx/taste-skill | seen on skills.sh | **unverified** | ? | Taste/aesthetic prompts | **unverified** | | | | Not evaluated |
| agent-browser | vercel-labs/agent-browser | seen on skills.sh | **unverified** | ? | Browser automation | **unverified** | | Overlaps Playwright MCP | | Not evaluated |

## Recommended set for this project (3, plus 1 optional)

1. **frontend-design** (already installed). Use it when designing each guest screen.
2. **web-design-guidelines**. Run it as a review gate after each phase (`file:line` findings).
3. **impeccable** (conditional). Use `critique` on the current guest menu before redesign, `distill`/`quieter` to remove card soup, `polish`/`audit` before shipping. Install with telemetry disabled and read the hook it registers first.
4. *(Optional)* **webapp-testing** comes with the same Anthropic bundle. Use it only if Playwright MCP is not set up.

Skipped deliberately: ui-ux-pro-max (aesthetic conflict, paid upsell, extra tooling), theme-factory (wrong domain), React best-practices (Next-centric).

## Pre-install checklist (for the next session, after approval)
- [ ] Read impeccable's hook and settings changes. Set `DO_NOT_TRACK=1` or run `npx impeccable telemetry off`.
- [ ] Prefer project-scoped installs so they don't affect other projects.
- [ ] After `npx skills add vercel-labs/agent-skills`, check which skills were actually written and remove unneeded ones (e.g. `deploy-to-vercel`, which runs network deploys).

## Sources read
anthropics/skills (README, `.claude-plugin/marketplace.json`, `skills/frontend-design/SKILL.md` + `LICENSE.txt`, `skills/webapp-testing/SKILL.md` + `LICENSE.txt`, `skills/theme-factory/SKILL.md`). vercel-labs/agent-skills (README, `web-design-guidelines/SKILL.md`, `react-best-practices/SKILL.md`). nextlevelbuilder/ui-ux-pro-max-skill (README, `.claude/skills/ui-ux-pro-max/SKILL.md`). pbakaus/impeccable (README, `skill/SKILL.src.md`, `skill/reference/`). skills.sh (leaderboard page; search could not be run).
