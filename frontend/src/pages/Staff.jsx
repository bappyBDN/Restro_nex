import { useState } from "react";
import { get, post, put } from "../lib/api";
import { useAuth } from "../lib/auth";
import { dateTime } from "../lib/format";
import { Badge, Loading, Modal, PageHead, Switch, Tabs, useData, useToast } from "../components/ui";

export default function Staff() {
  const [tab, setTab] = useState("people");
  return (
    <>
      <PageHead title="Staff & Roles" sub="Give each person a role. The server checks the role's permissions on every action — hiding a button is never the only protection." />
      <Tabs value={tab} onChange={setTab} tabs={[["people", "Staff accounts"], ["roles", "Roles & permissions"]]} />
      {tab === "people" ? <People /> : <Roles />}
    </>
  );
}

export function People() {
  const { me } = useAuth();
  const toast = useToast();
  const staff = useData(() => get("/staff"), []);
  const roles = useData(() => get("/staff/roles"), []);
  const floor = useData(() => get("/floor"), []);
  const [ed, setEd] = useState(null);
  if (!staff.data || !roles.data) return <Loading />;
  const save = async () => {
    try {
      const body = { ...ed, password: ed.password || null, pin: ed.pin || null, phone: ed.phone || null };
      if (ed.id) await put(`/staff/${ed.id}`, body); else await post("/staff", body);
      toast("Saved"); setEd(null); staff.reload(); roles.reload();
    } catch (e) { toast(e.message, "err"); }
  };
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}><span style={{ flex: 1 }} /><button className="btn pri" onClick={() => setEd({ full_name: "", email: "", phone: "", role_id: roles.data.find((r) => r.key === "waiter")?.id, password: "", pin: "", is_active: true, area_ids: [] })}>+ Add staff</button></div>
      <div className="card"><table className="t"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Approval PIN</th><th>Last sign-in</th><th>Status</th><th /></tr></thead><tbody>
        {staff.data.map((u) => <tr key={u.id}><td><b>{u.full_name}</b>{u.id === me.user.id && <span className="small muted"> (you)</span>}</td><td className="small">{u.email}</td><td><Badge kind="p">{u.role_name}</Badge></td>
          <td>{u.has_pin ? "✓" : "—"}</td><td className="small">{u.last_login_at ? dateTime(u.last_login_at) : "Never"}</td><td>{u.is_active ? <Badge kind="ok">Active</Badge> : <Badge kind="n">Disabled</Badge>}</td>
          <td className="r"><button className="btn sm" onClick={() => setEd({ ...u, password: "", pin: "" })}>Edit</button></td></tr>)}
      </tbody></table></div>
      {ed && (
        <Modal title={ed.id ? `Edit ${ed.full_name}` : "Add staff member"} onClose={() => setEd(null)} footer={<button className="btn pri" onClick={save}>Save</button>}>
          <div className="grid g2" style={{ gap: 12 }}>
            <label className="field">Full name<input value={ed.full_name} onChange={(e) => setEd({ ...ed, full_name: e.target.value })} /></label>
            <label className="field">Email (login)<input value={ed.email} onChange={(e) => setEd({ ...ed, email: e.target.value })} /></label>
            <label className="field">Mobile<input value={ed.phone || ""} onChange={(e) => setEd({ ...ed, phone: e.target.value })} /></label>
            <label className="field">Role<select value={ed.role_id} onChange={(e) => setEd({ ...ed, role_id: e.target.value })}>{roles.data.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
            <label className="field">{ed.id ? "New password (optional)" : "Password"}<input type="password" value={ed.password} onChange={(e) => setEd({ ...ed, password: e.target.value })} /></label>
            <label className="field">Approval PIN (managers)<input value={ed.pin} inputMode="numeric" placeholder={ed.has_pin ? "•••• (unchanged)" : "4–6 digits"} onChange={(e) => setEd({ ...ed, pin: e.target.value.replace(/\D/g, "") })} /></label>
          </div>
          {roles.data.find((r) => r.id === ed.role_id)?.key === "waiter" && floor.data && (
            <div className="field">Floor sections this waiter covers<div className="chips" style={{ marginTop: 6 }}>{floor.data.areas.map((a) => (
              <button key={a.id} type="button" className={`chip ${ed.area_ids.includes(a.id) ? "on" : ""}`} onClick={() => setEd({ ...ed, area_ids: ed.area_ids.includes(a.id) ? ed.area_ids.filter((x) => x !== a.id) : [...ed.area_ids, a.id] })}>{a.name}</button>))}</div></div>)}
          <label className="row small"><Switch on={ed.is_active} onChange={(v) => setEd({ ...ed, is_active: v })} /> Account active</label>
        </Modal>
      )}
    </>
  );
}

