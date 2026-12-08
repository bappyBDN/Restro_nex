/* Guest primitives: Sheet (dialog + drag-to-dismiss), Stepper, toasts, skeleton.
   Motion follows transform/opacity only; reduced motion handled in guest.css. */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Ico } from "./icons";

/* ---------------- toasts (placed above the guest bottom chrome) ---------------- */
const ToastCtx = createContext(() => {});
export function GuestToastProvider({ children }) {
  const [list, setList] = useState([]);
  const push = useCallback((msg, kind = "ok") => {
    const id = Math.random().toString(36).slice(2);
    setList((l) => [...l.slice(-1), { id, msg, kind, out: false }]);
    const ttl = kind === "err" ? 5500 : 2600;
    setTimeout(() => setList((l) => l.map((t) => (t.id === id ? { ...t, out: true } : t))), ttl);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), ttl + 320);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="gx-toasts" role="status" aria-live="polite">
        {list.map((t) => <Toast key={t.id} t={t} />)}
      </div>
    </ToastCtx.Provider>
  );
}
function Toast({ t }) {
  const [on, setOn] = useState(false);
  useEffect(() => { const r = requestAnimationFrame(() => setOn(true)); return () => cancelAnimationFrame(r); }, []);
  return (
    <div className={`gx-toast ${t.kind}`} data-on={on && !t.out ? "" : undefined}>
      {t.kind === "err" ? <span className="gx-toast-mark" aria-hidden="true">!</span> : <Ico k="check" s={16} w={2} />}
      <span>{t.msg}</span>
    </div>
  );
}
export const useGuestToast = () => useContext(ToastCtx);

/* ---------------- reduced motion ---------------- */
export function useReducedMotion() {
  const [r, setR] = useState(() => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const m = matchMedia("(prefers-reduced-motion: reduce)");
    const f = () => setR(m.matches);
    m.addEventListener?.("change", f);
    return () => m.removeEventListener?.("change", f);
  }, []);
  return r;
}

/* ---------------- Sheet ---------------- */
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const EXIT_MS = 300;

/**
 * Bottom sheet dialog. Keeps rendering its last children during the exit animation.
 * `grab` = the region that starts a drag (handle + optional hero); content scrolls normally.
 */
