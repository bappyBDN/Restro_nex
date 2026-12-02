import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";

const DEMO = [
  ["owner", "Owner", "Revenue, menu, settings"], ["manager", "Manager", "Floor, approvals, menu"], ["cashier", "Cashier", "POS, bills, cash shift"],
  ["rahim", "Waiter", "Service tasks, tables"], ["chef", "Chef", "Kitchen display"], ["host", "Host", "Seating and tables"],
  ["store", "Store keeper", "Stock and purchases"], ["accountant", "Accountant", "Expenses, VAT, P&L"],
];

export function AuthSide() {
  return (
    <aside className="auth-side">
      <div className="row" style={{ gap: 10 }}><div className="logo">R</div><span style={{ color: "#fff", fontWeight: 600 }}>RestoNex</span></div>
      <div style={{ marginTop: "auto" }}>
        <h2>Orders, kitchen, tables and payments in one place.</h2>
        <p>Built for restaurants in Bangladesh: Bangla and English menus, bKash, Nagad and Bangla QR, VAT invoices and a rewards card that brings guests back.</p>
      </div>
      <div className="small" style={{ color: "#77726b", marginTop: 32 }}>© {new Date().getFullYear()} RestoNex</div>
    </aside>
  );
}

export default function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async (e, p) => {
    setBusy(true); setErr("");
    try { await login(e, p); nav("/app"); } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };
  return (
    <div className="auth">
      <AuthSide />
      <main className="auth-main">
        <h1>Sign in</h1>
        <p className="sub" style={{ marginBottom: 24 }}>Use the account your restaurant gave you.</p>
        <form onSubmit={(e) => { e.preventDefault(); go(email, password); }}>
          <label className="field">Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus autoComplete="username" /></label>
          <label className="field">Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></label>
          {err && <div className="errbox" style={{ marginBottom: 16 }}>{err}</div>}
          <button className="btn pri lg block" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </form>
        <p className="small muted" style={{ marginTop: 16 }}>New restaurant? <Link to="/signup">Create an account</Link></p>

        <div style={{ borderTop: "1px solid var(--line)", marginTop: 32, paddingTop: 20 }}>
          <div className="row" style={{ marginBottom: 12 }}><h3>Demo: Spice Garden, Gulshan</h3><span className="sp" /><span className="small muted">Password restonex123 · PIN 1234</span></div>
          <div className="grid g2" style={{ gap: 8 }}>
            {DEMO.map(([k, n, d]) => (
              <button key={k} className="rolecard" disabled={busy} onClick={() => go(`${k}@spicegarden.com.bd`, "restonex123")}>
                <div><div style={{ fontWeight: 500 }}>{n}</div><div className="small muted">{d}</div></div>
              </button>))}
          </div>
        </div>
      </main>
    </div>
  );
}
