/* One shared WebSocket to /api/ws for the signed-in staff member.
   Protocol: send {type:"auth", token} → receive "hello" (with alert prefs), then task.new / order.new / prefs / ping.
   Reconnects with backoff; close code 4401 means the session ended (no retry until a new token is given).
   A watchdog closes half-open sockets (phones sleeping, Wi-Fi roaming) after 60 s without a message and reconnects;
   `verify()` does the same as soon as the tab becomes visible or the network returns. Screens also keep a slow
   polling fallback, so a dropped socket never loses a request. */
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

const STALE_MS = 60000; // server pings every 25 s; silence this long means the socket is dead
const WATCHDOG_MS = 15000;
const CONNECT_TIMEOUT_MS = 15000;
let lastOpenAt = 0;
let lastMessageAt = 0;
let lastHelloAt = 0;
let connectStartedAt = 0;
let reconnects = 0;

const setStatus = (s) => {
  if (s === status) return;
  status = s;
  console.debug("[alerts] ws status:", s);
  statusSubs.forEach((fn) => fn(s));
};
const setPrefs = (p) => { prefs = p; prefSubs.forEach((fn) => fn(p)); };

function emit(msg) {
  (subs.get(msg.type) || []).forEach((fn) => { try { fn(msg); } catch (e) { console.error(e); } });
}

function open() {
  clearTimeout(timer);
  timer = null;
  if (!token) return;
  setStatus("connecting");
  connectStartedAt = Date.now();
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws`;
  const sock = new WebSocket(url);
  ws = sock;
  sock.onopen = () => {
    lastOpenAt = Date.now();
    console.debug("[alerts] ws open; authenticating");
    sock.send(JSON.stringify({ type: "auth", token }));
  };
  sock.onmessage = (e) => {
    lastMessageAt = Date.now();
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.type === "hello") {
      lastHelloAt = Date.now();
      retry = 0;
      setStatus("live");
      setPrefs(msg.prefs);
      console.debug("[alerts] ws live");
    }
    else if (msg.type === "prefs") setPrefs(msg.prefs);
    else if (msg.type === "ping") { try { sock.send("pong"); } catch { /* closing */ } return; }
    emit(msg);
  };
  sock.onerror = () => console.debug("[alerts] ws error");
  sock.onclose = (e) => {
    if (ws !== sock) return; // replaced by a newer socket
    ws = null;
    setStatus("off");
    if (e.code === 4401) console.debug("[alerts] ws session ended (4401)");
    else console.debug("[alerts] ws closed:", e.code, e.reason || "");
    if (e.code === 4401 || !token) return; // signed out / token expired
    const wait = Math.min(15000, 1000 * 2 ** retry++) + Math.random() * 500;
    timer = setTimeout(open, wait);
  };
}

function reconnect(reason) {
  if (!token) return;
  console.debug("[alerts] ws reconnect:", reason);
  reconnects += 1;
  clearTimeout(timer);
  timer = null;
  const old = ws;
  ws = null;
  if (old) {
    old.onclose = null; // this close is ours, not a network failure
    old.onmessage = null;
    try { old.close(); } catch { /* ignored */ }
  }
  retry = 0;
  open();
}

export function connect(newToken) {
  if (newToken === token && ws && ws.readyState <= WebSocket.OPEN) return;
  token = newToken;
  retry = 0;
  if (ws) { const old = ws; ws = null; try { old.close(); } catch { /* ignored */ } }
  open();
}

export function disconnect() {
  token = null;
  clearTimeout(timer);
  timer = null;
  if (ws) { const old = ws; ws = null; try { old.close(); } catch { /* ignored */ } }
  lastHelloAt = 0;
  setStatus("off");
}

/** Re-check the connection now (called when the tab wakes or the network returns). */
export function verify() {
  if (!token) return;
  if (ws && ws.readyState === WebSocket.OPEN) {
    if (!lastMessageAt || Date.now() - lastMessageAt <= STALE_MS) return;
  } else if (ws && ws.readyState === WebSocket.CONNECTING && Date.now() - connectStartedAt < 10000) {
    return;
  }
  reconnect("visibility/online");
}

// watchdog: half-open sockets never fire onclose, so check in periodically
if (typeof window !== "undefined") {
  setInterval(() => {
    if (!token) return;
    const now = Date.now();
    if (!ws) {
      if (!timer) reconnect("missing socket");
      return;
    }
    if (ws.readyState === WebSocket.OPEN) {
      if (lastMessageAt && now - lastMessageAt > STALE_MS) reconnect("no messages for 60 s");
    } else if (ws.readyState === WebSocket.CONNECTING) {
      if (now - connectStartedAt > CONNECT_TIMEOUT_MS) reconnect("connect timeout");
    } else {
      reconnect("socket dead");
    }
  }, WATCHDOG_MS);
}

if (typeof window !== "undefined") {
  window.addEventListener("online", verify);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") verify(); });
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

/** Connection details for Settings › Alerts & sounds. */
export function getRealtimeDiagnostics() {
  return {
    status,
    socket: ws ? ws.readyState : null,
    connectedAt: lastHelloAt || null,
    lastMessageAt: lastMessageAt || null,
    lastOpenAt: lastOpenAt || null,
    reconnects,
  };
}

export function useRealtimeDiagnostics(interval = 2000) {
  const [d, setD] = useState(getRealtimeDiagnostics);
  useEffect(() => {
    const on = () => setD(getRealtimeDiagnostics());
    const iv = setInterval(on, interval);
    return () => clearInterval(iv);
  }, [interval]);
  return d;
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

/** Sign-out: forget which orders/tasks were already announced so the next session starts clean. */
export function resetRealtimeAlerts() {
  alertedOrders.clear();
}
