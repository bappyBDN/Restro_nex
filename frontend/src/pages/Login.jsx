import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useLang } from "../lib/i18n";

/* Small stroke icons (Lucide-style, 24px grid) */
const I = {
  hat: <><path d="M6 13.9A4 4 0 0 1 7.5 6.3a5 5 0 0 1 9 0A4 4 0 0 1 18 13.9V20H6z" /><path d="M6 17h12" /><path d="M10 20v-3M14 20v-3" /></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>,
  lock: <><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /><circle cx="12" cy="16" r="1" /></>,
  eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>,
  eyeOff: <><path d="M9.9 4.2A10 10 0 0 1 12 4c6.5 0 10 8 10 8a17 17 0 0 1-3.1 4.2M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.9 9.9 0 0 0 5.4-1.6" /><path d="M14.1 14.1A3 3 0 1 1 9.9 9.9" /><path d="m2 2 20 20" /></>,
  login: <><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" /><path d="m10 17 5-5-5-5" /><path d="M15 12H3" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></>,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><circle cx="17" cy="9" r="2.5" /><path d="M16 14.2a5 5 0 0 1 5.5 4.8" /></>,
  store: <><path d="M3 9l1.5-5h15L21 9" /><path d="M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z" /><path d="M5 13v8h14v-8M9 21v-5h6v5" /></>,
  chevDown: <path d="m6 9 6 6 6-6" />,
  chevUp: <path d="m18 15-6-6-6 6" />,
  chevRight: <path d="m9 6 6 6-6 6" />,
  pin: <><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>,
  utensils: <><path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v18" /><path d="M17 21V3c-2 0-4 2-4 6v5h4" /></>,
  cloche: <><path d="M3 18h18M4 18a8 8 0 0 1 16 0" /><path d="M12 7V5M10 5h4" /></>,
  chart: <><path d="M3 21h18" /><path d="M6 17v-4M10 17V9M14 17v-6M18 17V5" /><path d="m5 9 5-4 4 3 5-5" /></>,
  crown: <><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" /></>,
  register: <><rect x="3" y="9" width="18" height="12" rx="2" /><path d="M7 9V4h10v5M7 13h2M11 13h2M15 13h2M7 17h10" /></>,
  bell: <><path d="M3 18h18M4 18a8 8 0 0 1 16 0" /><path d="M12 7V5" /></>,
  chef: <><path d="M6 13.9A4 4 0 0 1 7.5 6.3a5 5 0 0 1 9 0A4 4 0 0 1 18 13.9V18H6z" /><path d="M6 21h12" /></>,
  door: <><path d="M5 21V4h9v17M14 6h5v15" /><path d="M3 21h18M11 12h.01" /></>,
  box: <><path d="M21 8 12 3 3 8v8l9 5 9-5z" /><path d="m3 8 9 5 9-5M12 13v8" /></>,
  calc: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 7h8M8 11h2M12 11h2M16 11h0M8 15h2M12 15h2M8 18h2M12 18h2" /></>,
};
const Svg = ({ k, s = 18, w = 1.8 }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{I[k]}</svg>
);

