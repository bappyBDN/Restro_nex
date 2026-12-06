import { Suspense, useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useLang } from "../lib/i18n";
import { Icon, Loading, useNow } from "./ui";

export const NAV = [
  { g: "g_operate" },
  { to: "/app/dashboard", k: "dashboard", i: "dash", p: ["dashboard.view"] },
  { to: "/app/pos", k: "pos", i: "pos", p: ["pos.use", "billing.collect"] },
  { to: "/app/floor", k: "floor", i: "floor", p: ["floor.view"] },
  { to: "/app/waiter", k: "waiter", i: "waiter", p: ["tasks.use"] },
  { to: "/app/kitchen", k: "kitchen", i: "kds", p: ["kitchen.use"] },
  { to: "/app/orders", k: "orders", i: "orders", p: ["orders.view"] },
  { g: "g_grow" },
  { to: "/app/insights", k: "insights", i: "ai", p: ["insights.use"] },
  { to: "/app/sales", k: "sales", i: "rep", p: ["reports.sales"] },
  { to: "/app/menu", k: "menu", i: "menu", p: ["menu.view"] },
  { to: "/app/customers", k: "customers", i: "cust", p: ["customers.view"] },
  { to: "/app/mailbox", k: "mailbox", i: "mail", p: ["mailbox.view"] },
  { g: "g_back" },
  { to: "/app/inventory", k: "inventory", i: "inv", p: ["inventory.view"] },
  { to: "/app/finance", k: "finance", i: "fin", p: ["finance.view"] },
  { g: "g_admin" },
  { to: "/app/staff", k: "staff", i: "staff", p: ["staff.manage"], hidden: true },
  { to: "/app/settings", k: "settings", i: "set", p: ["settings.manage", "staff.manage", "audit.view"] },
];

export const HOME = { dashboard: "/app/dashboard", pos: "/app/pos", waiter: "/app/waiter", kitchen: "/app/kitchen",
  floor: "/app/floor", inventory: "/app/inventory", finance: "/app/finance" };

export function visibleNav(canAny) {
  const items = NAV.filter((n) => !n.hidden && (n.g || canAny(...n.p)));
  return items.filter((n, i) => !n.g || (items[i + 1] && !items[i + 1].g));
}

export default function Layout() {
  const { me, canAny, logout } = useAuth();
  const { t, lang, setLang } = useLang();
  const [collapsed, setCollapsed] = useState(false);
  const [mnav, setMnav] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const now = useNow(30000);
  const nav = useNavigate();
  const location = useLocation();
  const menuButton = useRef(null);
  const sidebar = useRef(null);
  const current = NAV.find((n) => n.to === location.pathname);
  useEffect(() => { setMnav(false); }, [location.pathname]);
  useEffect(() => {
    if (!mnav) return;
    sidebar.current?.querySelector("a")?.focus();
    const keydown = (e) => {
      if (e.key === "Escape") { setMnav(false); menuButton.current?.focus(); }
      if (e.key === "Tab") {
        const nodes = sidebar.current?.querySelectorAll("a, button");
        const first = nodes?.[0], last = nodes?.[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    };
    const resize = () => { if (window.innerWidth > 760) setMnav(false); };
    window.addEventListener("keydown", keydown);
    window.addEventListener("resize", resize);
    return () => { window.removeEventListener("keydown", keydown); window.removeEventListener("resize", resize); };
  }, [mnav]);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  const initials = me.user.name.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase();

  return (
    <div className={`app ${collapsed ? "collapsed" : ""} ${mnav ? "mnav" : ""}`}>
      {mnav && <button className="nav-backdrop" aria-label="Close navigation" onClick={() => { setMnav(false); menuButton.current?.focus(); }} />}
      <aside ref={sidebar} id="primary-navigation" className="side" aria-label="Restaurant workspace" onClick={(e) => e.target.closest("a") && setMnav(false)}>
        <div className="brand"><div className="logo">R</div><div><b>RestoNex</b><small>{me.branch.name}</small></div></div>
        <button className="mobile-nav-close" onClick={() => { setMnav(false); menuButton.current?.focus(); }} aria-label="Close navigation">×</button>
        <nav className="nav" aria-label="Main navigation">
          {visibleNav(canAny).map((n, i) => n.g ? <div key={i} className="grp">{t(n.g)}</div> : (
            <NavLink key={n.to} to={n.to} title={t(n.k)} aria-label={t(n.k)} className={({ isActive }) => (isActive ? "on" : "")}>
              <Icon k={n.i} /><span>{t(n.k)}</span>
            </NavLink>
          ))}
        </nav>
        <div className="side-foot">
          <div className="avatar">{initials}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{me.user.name}</div>
            <div className="small muted">{me.role.name}</div>
          </div>
          <button className="btn ghost sm" title="Sign out" aria-label="Sign out" onClick={() => { logout(); nav("/login"); }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" /></svg></button>
        </div>
      </aside>
      <div className="main">
        <header className="top">
          <button ref={menuButton} className="burger" aria-label="Toggle navigation" aria-controls="primary-navigation" aria-expanded={window.innerWidth <= 760 ? mnav : !collapsed} onClick={() => (window.innerWidth <= 760 ? setMnav(!mnav) : setCollapsed(!collapsed))}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
          <div className="workspace-title"><span>{me.tenant.name}</span><small>{current ? t(current.k) : me.branch.name}</small></div>
          <div className="sp" />
          <span className={`pill connection ${online ? "ok" : "off"}`}><span className="dot" />{online ? "Online" : "Offline"}</span>
          <button className="lang-btn" onClick={() => setLang(lang === "en" ? "bn" : "en")}>{lang === "en" ? "বাংলা" : "English"}</button>
          <span className="small muted num" id="clock">
            {new Date(now).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dhaka" })}
          </span>
        </header>
        {!online && <div className="banner off">Internet is down on this device. Actions will fail until the connection returns — take orders on paper and enter them after.</div>}
        <main className="content"><div className="page"><Suspense fallback={<Loading />}><Outlet /></Suspense></div></main>
      </div>
    </div>
  );
}
