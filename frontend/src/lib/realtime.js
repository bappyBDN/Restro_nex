/* One shared WebSocket to /api/ws for the signed-in staff member.
   Protocol: send {type:"auth", token} → receive "hello" (with alert prefs), then task.new / order.new / prefs / ping.
   Reconnects with backoff; close code 4401 means the session ended (no retry until a new token is given).
   Screens also keep a slow polling fallback, so a dropped socket never loses a request. */
import { useEffect, useRef, useState } from "react";
import { get, getToken } from "./api";

const subs = new Map(); // type -> Set<fn>
const statusSubs = new Set();
let ws = null;
let token = null;
let retry = 0;
let timer = null;
let status = "off"; // off | connecting | live
let prefs = null;
const prefSubs = new Set();

const setStatus = (s) => { status = s; statusSubs.forEach((fn) => fn(s)); };
const setPrefs = (p) => { prefs = p; prefSubs.forEach((fn) => fn(p)); };

function emit(msg) {
  (subs.get(msg.type) || []).forEach((fn) => { try { fn(msg); } catch (e) { console.error(e); } });
}

function open() {
  clearTimeout(timer);
  if (!token) return;
  setStatus("connecting");
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws`;
  const sock = new WebSocket(url);
  ws = sock;
  sock.onopen = () => sock.send(JSON.stringify({ type: "auth", token }));
  sock.onmessage = (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.type === "hello") { retry = 0; setStatus("live"); setPrefs(msg.prefs); }
    else if (msg.type === "prefs") setPrefs(msg.prefs);
    else if (msg.type === "ping") { try { sock.send("pong"); } catch { /* closing */ } return; }
    emit(msg);
  };
  sock.onclose = (e) => {
    if (ws !== sock) return; // replaced by a newer socket
    ws = null;
    setStatus("off");
    if (e.code === 4401 || !token) return; // signed out / token expired
    const wait = Math.min(15000, 1000 * 2 ** retry++) + Math.random() * 500;
    timer = setTimeout(open, wait);
  };
}

export function connect(newToken) {
  if (newToken === token && ws) return;
  token = newToken;
  retry = 0;
  if (ws) { const old = ws; ws = null; try { old.close(); } catch { /* ignored */ } }
  open();
}

export function disconnect() {
  token = null;
  clearTimeout(timer);
  if (ws) { const old = ws; ws = null; try { old.close(); } catch { /* ignored */ } }
  setStatus("off");
}

// reconnect promptly when the device wakes up or the network returns
if (typeof window !== "undefined") {
  const kick = () => { if (token && !ws) { retry = 0; open(); } };
  window.addEventListener("online", kick);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") kick(); });
}

/** Run `handler(msg)` for every real-time message of `type` while the component is mounted. */
export function useRealtime(type, handler) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const fn = (m) => ref.current(m);
    if (!subs.has(type)) subs.set(type, new Set());
    subs.get(type).add(fn);
    return () => subs.get(type).delete(fn);
  }, [type]);
}

export function useRealtimeStatus() {
  const [s, setS] = useState(status);
  useEffect(() => { statusSubs.add(setS); return () => statusSubs.delete(setS); }, []);
  return s;
}

/** Manager alert switches {waiter, cleaning, billing, kitchen}; live-updated when a manager changes them. */
export function useAlertPrefs() {
  const [p, setP] = useState(prefs);
  useEffect(() => {
    prefSubs.add(setP);
    if (!prefs && getToken()) get("/alerts/prefs").then((d) => setPrefs(d.prefs)).catch(() => {});
    return () => prefSubs.delete(setP);
  }, []);
  return p;
}

export const updatePrefsLocally = setPrefs;
/** Order ids already announced in this tab (real-time or kitchen poll), so the bell rings once per order. */
export const alertedOrders = new Set();
export const currentPrefs = () => prefs;