const T = {
  en: { tag1: "Smart Restaurant", tag2: "Management System", h1: "Run your restaurant.", h2: "We handle the details.",
    lead: "One connected workspace for orders, kitchen operations, tables, payments and your team.",
    f1: ["Orders &", "POS"], f2: ["Kitchen & Table", "Management"], f3: ["Revenue &", "Business Insights"], built: "Built for modern restaurants in Bangladesh.",
    welcome: "Welcome back", sub: "Sign in to access your restaurant workspace.", email: "Email Address", password: "Password",
    emailPh: "you@restaurant.com", passPh: "Enter your password", remember: "Remember me", forgot: "Forgot password?", signin: "Sign In",
    or: "OR", demo: "Explore demo workspace", demoSub: "Try RestoNex with a sample restaurant account.", forgotMsg: "Ask your restaurant owner or admin to reset your password in Settings → Users.",
    noAccount: "New restaurant?", create: "Create an account" },
  bn: { tag1: "স্মার্ট রেস্টুরেন্ট", tag2: "ম্যানেজমেন্ট সিস্টেম", h1: "আপনি রেস্টুরেন্ট চালান।", h2: "খুঁটিনাটি আমরা সামলাই।",
    lead: "অর্ডার, কিচেন, টেবিল, পেমেন্ট ও আপনার টিম — সব এক জায়গায়।",
    f1: ["অর্ডার ও", "পিওএস"], f2: ["কিচেন ও টেবিল", "ম্যানেজমেন্ট"], f3: ["আয় ও", "ব্যবসার তথ্য"], built: "বাংলাদেশের আধুনিক রেস্টুরেন্টের জন্য তৈরি।",
    welcome: "আবার স্বাগতম", sub: "আপনার রেস্টুরেন্ট ওয়ার্কস্পেসে সাইন ইন করুন।", email: "ইমেইল", password: "পাসওয়ার্ড",
    emailPh: "you@restaurant.com", passPh: "পাসওয়ার্ড লিখুন", remember: "মনে রাখুন", forgot: "পাসওয়ার্ড ভুলে গেছেন?", signin: "সাইন ইন",
    or: "অথবা", demo: "ডেমো ওয়ার্কস্পেস দেখুন", demoSub: "নমুনা রেস্টুরেন্ট অ্যাকাউন্ট দিয়ে RestoNex চালিয়ে দেখুন।", forgotMsg: "পাসওয়ার্ড রিসেটের জন্য রেস্টুরেন্টের মালিক বা অ্যাডমিনকে বলুন (Settings → Users)।",
    noAccount: "নতুন রেস্টুরেন্ট?", create: "অ্যাকাউন্ট খুলুন" },
};

const DEMO = [
  ["owner", "Owner", "Revenue, menu and settings", "crown", "#b7791f", "#fdf3dc"],
  ["manager", "Manager", "Floor, approvals and menu", "users", "#2f6fb5", "#e7f0fa"],
  ["cashier", "Cashier", "POS, bills and cash shift", "register", "#2f6fb5", "#e7f0fa"],
  ["rahim", "Waiter", "Service tasks and tables", "bell", "#2f7a4f", "#e6f3ea"],
  ["chef", "Chef", "Kitchen display", "chef", "#c2621b", "#fcebdc"],
  ["host", "Host", "Seating and tables", "door", "#b4384f", "#fbe7eb"],
  ["store", "Store Keeper", "Stock and purchases", "box", "#7a4fb5", "#f0e9fa"],
  ["accountant", "Accountant", "Expenses, VAT, P&L", "calc", "#5a52b5", "#ecebfa"],
];

export function AuthSide() {
  const { lang } = useLang();
  const t = T[lang] || T.en;
  return (
    <aside className="lg2-side">
      <div className="lg2-brand">
        <span className="lg2-mark"><Svg k="hat" s={40} w={1.6} /></span>
        <span className="lg2-word">Resto<em>Nex</em></span>
        <span className="lg2-tag">{t.tag1}<br />{t.tag2}</span>
      </div>
      <div className="lg2-hero">
        <h1>{t.h1}<br /><em>{t.h2}</em></h1>
        <p>{t.lead}</p>
      </div>
      <div className="lg2-feats">
        {[["utensils", t.f1], ["cloche", t.f2], ["chart", t.f3]].map(([k, l]) => (
          <div key={k} className="lg2-feat"><Svg k={k} s={34} w={1.5} /><span>{l[0]}<br />{l[1]}</span></div>
        ))}
      </div>
      <div className="lg2-foot"><Svg k="pin" s={18} /><span>{t.built}</span></div>
    </aside>
  );
}

