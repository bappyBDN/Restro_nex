import { useEffect, useRef, useState } from "react";
import { get } from "../lib/api";

/* Staff alert for guest requests (call waiter, take order, water, bill).
   Polls the existing GET /tasks (already filtered to the user's own + unassigned tasks for waiters),
   and when a new guest request appears: toast with table + guest message, and a short tone.
   The first load only seeds what is already known, so opening the app never replays old alerts. */

const GUEST_TYPES = ["CALL_WAITER", "TAKE_ORDER", "WATER", "BILL_REQUEST"];
export const SOUND_KEY = "rnx_task_sound"; // new key: "0" = muted

export const soundOn = () => localStorage.getItem(SOUND_KEY) !== "0";

let ctx;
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

export function useTaskAlerts({ enabled, notify, onNew }) {
  const [count, setCount] = useState(0);
  const seen = useRef(null);
  const cb = useRef(onNew);
  cb.current = onNew;
  useEffect(() => {
    if (!enabled) return undefined;
    let stop = false;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const d = await get("/tasks");
        if (stop) return;
        const open = d.tasks.filter((x) => x.state !== "ACKNOWLEDGED");
        setCount(open.length);
        const ids = d.tasks.map((x) => String(x.id));
        if (seen.current === null) { seen.current = new Set(ids); return; }
        const fresh = d.tasks.filter((x) => GUEST_TYPES.includes(x.type) && !seen.current.has(String(x.id)));
        ids.forEach((id) => seen.current.add(id));
        if (fresh.length && notify) cb.current?.(fresh);
      } catch { /* offline or signed out: try again next tick */ }
    };
    tick();
    const iv = setInterval(tick, 8000);
    return () => { stop = true; clearInterval(iv); };
  }, [enabled, notify]);
  return count;
}