export function Sheet({ open, onClose, label, children, footer, tall = false, closeLabel = "Close" }) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const last = useRef({ children, footer });
  if (open) last.current = { children, footer };
  const panel = useRef(null);
  const scrim = useRef(null);
  const returnFocus = useRef(null);
  const drag = useRef(null);
  // Keep the latest close handler without re-running the focus/key effect on every content update
  // (typing in a textarea re-renders the parent and used to give `onClose` a new identity each keystroke).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (open) {
      returnFocus.current = document.activeElement;
      setMounted(true);
      const r = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
      return () => cancelAnimationFrame(r);
    }
    setShown(false);
    const t = setTimeout(() => { setMounted(false); returnFocus.current?.focus?.({ preventScroll: true }); }, EXIT_MS);
    return () => clearTimeout(t);
  }, [open]);

  // scroll lock + focus + keyboard
  useLayoutEffect(() => {
    if (!mounted) return undefined;
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    return () => { html.style.overflow = prev; };
  }, [mounted]);
  useEffect(() => {
    if (!open || !mounted) return undefined;
    const el = panel.current;
    // Initial focus only when the sheet opens. Never steal focus from a field the user is already using,
    // and never re-focus when `children` changes (e.g. every keystroke in Special instructions).
    const active = document.activeElement;
    const t = el && !el.contains(active)
      ? setTimeout(() => (el.querySelector("[data-autofocus]") || el)?.focus({ preventScroll: true }), 60)
      : null;
    const key = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); onCloseRef.current?.(); }
      if (e.key === "Tab" && el) {
        const f = [...el.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener("keydown", key);
    return () => { if (t) clearTimeout(t); document.removeEventListener("keydown", key); };
  }, [open, mounted]); // eslint-disable-line react-hooks/exhaustive-deps -- onClose lives in onCloseRef

  /* drag to dismiss — element transform set directly, no state churn while dragging */
  const onPointerDown = (e) => {
    if (drag.current || (e.pointerType === "mouse" && e.button !== 0)) return;
    const body = panel.current.querySelector(".gx-sheet-body");
    // only start from the grab zone, or from the content when it is scrolled to the top
    if (!e.target.closest("[data-grab]") && body && body.scrollTop > 0) return;
    if (e.target.closest("button, a, input, textarea, select, label")) return;
    drag.current = { y: e.clientY, t: Date.now(), dy: 0, id: e.pointerId, started: false };
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    let dy = e.clientY - d.y;
    if (!d.started) {
      if (Math.abs(dy) < 6) return;
      if (dy < 0) { drag.current = null; return; } // upward: let content scroll
      d.started = true;
      panel.current.setPointerCapture?.(e.pointerId);
      panel.current.style.transition = "none";
      if (scrim.current) scrim.current.style.transition = "none";
    }
    if (dy < 0) dy = -Math.sqrt(-dy) * 2; // friction past the resting edge
    d.dy = dy;
    panel.current.style.transform = `translate3d(0, ${dy}px, 0)`;
    if (scrim.current) scrim.current.style.opacity = String(Math.max(0, 1 - dy / (panel.current.offsetHeight || 1)));
  };
  const endDrag = (e) => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.started) return;
    panel.current.releasePointerCapture?.(e.pointerId);
    const velocity = Math.abs(d.dy) / Math.max(1, Date.now() - d.t);
    panel.current.style.transition = "";
    if (scrim.current) { scrim.current.style.transition = ""; scrim.current.style.opacity = ""; }
    if (d.dy > 120 || (d.dy > 24 && velocity > 0.11)) {
      panel.current.style.transform = "";
      onClose();
    } else {
      panel.current.style.transform = "";
    }
  };

  if (!mounted) return null;
  const { children: kids, footer: foot } = open ? { children, footer } : last.current;
  return (
    <div className="gx-sheet-layer" data-shown={shown ? "" : undefined}>
      <div ref={scrim} className="gx-scrim" onClick={onClose} aria-hidden="true" />
      <div ref={panel} className={`gx-sheet ${tall ? "tall" : ""}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
        <div className="gx-sheet-grab" data-grab aria-hidden="true"><span /></div>
        <button className="gx-sheet-x" onClick={onClose} aria-label={closeLabel}><Ico k="close" s={18} w={1.8} /></button>
        <div className="gx-sheet-body">{kids}</div>
        {foot && <div className="gx-sheet-foot">{foot}</div>}
      </div>
    </div>
  );
}

/* ---------------- Stepper ---------------- */
export function Stepper({ value, onDec, onInc, min = 0, max = 99, decLabel, incLabel, size = "md", label, className = "" }) {
  return (
    <div className={`gx-stepper ${size} ${className}`} role="group" aria-label={label}>
      <button type="button" onClick={onDec} disabled={value <= min} aria-label={decLabel}><Ico k="minus" s={16} w={1.8} /></button>
      <span className="gx-stepper-n" aria-live="polite"><Tick v={value} /></span>
      <button type="button" onClick={onInc} disabled={value >= max} aria-label={incLabel}><Ico k="plus" s={16} w={1.8} /></button>
    </div>
  );
}

/** A number that ticks up/down when it changes (transition, so rapid taps retarget). */
export function Tick({ v, format = (x) => x }) {
  const prev = useRef(v);
  const dir = v > prev.current ? "up" : v < prev.current ? "down" : "";
  useEffect(() => { prev.current = v; }, [v]);
  return <span className="gx-tick" key={v} data-dir={dir || undefined}>{format(v)}</span>;
}

export const Skeleton = ({ w = "100%", h = 14, r = 3, style }) => (
  <span className="gx-skel" style={{ width: w, height: h, borderRadius: r, ...style }} aria-hidden="true" />
);
