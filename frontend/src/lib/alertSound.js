/* Staff alert sounds.

   Files (replace freely, keep the names):  frontend/public/sounds/
     service-alert.mp3 | service-alert.wav   → waiter call, table cleaning, bill request (played for at least 3 s)
     kitchen-order.mp3 | kitchen-order.wav   → new order on the kitchen display
   An .mp3 is used when present, otherwise the .wav. If neither loads, a built-in synthesized alert plays.

   Browser autoplay rules: audio may only start after the user has interacted with the page. The first tap, click or
   key press anywhere unlocks the AudioContext (`installUnlock`), after which alerts play with no further interaction.
   `useSoundUnlocked()` lets the UI show an "enable sound" hint until that happens. */
import { useEffect, useState } from "react";

const FILES = {
  service: ["/sounds/service-alert.mp3", "/sounds/service-alert.wav"],
  kitchen: ["/sounds/kitchen-order.mp3", "/sounds/kitchen-order.wav"],
};
const MIN_SECONDS = { service: 3, kitchen: 0 };

let ctx = null;
let master = null;
const buffers = {};
const loading = {};
const listeners = new Set();
let lastPlay = { service: 0, kitchen: 0 };

function audioCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    // loud but never clipping: a compressor in front of the speakers
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.knee.value = 6; comp.ratio.value = 8;
    master = ctx.createGain();
    master.gain.value = 1;
    master.connect(comp).connect(ctx.destination);
    ctx.onstatechange = () => listeners.forEach((fn) => fn(isUnlocked()));
  }
  return ctx;
}

export const isUnlocked = () => !!ctx && ctx.state === "running";

async function load(kind) {
  if (buffers[kind] !== undefined) return buffers[kind];
  if (loading[kind]) return loading[kind];
  loading[kind] = (async () => {
    const c = audioCtx();
    for (const url of FILES[kind]) {
      try {
        const res = await fetch(url, { cache: "force-cache" });
        const type = res.headers.get("content-type") || "";
        if (!res.ok || type.includes("text/html")) continue; // SPA fallback page, not audio
        buffers[kind] = await c.decodeAudioData(await res.arrayBuffer());
        return buffers[kind];
      } catch { /* try the next file */ }
    }
    buffers[kind] = null; // fall back to the synthesized sound
    return null;
  })();
  return loading[kind];
}

/** Call once at app start: the first user gesture unlocks audio and preloads the sounds. */
export function installUnlock() {
  const unlock = () => {
    const c = audioCtx();
    if (!c) return;
    if (c.state !== "running") c.resume().catch(() => {});
    // a silent tick inside the gesture satisfies Safari/iOS
    const b = c.createBuffer(1, 1, 22050); const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0);
    load("service"); load("kitchen");
    if (c.state === "running") remove();
  };
  const events = ["pointerdown", "keydown", "touchstart"];
  const remove = () => events.forEach((e) => window.removeEventListener(e, unlock, true));
  events.forEach((e) => window.addEventListener(e, unlock, true));
  return remove;
}

/** Ask for audio right now (use inside a click handler, e.g. an "Enable sound" button). */
export async function unlockNow() {
  const c = audioCtx();
  if (!c) return false;
  try { await c.resume(); } catch { /* ignored */ }
  load("service"); load("kitchen");
  return isUnlocked();
}

function synth(kind, seconds) {
  // built-in fallback: service = alternating two-tone pulses, kitchen = rising bell strikes
  const c = ctx, t0 = c.currentTime + 0.02;
  if (kind === "kitchen") {
    [0, 1.25].forEach((rep) => [1047, 1319, 1568].forEach((f, j) => {
      const o = c.createOscillator(), g = c.createGain(), at = t0 + rep + j * 0.16;
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.9, at + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.85);
      o.connect(g).connect(master); o.start(at); o.stop(at + 0.9);
    }));
    return;
  }
  const step = 0.22;
  for (let k = 0; k * step < seconds; k++) {
    const o = c.createOscillator(), g = c.createGain(), at = t0 + k * step;
    o.type = "square"; o.frequency.value = k % 2 ? 1175 : 880;
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.5, at + 0.008); g.gain.setValueAtTime(0.5, at + 0.16); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.18);
    o.connect(g).connect(master); o.start(at); o.stop(at + 0.19);
  }
}

/** Play an alert. kind: "service" (≥3 s) | "kitchen". Overlapping alerts of the same kind within 2.5 s are merged. */
export async function playAlert(kind = "service") {
  const c = audioCtx();
  if (!c) return false;
  if (c.state !== "running") { try { await c.resume(); } catch { /* still locked */ } }
  if (c.state !== "running") return false;
  const now = performance.now();
  if (now - lastPlay[kind] < 2500) return true;
  lastPlay[kind] = now;
  try { navigator.vibrate?.(kind === "service" ? [400, 120, 400, 120, 400] : [200, 80, 200]); } catch { /* not supported */ }
  const buf = await load(kind);
  const min = MIN_SECONDS[kind];
  if (!buf) { synth(kind, Math.max(min, 3)); return true; }
  const src = c.createBufferSource();
  src.buffer = buf;
  if (buf.duration < min) { src.loop = true; src.connect(master); src.start(); src.stop(c.currentTime + min); }
  else { src.connect(master); src.start(); }
  return true;
}

/** True once the browser allows sound; re-renders when that changes. */
export function useSoundUnlocked() {
  const [on, setOn] = useState(isUnlocked());
  useEffect(() => {
    const fn = (v) => setOn(v);
    listeners.add(fn);
    const iv = setInterval(() => setOn(isUnlocked()), 1500); // Safari does not always fire statechange
    return () => { listeners.delete(fn); clearInterval(iv); };
  }, []);
  return on;
}
