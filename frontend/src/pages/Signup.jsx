import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { AuthSide } from "./Login";

export default function Signup() {
  const { signup } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ restaurant: "", branch_name: "", branch_code: "", owner_name: "", email: "", phone: "", password: "", pin: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      await signup({ ...f, branch_name: f.branch_name || f.restaurant, branch_code: (f.branch_code || f.restaurant.slice(0, 3)).toUpperCase(), pin: f.pin || null, phone: f.phone || null });
      nav("/app/menu");
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };
  return (
    <div className="auth">
      <AuthSide />
      <main className="auth-main" style={{ maxWidth: 600 }}>
        <h1>Create your restaurant</h1>
        <p className="sub" style={{ marginBottom: 24 }}>We set up roles, kitchen stations, menu categories, a rewards card and customer emails. You'll add dishes next.</p>
        <form onSubmit={submit}>
          <div className="form-grid">
            <label className="field">Restaurant name<input value={f.restaurant} onChange={set("restaurant")} required placeholder="e.g. Kacchi Bhai" /></label>
            <label className="field">Branch<input value={f.branch_name} onChange={set("branch_name")} placeholder="e.g. Dhanmondi" /></label>
            <label className="field">Branch code<input value={f.branch_code} onChange={set("branch_code")} maxLength={6} placeholder="DHN" /><div className="hint">Appears in order numbers, e.g. DHN-1202-0001</div></label>
            <label className="field">Your name<input value={f.owner_name} onChange={set("owner_name")} required /></label>
            <label className="field">Email<input type="email" value={f.email} onChange={set("email")} required /></label>
            <label className="field">Mobile<input value={f.phone} onChange={set("phone")} placeholder="01XXXXXXXXX" /></label>
            <label className="field">Password<input type="password" value={f.password} onChange={set("password")} required minLength={6} /></label>
            <label className="field">Approval PIN<input value={f.pin} onChange={set("pin")} pattern="\d{4,6}" inputMode="numeric" placeholder="4–6 digits" /><div className="hint">Used to approve voids and large discounts</div></label>
          </div>
          {err && <div className="errbox" style={{ marginBottom: 16 }}>{err}</div>}
          <button className="btn pri lg block" disabled={busy}>{busy ? "Setting up…" : "Create restaurant"}</button>
        </form>
        <p className="small muted" style={{ marginTop: 16 }}>Already have an account? <Link to="/login">Sign in</Link></p>
      </main>
    </div>
  );
}