export default function Login() {
  const { login } = useAuth();
  const { lang, setLang } = useLang();
  const t = T[lang] || T.en;
  const nav = useNavigate();
  const [email, setEmail] = useState(localStorage.getItem("rnx_last_email") || "");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(null);
  const [demoOpen, setDemoOpen] = useState(true);

  const go = async (e, p, who = "form") => {
    if (!e || !p) { setErr(lang === "bn" ? "ইমেইল ও পাসওয়ার্ড লিখুন।" : "Enter your email address and password."); return; }
    setBusy(who); setErr(""); setInfo("");
    try {
      await login(e, p, remember);
      if (remember && who === "form") localStorage.setItem("rnx_last_email", e); else if (who === "form") localStorage.removeItem("rnx_last_email");
      nav("/app");
    } catch (ex) { setErr(ex.message); } finally { setBusy(null); }
  };

  return (
    <div className="lg2">
      <AuthSide />
      <main className="lg2-main">
        <div className="lg2-lang">
          <Svg k="globe" s={16} />
          <select value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language">
            <option value="en">English</option><option value="bn">বাংলা</option>
          </select>
          <span className="lg2-lang-chev"><Svg k="chevDown" s={14} w={2} /></span>
        </div>

        <div className="lg2-form-wrap">
          <h2 className="lg2-title">{t.welcome}</h2>
          <p className="lg2-sub">{t.sub}</p>

          <form onSubmit={(e) => { e.preventDefault(); go(email, password); }} noValidate>
            <label className="lg2-label" htmlFor="lg-email">{t.email}</label>
            <div className="lg2-input"><Svg k="mail" s={18} />
              <input id="lg-email" type="email" placeholder={t.emailPh} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required autoFocus={!email} />
            </div>
            <label className="lg2-label" htmlFor="lg-pass">{t.password}</label>
            <div className="lg2-input"><Svg k="lock" s={18} />
              <input id="lg-pass" type={show ? "text" : "password"} placeholder={t.passPh} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required autoFocus={!!email} />
              <button type="button" className="lg2-eye" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}><Svg k={show ? "eyeOff" : "eye"} s={18} /></button>
            </div>
            <div className="lg2-row">
              <label className="lg2-check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /><span>{t.remember}</span></label>
              <button type="button" className="lg2-link" onClick={() => { setErr(""); setInfo(t.forgotMsg); }}>{t.forgot}</button>
            </div>
            {err && <div className="errbox" role="alert" style={{ marginBottom: 14 }}>{err}</div>}
            {info && <div className="note" style={{ marginBottom: 14 }}>{info}</div>}
            <button className="lg2-submit" disabled={!!busy}><Svg k="login" s={18} />{busy === "form" ? "…" : t.signin}</button>
          </form>

          <div className="lg2-or"><span>{t.or}</span></div>

          <section className={`lg2-demo ${demoOpen ? "open" : ""}`}>
            <button type="button" className="lg2-demo-hd" onClick={() => setDemoOpen(!demoOpen)} aria-expanded={demoOpen}>
              <span className="lg2-demo-ic"><Svg k="users" s={26} w={1.6} /></span>
              <span className="lg2-demo-txt"><b>{t.demo}</b><small>{t.demoSub}</small></span>
              <Svg k={demoOpen ? "chevUp" : "chevDown"} s={18} w={2} />
            </button>
            {demoOpen && (
              <div className="lg2-demo-bd">
                <div className="lg2-demo-name"><Svg k="store" s={20} /> Spice Garden, Gulshan</div>
                <div className="lg2-roles">
                  {DEMO.map(([k, n, d, ic, c, bg]) => (
                    <button key={k} type="button" className="lg2-role" disabled={!!busy} onClick={() => go(`${k}@spicegarden.com.bd`, "restonex123", k)}>
                      <span className="lg2-role-ic" style={{ color: c, background: bg }}><Svg k={ic} s={18} /></span>
                      <span className="lg2-role-txt"><b>{n}</b><small>{busy === k ? "Signing in…" : d}</small></span>
                      <span className="lg2-role-chev"><Svg k="chevRight" s={16} w={2} /></span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
          <p className="lg2-signup">{t.noAccount} <Link to="/signup">{t.create}</Link></p>
        </div>
      </main>
    </div>
  );
}
