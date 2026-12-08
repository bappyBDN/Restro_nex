/* Staff alert sounds.

   Files (replace freely, keep the names):  frontend/public/sounds/
     service-alert.mp3 | service-alert.wav   → waiter call, table cleaning, bill request (played for at least 3 s)
     kitchen-order.mp3 | kitchen-order.wav   → new order on the kitchen display
   An .mp3 is used when present, otherwise the .wav. If neither loads, a built-in synthesized alert plays.

   Browser autoplay rules: audio may only start after the user has interacted with the page. The first tap, click or
   key press anywhere unlocks the AudioContext (`installUnlock`), after which alerts play with no further interaction.
   The gesture listeners are re-armed whenever the browser suspends or interrupts audio (screen sleep, another app,
   iOS Safari), so sound recovers without a reload. Alerts that arrive while audio is still locked are queued and
   replayed on the next tap instead of being lost. `useSoundUnlocked()` / `useSoundDiagnostics()` let the UI show
   the current state. */
import { useEffect, useState } from "react";

const FILES = {
  service: ["/sounds/service-alert.mp3", "/sounds/service-alert.wav"],
  kitchen: ["/sounds/kitchen-order.mp3", "/sounds/kitchen-order.wav"],
};
const MIN_SECONDS = { service: 3, kitchen: 0 };
const MIN_GAP = 2500; // same kind of alert rung again sooner than this is queued, never dropped
const QUEUE_MAX = 4;

/* Per-device sound settings (each tablet/phone has its own speaker): on/off + volume 0–100. */
const SETTINGS_KEY = "rnx_alert_sound";
const LEGACY_MUTE_KEY = "rnx_task_sound"; // older builds: "0" = muted
function readSettings() {
  try {
    const v = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
    if (v && typeof v.volume === "number") return { enabled: v.enabled !== false, volume: Math.min(100, Math.max(0, v.volume)) };
  } catch { /* ignored */ }
  return { enabled: localStorage.getItem(LEGACY_MUTE_KEY) !== "0", volume: 85 };
}
let settings = readSettings();
const settingSubs = new Set();
const gainFor = (vol) => (vol / 100) * 1.8; // 100% drives the compressor hard: as loud as the speaker allows without clipping

export const getSoundSettings = () => settings;
export function setSoundSettings(patch) {
  settings = { ...settings, ...patch };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  localStorage.setItem(LEGACY_MUTE_KEY, settings.enabled ? "1" : "0");
  if (master) master.gain.value = gainFor(settings.volume);
  settingSubs.forEach((fn) => fn(settings));
}
export function useSoundSettings() {
  const [v, setV] = useState(settings);
  useEffect(() => { settingSubs.add(setV); return () => settingSubs.delete(setV); }, []);
  return [v, setSoundSettings];
}
// another tab on this device changed the settings
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === SETTINGS_KEY) { settings = readSettings(); if (master) master.gain.value = gainFor(settings.volume); settingSubs.forEach((fn) => fn(settings)); }
  });
}

let ctx = null;
let master = null;
const buffers = {};
const loading = {};
const listeners = new Set();
const lastPlay = { service: 0, kitchen: 0 };
let lastKind = null;
let lastPlayAt = 0;
let blockedSince = 0;
const pending = new Set(); // kinds that arrived while audio was locked — replayed on the next tap
const queue = []; // overlapping alerts of the same kind — played after the current one
let drainTimer = null;
let unlockedLoggedAt = 0;

const GESTURES = ["pointerdown", "keydown", "touchstart", "click"];
let armed = false;
let installs = 0;

function audioCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    // loud but never clipping: a compressor in front of the speakers
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.knee.value = 6; comp.ratio.value = 8;
    master = ctx.createGain();
    master.gain.value = gainFor(settings.volume);
    master.connect(comp).connect(ctx.destination);
    ctx.onstatechange = () => {
      const on = isUnlocked();
      console.debug("[alerts] audio state:", ctx.state);
      listeners.forEach((fn) => fn(on));
      if (on) unlockComplete();
      else arm(); // suspended/interrupted again (sleep, another app, iOS): listen for the next tap
    };
  }
  return ctx;
}

export const isUnlocked = () => !!ctx && ctx.state === "running";

function silentTick(c) {
  try {
    const b = c.createBuffer(1, 1, 22050);
    const s = c.createBufferSource();
    s.buffer = b; s.connect(c.destination); s.start(0);
  } catch { /* ignored */ }
}

function arm() {
  if (armed || typeof window === "undefined") return;
  armed = true;
  GESTURES.forEach((e) => window.addEventListener(e, unlockGesture, true));
}

function disarm() {
  if (!armed || typeof window === "undefined") return;
  armed = false;
  GESTURES.forEach((e) => window.removeEventListener(e, unlockGesture, true));
}

function unlockGesture() {
  const c = audioCtx();
  if (!c) return;
  load("service"); load("kitchen");
  if (c.state === "running") { silentTick(c); unlockComplete(); return; }
  c.resume().then(() => {
    if (c.state === "running") { silentTick(c); unlockComplete(); }
    else arm();
  }).catch(() => arm());
}

function unlockComplete() {
  disarm();
  blockedSince = 0;
  const now = performance.now();
  if (now - unlockedLoggedAt > 1000) {
    unlockedLoggedAt = now;
    console.debug("[alerts] audio unlocked");
  }
  const kinds = [...pending];
  pending.clear();
  kinds.forEach((k) => { if (settings.enabled) { console.debug("[alerts] replaying", k, "after unlock"); playNow(k); } });
}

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

