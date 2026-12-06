import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { label } from "../lib/format";

/* ---------- icons (from the prototype) ---------- */
const IC = {
  dash: '<path d="M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z"/>',
  pos: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  orders: '<path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6M9 16h4"/>',
  floor: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  waiter: '<path d="M12 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',
  kds: '<path d="M4 4h16v12H4z"/><path d="M8 20h8M10 8h4M8 12h8"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  inv: '<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/>',
  fin: '<path d="M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  rep: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
  cust: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 6-10 7L2 6"/>',
  staff: '<path d="M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z"/><path d="m9 12 2 2 4-4"/>',
  set: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  cost: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 10h2M14 10h2M8 14h2M14 14h2M8 18h8"/>',
  ai: '<rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4M8 21h8"/>',
  guest: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M10 18h4"/>',
};
export const Icon = ({ k, s = 18 }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
    strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: IC[k] || "" }} />
);

/* ---------- toasts ---------- */
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [list, setList] = useState([]);
  const push = useCallback((msg, kind = "ok") => {
    const id = Math.random();
    setList((l) => [...l.slice(-2), { id, msg, kind }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), kind === "err" ? 6000 : 3800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {list.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <span className="ti">{t.kind === "err" ? "✕" : t.kind === "warn" ? "!" : "✓"}</span><span>{t.msg}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/* ---------- modal ---------- */
export function Modal({ title, onClose, children, footer, wide }) {
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose?.();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="ovl on" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${wide ? "wide" : ""}`}>
        <div className="mh"><h2>{title}</h2><button className="x" onClick={onClose} aria-label="Close">×</button></div>
        <div className="mb">{children}</div>
        {footer && <div className="mf">{footer}</div>}
      </div>
    </div>
  );
}

/* ---------- four-eyes manager PIN approval ---------- */
const ApprovalCtx = createContext(null);
export function ApprovalProvider({ children }) {
  const [req, setReq] = useState(null);
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  // run(fn): calls fn(null); if the server answers APPROVAL_REQUIRED, asks for a PIN and calls fn(pin).
  const run = useCallback(async (fn, reason) => {
    try {
      return await fn(null);
    } catch (e) {
      if (e.code !== "APPROVAL_REQUIRED") throw e;
      return new Promise((resolve, reject) => setReq({ fn, reason: reason || e.message, resolve, reject }));
    }
  }, []);

  const submit = async (p) => {
    setBusy(true);
    setErr("");
    try {
      const r = await req.fn(p);
      req.resolve(r);
      setReq(null);
      setPin("");
      toast("Approved");
    } catch (e) {
      if (e.code === "APPROVAL_DENIED" || e.code === "APPROVAL_REQUIRED") {
        setErr("PIN not accepted. Try again.");
        setPin("");
      } else {
        req.reject(e);
        setReq(null);
        setPin("");
      }
    } finally {
      setBusy(false);
    }
  };
  const key = (k) => {
    if (busy) return;
    if (k === "C") return setPin("");
    if (k === "⌫") return setPin((p) => p.slice(0, -1));
    const np = (pin + k).slice(0, 6);
    setPin(np);
    if (np.length === 4) submit(np);
  };
  const cancel = () => {
    req.reject(Object.assign(new Error("Approval cancelled"), { code: "CANCELLED" }));
    setReq(null);
    setPin("");
    setErr("");
  };
  return (
    <ApprovalCtx.Provider value={run}>
      {children}
      {req && (
        <Modal title="Manager approval needed" onClose={cancel}>
          <p>{req.reason}</p>
          <p className="small muted">A different person with authority must enter their PIN (four-eyes rule).</p>
          <div className="dots">{[0, 1, 2, 3].map((i) => <i key={i} className={i < pin.length ? "f" : ""} />)}</div>
          <div className="pin">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, "C", 0, "⌫"].map((k) => <button key={k} onClick={() => key(String(k))}>{k}</button>)}
          </div>
          <div className="small" style={{ color: "var(--da)", textAlign: "center", marginTop: 8 }}>{err}{busy && <span className="spin" />}</div>
        </Modal>
      )}
    </ApprovalCtx.Provider>
  );
}
export const useApproval = () => useContext(ApprovalCtx);

/* ---------- small pieces ---------- */
const BADGE = {
  PLACED: "b-in", ACCEPTED: "b-in", PREPARING: "b-wa", READY: "b-ok", SERVED: "b-n", COLLECTED: "b-n", CANCELLED: "b-da",
  IN_PROGRESS: "b-wa", PARTIALLY_READY: "b-wa", FULFILLED: "b-ok", CLOSED: "b-n", OPEN: "b-n", ASSIGNED: "b-in",
  ACKNOWLEDGED: "b-p", COMPLETED: "b-ok", ESCALATED: "b-da", REASSIGNED: "b-wa", SENT: "b-ok", SIMULATED: "b-in",
  QUEUED: "b-wa", FAILED: "b-da", DRAFT: "b-n", APPROVED: "b-ok", SUBMITTED: "b-wa", REJECTED: "b-da",
  SEATED: "b-in", ACTIVE: "b-p", BILLING: "b-wa", SETTLED: "b-ok",
};
const STATUS_TEXT = { PLACED: "New", ACCEPTED: "Accepted", PREPARING: "Preparing", READY: "Ready", SERVED: "Served", COLLECTED: "Collected",
  CANCELLED: "Cancelled", IN_PROGRESS: "Preparing", PARTIALLY_READY: "Partly ready", FULFILLED: "Served", CLOSED: "Completed",
  ASSIGNED: "Assigned", ACKNOWLEDGED: "Acknowledged", COMPLETED: "Done", ESCALATED: "Escalated", REASSIGNED: "Reassigned",
  SIMULATED: "Simulated", QUEUED: "Queued", SUBMITTED: "Awaiting approval" };
export const Status = ({ s }) => <span className={`badge ${BADGE[s] || "b-n"}`}>{STATUS_TEXT[s] || label(s)}</span>;
export const Badge = ({ kind = "n", children }) => <span className={`badge b-${kind}`}>{children}</span>;

export function Kpi({ l, v, d, cls = "", small }) {
  return (
    <div className="card kpi">
      <div className="l">{l}</div>
      <div className={`v num ${small ? "sm" : ""}`}>{v}</div>
      {d && <div className={`d ${cls}`}>{d}</div>}
    </div>
  );
}
export const Empty = ({ title, children }) => <div className="empty"><b>{title}</b>{children}</div>;
export const Loading = () => <div className="page-loading"><span className="spin" /></div>;
export const PageHead = ({ title, sub, children }) => (
  <div className="ph"><div><h1>{title}</h1>{sub && <div className="sub">{sub}</div>}</div><div className="sp" />{children && <div className="actions">{children}</div>}</div>
);

/** Dish photo with consistent cropping; asks the API for a right-sized copy. */
export function Thumb({ src, w = 320, className = "", style, alt = "" }) {
  const url = src && src.startsWith("/api/public/images/") ? `${src}?w=${w}` : src;
  return (
    <div className={`thumb ${className}`} style={style}>
      {url ? <img src={url} alt={alt} loading="lazy" /> : (
        <div className="ph-icon"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 11h18M5 11a7 7 0 0 1 14 0M4 15h16l-1 3H5z" /></svg></div>
      )}
    </div>
  );
}
export const Tabs = ({ tabs, value, onChange }) => (
  <div className="tabs">{tabs.map(([k, l]) => <a key={k} className={value === k ? "on" : ""} onClick={() => onChange(k)}>{l}</a>)}</div>
);
export const Switch = ({ on, onChange, title }) => (
  <button type="button" className={`sw ${on ? "on" : ""}`} onClick={() => onChange(!on)} aria-pressed={on} title={title} />
);

/* ---------- data hook with optional polling ---------- */
export function useData(fetcher, deps = [], { poll = 0 } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const fref = useRef(fetcher);
  fref.current = fetcher;
  const load = useCallback(async (quiet) => {
    if (!quiet) setLoading(true);
    try {
      setData(await fref.current());
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
    if (!poll) return undefined;
    const iv = setInterval(() => document.visibilityState === "visible" && load(true), poll);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error, loading, reload: () => load(true), setData };
}

export function useNow(ms = 1000) {
  const [n, setN] = useState(Date.now());
  useEffect(() => {
    const iv = setInterval(() => setN(Date.now()), ms);
    return () => clearInterval(iv);
  }, [ms]);
  return n;
}

export const ErrorBox = ({ error }) => (error ? <div className="errbox">{error.message}</div> : null);

/* money input in taka (stores paisa) */
export function TakaInput({ value, onChange, ...rest }) {
  const [txt, setTxt] = useState(value != null ? String(value / 100) : "");
  useEffect(() => {
    if (value != null && Math.round(parseFloat(txt || "0") * 100) !== value) setTxt(String(value / 100));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input {...rest} inputMode="decimal" value={txt}
      onChange={(e) => { const v = e.target.value.replace(/[^\d.]/g, ""); setTxt(v); onChange(Math.round((parseFloat(v) || 0) * 100)); }} />
  );
}
