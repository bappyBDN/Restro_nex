import { useEffect, useRef, useState } from "react";
import { get } from "../lib/api";
import { useAlertPrefs, useRealtime, useRealtimeStatus } from "../lib/realtime";
import { getSoundSettings } from "../lib/alertSound";

/* Staff alerts for guest requests: call waiter / take order / water (→ "waiter" switch), table cleaning (→ "cleaning"),
   bill request (→ "billing"). New requests arrive instantly over the WebSocket; a polling fallback (8 s while the socket
   is down, 10 s while it is live) catches anything missed. Both paths share one "seen" set, so a request is announced
   exactly once — except when the guest asks again, which re-alerts on purpose.
   The first poll seeds requests that already existed when the app opened (no replay of old alerts), but still announces
   anything created after start-up, so a request that lands while the socket is connecting is not swallowed.
   The poll runs immediately on reconnect (`hello`) and whenever the tab becomes visible again. */

export const CATEGORY = { CALL_WAITER: "waiter", TAKE_ORDER: "waiter", WATER: "waiter", CLEAN_TABLE: "cleaning", BILL_REQUEST: "billing" };
const GUEST_TYPES = Object.keys(CATEGORY);
export const SOUND_KEY = "rnx_task_sound"; // legacy key, kept in sync by alertSound.setSoundSettings

export const soundOn = () => getSoundSettings().enabled;

let ctx;
/** Short soft tone (used for small confirmations, not for guest alerts). */
export function chime() {
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
    const t0 = ctx.currentTime;
    [[880, 0], [1320, 0.16]].forEach(([f, d]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + d);
      g.gain.exponentialRampToValueAtTime(0.25, t0 + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.22);
      o.connect(g).connect(ctx.destination);
      o.start(t0 + d); o.stop(t0 + d + 0.25);
    });
  } catch { /* audio not available: the toast still shows */ }
}

const seen = new Set();
let seeded = false;
let sessionStart = Date.now();

/** Sign-out: clear the dedupe set and re-arm first-poll seeding for the next session. */
export function resetTaskAlerts() {
  seen.clear();
  seeded = false;
  sessionStart = Date.now();
}

/**
 * enabled: user handles tasks · notify: show toast/sound (owners only get the bell count)
 * userId / seeAll: every service screen hears new guest requests (whoever is free can go); a reassignment after a
 * missed acknowledgement rings only the new waiter and managers
 * onNew(tasks): called with fresh requests that the manager's switches allow
 */
export function useTaskAlerts({ enabled, notify, userId, seeAll, onNew }) {
  const [count, setCount] = useState(0);
  const prefs = useAlertPrefs();
  const live = useRealtimeStatus() === "live";
  const cb = useRef(onNew);
  cb.current = onNew;
  const ctxRef = useRef({});
  ctxRef.current = { prefs, notify, userId, seeAll, enabled };
  const kickRef = useRef(null);

  const allowed = (task) => {
    const c = ctxRef.current;
    const cat = CATEGORY[task.type];
    if (!c.enabled || !c.notify || !cat) return false;
    if (c.prefs && c.prefs[cat] === false) return false;
    if (!task.reassigned) return true;
    return c.seeAll || String(task.assignee_id) === String(c.userId);
  };

  useRealtime("task.new", (m) => {
    const task = { ...m.task, category: m.category };
    const id = String(task.id);
    const fresh = !seen.has(id);
    seen.add(id);
    if (fresh) setCount((n) => n + 1);
    if ((fresh || task.repeat || task.reassigned) && allowed(task)) cb.current?.([task]);
  });

  // the socket (re)connected: catch up immediately instead of waiting for the next poll
  useRealtime("hello", () => kickRef.current?.());

  useEffect(() => {
    if (!enabled) return undefined;
    let stop = false;
    let busy = false;
    const tick = async () => {
      if (stop || busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const d = await get("/tasks");
        if (stop) return;
        setCount(d.tasks.filter((x) => x.state !== "ACKNOWLEDGED").length);
        const ids = d.tasks.map((x) => String(x.id));
        if (!seeded) {
          seeded = true;
          // seed what existed before the app opened; anything newer is a real request (the socket may still connect)
          const missed = d.tasks.filter((x) => GUEST_TYPES.includes(x.type)
            && !seen.has(String(x.id)) && Date.parse(x.created_at) > sessionStart);
          ids.forEach((id) => seen.add(id));
          const show = missed.filter(allowed);
          if (show.length) cb.current?.(show);
          return;
        }
        const fresh = d.tasks.filter((x) => GUEST_TYPES.includes(x.type) && !seen.has(String(x.id)));
        ids.forEach((id) => seen.add(id));
        const show = fresh.filter(allowed);
        if (show.length) cb.current?.(show);
      } catch { /* offline or signed out: try again next tick */ } finally { busy = false; }
    };
    kickRef.current = tick;
    const onVisible = () => { if (document.visibilityState === "visible") tick(); };
    document.addEventListener("visibilitychange", onVisible);
    tick();
    const iv = setInterval(tick, live ? 10000 : 8000);
    return () => {
      stop = true;
      kickRef.current = null;
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(iv);
    };
  }, [enabled, live]); // eslint-disable-line react-hooks/exhaustive-deps

  return count;
}
