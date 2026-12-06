/* Guest theming: presets × restaurant spot colour → CSS custom properties on the .gx root.
   Frontend-only by design: there are no branding fields in the API yet. A restaurant's look is
   chosen here (RESTAURANTS) until an approved backend `branding` field exists (see docs 04 §4.2).
   `?theme=evening|paper` previews a preset without changing anything else. */

const PRESETS = {
  paper: {
    scheme: "light",
    paper: "#F3EEE4", raised: "#FBF8F2", sunk: "#EAE3D6",
    ink: "#1C1A16", ink2: "#4F4A42", ink3: "#6B645A",
    rule: "rgba(28,26,22,.15)", ruleStrong: "#1C1A16",
    ok: "#2F6B49", warn: "#8A5A12", err: "#A3392D",
    scrim: "rgba(20,18,14,.42)", shadow: "0 -1px 0 rgba(28,26,22,.06), 0 -12px 32px rgba(28,26,22,.12)",
  },
  evening: {
    scheme: "dark",
    paper: "#16130F", raised: "#211D17", sunk: "#0F0D0A",
    ink: "#F0E9DC", ink2: "#C2B9A9", ink3: "#9A9282",
    rule: "rgba(240,233,220,.14)", ruleStrong: "#F0E9DC",
    ok: "#8CC5A3", warn: "#E0B46A", err: "#EE9A8E",
    scrim: "rgba(0,0,0,.6)", shadow: "0 -1px 0 rgba(255,255,255,.05), 0 -16px 40px rgba(0,0,0,.5)",
  },
};

/** Per-restaurant identity, keyed by the restaurant name the API returns. */
const RESTAURANTS = {
  "Spice Garden": { preset: "paper", accent: "#1F5A43" },
};
const DEFAULT = { preset: "paper", accent: "#1F5A43" };

/* ---------- colour helpers (no color-mix: older Android WebViews lack it) ---------- */
const hex = (h) => { const n = h.replace("#", ""); return [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16)); };
const toHex = (rgb) => "#" + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
const mix = (a, b, t) => { const A = hex(a), B = hex(b); return toHex(A.map((v, i) => v + (B[i] - v) * t)); };
const lum = (h) => { const c = hex(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
/** Push the accent toward ink until it reads as text on the paper (WCAG AA 4.5:1). */
function readable(accent, paper, ink) {
  let c = accent;
  for (let i = 0; i < 12 && contrast(c, paper) < 4.5; i++) c = mix(c, ink, 0.12);
  return c;
}

export function resolveTheme(restaurantName, search = "") {
  const q = new URLSearchParams(search).get("theme");
  const base = RESTAURANTS[restaurantName] || DEFAULT;
  const preset = PRESETS[q] ? q : base.preset;
  const p = PRESETS[preset];
  const accent = readable(preset === "evening" ? mix(base.accent, "#FFFFFF", 0.45) : base.accent, p.paper, p.ink);
  const onAccent = contrast("#FFFFFF", accent) >= 4.5 ? "#FFFFFF" : "#16130F";
  return {
    preset,
    vars: {
      "--g-paper": p.paper, "--g-raised": p.raised, "--g-sunk": p.sunk,
      "--g-ink": p.ink, "--g-ink-2": p.ink2, "--g-ink-3": p.ink3,
      "--g-rule": p.rule, "--g-rule-strong": p.ruleStrong,
      "--g-accent": accent, "--g-on-accent": onAccent,
      "--g-accent-soft": mix(p.paper, accent, preset === "evening" ? 0.22 : 0.1),
      "--g-ok": p.ok, "--g-warn": p.warn, "--g-err": p.err,
      "--g-scrim": p.scrim, "--g-shadow-float": p.shadow,
      colorScheme: p.scheme,
    },
    themeColor: p.paper,
  };
}

/* Editorial faces load only on the guest route (staff pages never pay for them). */
let fontsRequested = false;
export function loadGuestFonts() {
  if (fontsRequested || typeof document === "undefined") return;
  fontsRequested = true;
  const l = document.createElement("link");
  l.rel = "stylesheet";
  l.href = "https://fonts.googleapis.com/css2?family=Young+Serif&family=Tiro+Bangla&display=swap";
  document.head.appendChild(l);
}