export function Roles() {
  const toast = useToast();
  const roles = useData(() => get("/staff/roles"), []);
  const perms = useData(() => get("/staff/permissions"), []);
  const [dirty, setDirty] = useState({});
  const [nr, setNr] = useState(null);
  if (!roles.data || !perms.data) return <Loading />;
  const modules = [...new Set(perms.data.map((p) => p.module))];
  const has = (r, k) => (dirty[r.id] ? dirty[r.id].includes(k) : r.permissions.includes(k));
  const toggle = (r, k) => {
    if (r.key === "owner") return;
    const cur = dirty[r.id] || r.permissions;
    setDirty({ ...dirty, [r.id]: cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k] });
  };
  const saveAll = async () => {
    try { for (const [id, p] of Object.entries(dirty)) await put(`/staff/roles/${id}/permissions`, { permissions: p }); toast("Permissions saved — they apply on the next action"); setDirty({}); roles.reload(); } catch (e) { toast(e.message, "err"); }
  };
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}><div className="note" style={{ flex: 1 }}>Tick what each role may do. Owner always has full access. Changes are recorded in the audit log.</div>
        <button className="btn" onClick={() => setNr({ name: "", description: "", permissions: [] })}>+ Custom role</button>
        <button className="btn pri" disabled={!Object.keys(dirty).length} onClick={saveAll}>Save changes</button></div>
      <div className="card" style={{ overflow: "auto" }}>
        <table className="t perm-grid"><thead><tr><th>Permission</th>{roles.data.map((r) => <th key={r.id}>{r.name}<div className="small muted" style={{ fontWeight: 400 }}>{r.staff_count} staff</div></th>)}</tr></thead>
          <tbody>{modules.map((m) => [
            <tr key={m}><td colSpan={roles.data.length + 1} style={{ background: "var(--n50)", fontWeight: 700 }}>{m}</td></tr>,
            ...perms.data.filter((p) => p.module === m).map((p) => (
              <tr key={p.key}><td><div>{p.description}</div><code className="small muted">{p.key}</code></td>
                {roles.data.map((r) => <td key={r.id}><input type="checkbox" checked={has(r, p.key)} disabled={r.key === "owner"} onChange={() => toggle(r, p.key)} /></td>)}</tr>)),
          ])}</tbody></table>
      </div>
      {nr && <Modal title="New custom role" onClose={() => setNr(null)} footer={<button className="btn pri" onClick={async () => { try { await post("/staff/roles", nr); setNr(null); roles.reload(); } catch (e) { toast(e.message, "err"); } }}>Create</button>}>
        <label className="field">Role name<input value={nr.name} onChange={(e) => setNr({ ...nr, name: e.target.value })} placeholder="e.g. Head waiter" /></label>
        <label className="field">Description<input value={nr.description} onChange={(e) => setNr({ ...nr, description: e.target.value })} /></label>
        <label className="field">Opens on<select value={nr.home_view || "dashboard"} onChange={(e) => setNr({ ...nr, home_view: e.target.value })}>{["dashboard", "pos", "waiter", "kitchen", "floor", "inventory", "finance"].map((x) => <option key={x}>{x}</option>)}</select></label>
        <p className="small muted">Then tick its permissions in the grid.</p>
      </Modal>}
    </>
  );
}
