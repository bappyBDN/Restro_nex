// Money is integer paisa everywhere (৳1 = 100 paisa). South-Asian grouping: ৳1,23,456.
const grp = (n, frac) =>
  n.toLocaleString("en-IN", { minimumFractionDigits: frac, maximumFractionDigits: frac });

export const tk = (paisa) => {
  const v = Math.round(Number(paisa || 0)) / 100;
  return (v < 0 ? "-৳" : "৳") + grp(Math.abs(v), Number.isInteger(v) ? 0 : 2);
};
export const tk0 = (paisa) => {
  const v = Math.round(Number(paisa || 0) / 100);
  return (v < 0 ? "-৳" : "৳") + grp(Math.abs(v), 0);
};
// compact for chart axes: ৳1.2L (lakh), ৳3.4Cr (crore), ৳12K
export const tkShort = (paisa) => {
  const v = Number(paisa || 0) / 100;
  const a = Math.abs(v);
  if (a >= 1e7) return `৳${(v / 1e7).toFixed(1)}Cr`;
  if (a >= 1e5) return `৳${(v / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `৳${(v / 1e3).toFixed(0)}K`;
  return `৳${v.toFixed(0)}`;
};
export const toPaisa = (taka) => Math.round(parseFloat(String(taka || "0").replace(/,/g, "")) * 100) || 0;
export const toTaka = (paisa) => (Number(paisa || 0) / 100).toString();

const TZ = "Asia/Dhaka";
export const hhmm = (iso) =>
  iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ }) : "—";
export const dateShort = (iso) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: TZ }) : "—";
export const dateTime = (iso) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TZ }) : "—";
export const dayLabel = (isoDate) => {
  const d = new Date(isoDate + "T00:00:00");
  return `${d.getDate()}/${d.getMonth() + 1}`;
};
export const todayDhaka = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });

export const mmss = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
export const since = (iso, now = Date.now()) => {
  if (!iso) return "";
  const m = Math.floor((now - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d`;
};
export const pct = (v) => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${v}%`);
export const label = (s) => String(s || "").replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

export const METHOD_LABEL = {
  CASH: "Cash", BKASH: "bKash", NAGAD: "Nagad", BANGLA_QR: "Bangla QR", CARD: "Card", AGGREGATOR: "Delivery app",
};
// validated categorical order (dataviz reference palette, light mode) — fixed, never cycled
export const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
export const METHOD_COLOR = {
  CASH: SERIES[0], BKASH: SERIES[4], BANGLA_QR: SERIES[2], CARD: SERIES[6], NAGAD: SERIES[1], AGGREGATOR: SERIES[3],
};
export const BRAND = "#6D28D9";