/** Call once at app start: the first gesture unlocks audio and preloads the sounds.
    Safe to call more than once (React StrictMode); the listeners stay armed until audio really runs. */
export function installUnlock() {
  installs += 1;
  arm();
  const c = audioCtx();
  if (c) {
    if (c.state === "running") unlockComplete();
    else c.resume().then(() => { if (c.state === "running") { load("service"); load("kitchen"); unlockComplete(); } }).catch(() => { arm(); });
  }
  return () => {
    installs = Math.max(0, installs - 1);
    if (!installs && !isUnlocked()) disarm();
  };
}

/** Ask for audio right now (use inside a click handler, e.g. an "Enable sound" button).
    `replay` controls whether alerts queued while locked ring as soon as the context starts. */
export async function unlockNow({ replay = true } = {}) {
  const c = audioCtx();
  if (!c) return false;
  try { await c.resume(); } catch { /* ignored */ }
  if (c.state !== "running") {
    blockedSince = blockedSince || Date.now();
    arm();
    return false;
  }
  silentTick(c);
  load("service"); load("kitchen");
  if (replay) unlockComplete();
  else {
    disarm();
    blockedSince = 0;
    if (performance.now() - unlockedLoggedAt > 1000) { unlockedLoggedAt = performance.now(); console.debug("[alerts] audio unlocked"); }
  }
  return true;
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

/* Play one alert now (no gap check). Queues it if the browser still blocks audio. */
async function playNow(kind) {
  const c = audioCtx();
  if (!c) return false;
  if (c.state !== "running") { try { await c.resume(); } catch { /* still locked */ } }
  if (c.state !== "running") {
    pending.add(kind);
    blockedSince = blockedSince || Date.now();
    arm();
    console.debug("[alerts] audio blocked — queued", kind, "for next tap");
    return false;
  }
  lastPlay[kind] = performance.now();
  lastKind = kind;
  lastPlayAt = Date.now();
  try { navigator.vibrate?.(kind === "service" ? [400, 120, 400, 120, 400] : [200, 80, 200]); } catch { /* not supported */ }
  console.debug("[alerts] play", kind);
  const buf = await load(kind);
  const min = MIN_SECONDS[kind];
  if (!buf) { synth(kind, Math.max(min, 3)); return true; }
  const src = c.createBufferSource();
  src.buffer = buf;
  if (buf.duration < min) { src.loop = true; src.connect(master); src.start(); src.stop(c.currentTime + min); }
  else { src.connect(master); src.start(); }
  return true;
}

function scheduleDrain() {
  if (drainTimer || !queue.length) return;
  const kind = queue[0];
  const wait = Math.max(0, MIN_GAP - (performance.now() - lastPlay[kind]));
  drainTimer = setTimeout(() => {
    drainTimer = null;
    const k = queue.shift();
    if (!k) return;
    if (!settings.enabled) { scheduleDrain(); return; }
    playNow(k).then(() => scheduleDrain(), () => scheduleDrain());
  }, wait);
}

/** Play an alert. kind: "service" (≥3 s) | "kitchen".
    While audio is still locked the alert is queued and replayed on the next tap (never silently lost).
    A second alert of the same kind while one is ringing is queued (up to 4) rather than dropped.
    Respects this device's on/off switch unless `force` (test buttons). */
export async function playAlert(kind = "service", { force = false } = {}) {
  const k = kind === "kitchen" ? "kitchen" : "service";
  if (!force && !settings.enabled) return false;
  if (force) return playNow(k);
  const c = audioCtx();
  if (!c || c.state !== "running") return playNow(k); // playNow queues and arms the unlock listeners
  if (performance.now() - lastPlay[k] < MIN_GAP) {
    if (queue.length < QUEUE_MAX) {
      queue.push(k);
      scheduleDrain();
      console.debug("[alerts] queued overlapping", k);
    } else {
      console.debug("[alerts] alert queue full — merged", k);
    }
    return true;
  }
  return playNow(k);
}

/** Diagnostics for Settings › Alerts & sounds (and for QA: values appear in console.debug lines). */
export function getSoundDiagnostics() {
  return {
    state: ctx ? ctx.state : "none",
    unlocked: isUnlocked(),
    enabled: settings.enabled,
    volume: settings.volume,
    lastKind,
    lastPlayAt: lastPlayAt || null,
    pending: [...pending],
    queued: queue.length,
    blockedSince: blockedSince || null,
  };
}

/** Same as `useSoundUnlocked`, plus audio state, last alert and queued counts; re-renders on changes. */
export function useSoundDiagnostics(interval = 1000) {
  const [d, setD] = useState(getSoundDiagnostics);
  useEffect(() => {
    const on = () => setD(getSoundDiagnostics());
    listeners.add(on);
    const iv = setInterval(on, interval);
    return () => { listeners.delete(on); clearInterval(iv); };
  }, [interval]);
  return d;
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

// phones/tablets suspend audio when the screen sleeps or another app takes over: wake it when the page is back
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !ctx || ctx.state === "running") return;
    ctx.resume().then(() => {
      if (ctx && ctx.state === "running") { load("service"); load("kitchen"); unlockComplete(); }
      else arm();
    }).catch(() => arm());
  });
}
