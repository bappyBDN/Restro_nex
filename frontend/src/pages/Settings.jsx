import { useEffect, useState } from "react";
import { del, get, patch, post, put } from "../lib/api";
import { useAuth } from "../lib/auth";
import { dateTime, METHOD_LABEL } from "../lib/format";
import { Loading, Modal, PageHead, Switch, useData, useDialog, useToast } from "../components/ui";
import { useLang } from "../lib/i18n";
import { QrModal } from "./Floor";
import { playAlert, unlockNow, useSoundDiagnostics } from "../lib/alertSound";
import { SoundSettingsPanel } from "../components/SoundControl";
import { updatePrefsLocally, useRealtimeDiagnostics } from "../lib/realtime";

const SECTIONS = [
  ["general", "Restaurant", "settings.manage"], ["tax", "Tax & charges", "settings.manage"], ["payments", "Payments", "settings.manage"],
  ["tables", "Tables & QR codes", "settings.manage"], ["alerts", "Alerts & sounds", "tasks.manage"],
  ["notifications", "Notifications", "mailbox.view"], ["audit", "Audit log", "audit.view"],
];

export default function Settings({ initial }) {
  const { can } = useAuth();
  const { t } = useLang();
  const visible = SECTIONS.filter(([, , p]) => can(p));
  const [sec, setSec] = useState(initial && visible.some(([k]) => k === initial) ? initial : visible[0]?.[0]);
  return (
    <>
      <PageHead title={t("settings")} sub={t("settings_sub")} />
      <div className="settings">
        <nav className="settings-nav" aria-label={t("settings")}>{visible.map(([k, l]) => <button type="button" key={k} className={sec === k ? "on" : ""} aria-current={sec === k ? "page" : undefined} onClick={() => setSec(k)}>{l}</button>)}</nav>
        <div>
          {["general", "tax", "payments"].includes(sec) && <BranchSettings section={sec} />}
          {sec === "tables" && <Tables />}
          {sec === "alerts" && <AlertSettings />}
          {sec === "notifications" && <Notifications />}
          {sec === "audit" && <Audit />}
        </div>
      </div>
    </>
  );
}

const Section = ({ title, sub, children, wide }) => (
  <div className="settings-section" style={wide ? { maxWidth: "none" } : undefined}><h2>{title}</h2>{sub && <div className="sub">{sub}</div>}{children}</div>
);

function BranchSettings({ section }) {
  const { refresh } = useAuth();
  const toast = useToast();
  const { data, reload } = useData(() => get("/settings"), []);
  const [f, setF] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (data) setF({ restaurant_name: data.tenant.name, legal_name: data.tenant.legal_name || "", bin_no: data.tenant.bin_no || "", tenant_phone: data.tenant.phone || "",
      tenant_email: data.tenant.email || "", branch_name: data.branch.name, address: data.branch.address || "", branch_phone: data.branch.phone || "",
      outlet_category: data.branch.outlet_category, vat_rate_bp: data.branch.vat_rate_bp, service_charge_bp: data.branch.service_charge_bp,
      qr_auto_open: data.branch.qr_auto_open, task_ack_seconds: data.branch.task_ack_seconds,
      payment_methods: data.branch.payment_methods, receipt_footer: data.branch.receipt_footer || "" });
  }, [data]);
  if (!f) return <Loading />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setSaving(true);
    try { await patch("/settings", f); toast("Settings saved"); refresh(); reload(); } catch (e) { toast(e.message, "err"); } finally { setSaving(false); }
  };
  const footer = <div className="row" style={{ marginTop: 8 }}><button className="btn pri" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save changes"}</button></div>;

  if (section === "general") return (
    <Section title="Restaurant" sub="Shown on receipts, the guest QR menu and customer emails.">
      <div className="card"><div className="bd">
        <div className="form-grid">
          <label className="field">Restaurant name<input value={f.restaurant_name} onChange={set("restaurant_name")} /></label>
          <label className="field">Legal name<input value={f.legal_name} onChange={set("legal_name")} /></label>
          <label className="field">Branch name<input value={f.branch_name} onChange={set("branch_name")} /></label>
          <label className="field">Branch phone<input value={f.branch_phone} onChange={set("branch_phone")} /></label>
          <label className="field">Business phone<input value={f.tenant_phone} onChange={set("tenant_phone")} /></label>
          <label className="field">Business email<input value={f.tenant_email} onChange={set("tenant_email")} /></label>
        </div>
        <label className="field">Address<input value={f.address} onChange={set("address")} /><div className="hint">Printed at the top of every receipt</div></label>
        <h3 style={{ margin: "8px 0 12px" }}>Service</h3>
        <label className="field" style={{ maxWidth: 320 }}>Waiters must acknowledge a task within (seconds)<input type="number" min={15} max={900} value={f.task_ack_seconds} onChange={(e) => setF({ ...f, task_ack_seconds: +e.target.value })} />
          <div className="hint">If nobody responds, the task moves to another waiter, then to the manager.</div></label>
        <label className="row" style={{ alignItems: "flex-start", marginBottom: 16 }}><Switch on={f.qr_auto_open} onChange={(v) => setF({ ...f, qr_auto_open: v })} />
          <span><span style={{ fontWeight: 500 }}>Guests can start ordering by scanning the table QR</span><div className="small muted">Turn off to allow ordering only after a host seats the guests.</div></span></label>
        {footer}
      </div></div>
    </Section>
  );
  if (section === "tax") return (
    <Section title="Tax & charges" sub="Applied to every new bill. Confirm rates with your VAT adviser.">
      <div className="card"><div className="bd">
        <div className="form-grid">
          <label className="field">BIN (VAT registration)<input value={f.bin_no} onChange={set("bin_no")} placeholder="000000000-0000" /></label>
          <label className="field">Outlet category<select value={f.outlet_category} onChange={set("outlet_category")}>
            {data.vat_categories.map((c) => <option key={c.key} value={c.key}>{c.label}{c.rate_bp != null ? ` — ${c.rate_bp / 100}%` : ""}</option>)}</select></label>
          {f.outlet_category === "CUSTOM" && <label className="field">VAT rate (%)<input type="number" step="0.5" value={f.vat_rate_bp / 100} onChange={(e) => setF({ ...f, vat_rate_bp: Math.round(+e.target.value * 100) })} /></label>}
          <label className="field">Service charge (%)<input type="number" min={0} max={20} step="0.5" value={f.service_charge_bp / 100} onChange={(e) => setF({ ...f, service_charge_bp: Math.round(+e.target.value * 100) })} /></label>
        </div>
        <div className="warnbox" style={{ marginBottom: 16 }}>The rates listed are examples. Supplementary duty, where it applies, is a separate line.</div>
        {footer}
      </div></div>
    </Section>
  );
  return (
    <Section title="Payments" sub="Choose which payment methods cashiers can accept. Cash is always available.">
      <div className="card"><div className="bd">
        {["CASH", "BKASH", "NAGAD", "BANGLA_QR", "CARD"].map((m) => (
          <div key={m} className="list-row">
            <span className="sp"><span style={{ fontWeight: 500 }}>{METHOD_LABEL[m]}</span>
              <div className="small muted">{m === "CASH" ? "Change is calculated automatically" : m === "CARD" ? "External card terminal — enter the approval code" : "Cashier enters the transaction ID (TrxID) to confirm"}</div></span>
            <Switch on={f.payment_methods.includes(m)} onChange={(v) => m !== "CASH" && setF({ ...f, payment_methods: v ? [...f.payment_methods, m] : f.payment_methods.filter((x) => x !== m) })} />
          </div>))}
        <label className="field" style={{ marginTop: 16 }}>Receipt footer<input value={f.receipt_footer} maxLength={200} onChange={set("receipt_footer")} placeholder="e.g. Thank you for dining with us · Wi-Fi: SpiceGarden" /></label>
        {footer}
      </div></div>
    </Section>
  );
}

function Tables() {
  const toast = useToast();
  const dlg = useDialog();
  const { t: tr } = useLang();
  const { data, reload } = useData(() => get("/floor"), []);
  const [ed, setEd] = useState(null);
  const [qr, setQr] = useState(null);
  if (!data) return <Loading />;
  const save = async () => {
    try { if (ed.id) await patch(`/floor/tables/${ed.id}`, ed); else await post("/floor/tables", ed); toast("Table saved"); setEd(null); reload(); } catch (e) { toast(e.message, "err"); }
  };
  return (
    <Section title="Tables & QR codes" sub="Each table has its own QR code. Replace a code if a photo of it is being misused." wide>
      <div className="row" style={{ marginBottom: 12, justifyContent: "flex-end" }}>
        <button className="btn" onClick={async () => { const n = await dlg.prompt({ title: tr("add_area"), label: tr("area_name"), placeholder: tr("area_ph"), okLabel: tr("add") }); if (n) { try { await post("/floor/areas", { name: n }); reload(); } catch (e) { toast(e.message, "err"); } } }}>Add area</button>
        <button className="btn" onClick={() => setQr(data.tables)}>Print all QR codes</button>
        <button className="btn pri" onClick={() => setEd({ code: "", capacity: 4, area_id: data.areas[0]?.id || null })}>Add table</button>
      </div>
      <div className="card"><div className="table-wrap"><table className="t"><thead><tr><th>Table</th><th>Area</th><th className="r">Seats</th><th>Status</th><th>QR link</th><th /></tr></thead><tbody>
        {data.tables.map((t) => <tr key={t.id}><td className="strong">{t.code}</td><td>{data.areas.find((a) => a.id === t.area_id)?.name || "—"}</td><td className="r num">{t.capacity}</td><td className="muted">{t.status}</td>
          <td className="small"><a href={t.qr_url} target="_blank" rel="noreferrer">Open guest menu</a></td>
          <td className="r" style={{ whiteSpace: "nowrap" }}>
            <button className="btn sm ghost" onClick={() => setQr([t])}>QR</button>
            <button className="btn sm ghost" onClick={async () => { if (await dlg.confirm({ title: "Replace QR code", body: `Replace the QR code for ${t.code}? The old sticker will stop working.`, okLabel: "Replace QR", danger: true })) { try { await post(`/floor/tables/${t.id}/rotate-qr`); toast("New QR code issued — print and replace the sticker"); reload(); } catch (e) { toast(e.message, "err"); } } }}>Replace QR</button>
            <button className="btn sm" onClick={() => setEd({ ...t })}>Edit</button>
            <button className="btn sm ghost" style={{ color: "var(--err)" }} onClick={async () => { if (await dlg.confirm({ title: "Remove table", body: `Remove table ${t.code}?`, okLabel: "Remove", danger: true })) { try { await del(`/floor/tables/${t.id}`); reload(); } catch (e) { toast(e.message, "err"); } } }}>Remove</button>
          </td></tr>)}
      </tbody></table></div></div>
      {ed && <Modal title={ed.id ? `Edit ${ed.code}` : "Add table"} onClose={() => setEd(null)} footer={<><button className="btn ghost" onClick={() => setEd(null)}>Cancel</button><button className="btn pri" onClick={save}>Save</button></>}>
        <label className="field">Table name<input value={ed.code} onChange={(e) => setEd({ ...ed, code: e.target.value })} placeholder="T13" /></label>
        <label className="field">Seats<input type="number" min={1} value={ed.capacity} onChange={(e) => setEd({ ...ed, capacity: +e.target.value })} /></label>
        <label className="field">Area<select value={ed.area_id || ""} onChange={(e) => setEd({ ...ed, area_id: e.target.value || null })}><option value="">None</option>{data.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      </Modal>}
      {qr && <QrModal tables={qr} onClose={() => setQr(null)} />}
    </Section>
  );
}

/* One real email through the server's SMTP, so a manager can confirm delivery (and see the server's error if not). */
function TestEmail({ enabled }) {
  const { me } = useAuth();
  const toast = useToast();
  const [to, setTo] = useState(me.user.email || "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const send = async (e) => {
    e.preventDefault();
    setBusy(true); setResult(null);
    try { const r = await post("/settings/test-email", { to }); setResult({ ok: true, msg: `Sent to ${r.to}. Check the inbox (and spam folder).` }); toast("Test email sent", "ok"); }
    catch (err) { setResult({ ok: false, msg: err.message }); } finally { setBusy(false); }
  };
  return (
    <form className="list-row test-email" onSubmit={send}>
      <span className="sp"><span style={{ fontWeight: 500 }}>Send a test email</span>
        <div className="small muted">{enabled ? "Sends one real message now through your SMTP server." : "Connect SMTP first."}</div>
        {result && <div className={`small ${result.ok ? "ok-text" : "err-text"}`} role="status" style={{ marginTop: 4 }}>{result.msg}</div>}</span>
      <input type="email" required value={to} onChange={(e) => setTo(e.target.value)} placeholder="you@yourdomain.com" aria-label="Send test to" disabled={!enabled} />
      <button type="submit" className="btn" disabled={!enabled || busy}>{busy ? "Sending…" : "Send test"}</button>
    </form>
  );
}

function Notifications() {
  const { can } = useAuth();
  const toast = useToast();
  const { data, reload } = useData(() => get("/mailbox/automations"), []);
  const sys = useData(() => (can("settings.manage") ? get("/settings") : Promise.resolve(null)), []);
  if (!data) return <Loading />;
  const WHEN = { WELCOME: "When a guest joins the rewards card", POINTS_EARNED: "After each paid bill that earns points", NEW_ITEM: "When you add a dish and choose to announce it",
    NEW_OFFER: "When you create an offer and choose to announce it", WIN_BACK: "Daily, for members who haven't visited recently" };
  const toggle = async (r, v) => {
    try { await put(`/mailbox/automations/${r.id}`, { subject: r.subject, body_html: r.body_html, is_enabled: v, param_days: r.param_days }); toast(`${r.name}: ${v ? "on" : "off"}`); reload(); } catch (e) { toast(e.message, "err"); }
  };
  const s = sys.data?.system;
  return (
    <Section title="Notifications" sub="Automatic messages to rewards members. Edit the wording in Mailbox → Automations.">
      {s && <div className="card section"><div className="bd">
        <div className="list-row"><span className="sp"><span style={{ fontWeight: 500 }}>Email delivery</span><div className="small muted">{s.smtp_enabled ? "Connected through SMTP" : "Not connected — messages are kept in the Mailbox as Simulated. Add SMTP details to the server .env file."}</div></span><span className={`badge ${s.smtp_enabled ? "b-ok" : "b-wa"}`}>{s.smtp_enabled ? "Connected" : "Not connected"}</span></div>
        <TestEmail enabled={s.smtp_enabled} />
        <div className="list-row"><span className="sp"><span style={{ fontWeight: 500 }}>WhatsApp delivery</span><div className="small muted">Requires a WhatsApp Business API provider</div></span><span className="badge b-wa">Not connected</span></div>
      </div></div>}
      <div className="card"><div className="bd">
        {data.map((r) => (
          <div key={r.id} className="list-row">
            <span className="sp"><span style={{ fontWeight: 500 }}>{r.name}</span><div className="small muted">{WHEN[r.trigger]}{r.trigger === "WIN_BACK" ? ` (${r.param_days} days)` : ""} · {r.sent} sent{r.marketing ? " · only to members who opted in" : ""}</div></span>
            <Switch on={r.is_enabled} onChange={(v) => can("mailbox.send") && toggle(r, v)} />
          </div>))}
      </div></div>
    </Section>
  );
}

/* Manager panel: which guest requests / kitchen tickets notify staff and ring the alert sound (branch-wide, live). */
function AlertSettings() {
  const { t, lang } = useLang();
  const toast = useToast();
  const { data, reload } = useData(() => get("/alerts/prefs"), []);
  const [busy, setBusy] = useState(null);
  const audio = useSoundDiagnostics();
  const rt = useRealtimeDiagnostics(2000);
  if (!data) return <Loading />;
  const prefs = data.prefs;
  const live = rt.status === "live";
  const rows = [["waiter", "service"], ["cleaning", "service"], ["billing", "service"], ["kitchen", "kitchen"]];
  const save = async (key, value) => {
    setBusy(key);
    try {
      const r = await put("/alerts/prefs", { [key]: value });
      updatePrefsLocally(r.prefs);
      await reload();
      toast(t("al_saved"), "ok");
    } catch (e) { toast(e.message, "err"); } finally { setBusy(null); }
  };
  const test = async () => { await unlockNow(); playAlert("service", { force: true }); };
  const wsAge = rt.lastMessageAt ? Math.max(0, Math.round((Date.now() - rt.lastMessageAt) / 1000)) : null;
  const wsText = live ? t("snd_diag_live", { s: wsAge ?? 0 })
    : rt.status === "connecting" || wsAge == null ? t("snd_diag_waiting") : t("snd_diag_off", { s: wsAge });
  const lastAlert = audio.lastPlayAt
    ? new Date(audio.lastPlayAt).toLocaleTimeString(lang === "bn" ? "bn-BD" : "en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : t("snd_diag_never");
  const queued = audio.pending.map((k) => t(k === "kitchen" ? "snd_kind_kitchen" : "snd_kind_service"));
  return (
    <Section title={t("al_title")} sub={t("al_sub")}>
      <div className="card"><div className="bd">
        {rows.map(([k]) => (
          <div key={k} className="list-row">
            <span className="sp"><span style={{ fontWeight: 500 }}>{t(`al_${k}`)}</span><div className="small muted">{t(`al_${k}_sub`)}</div></span>
            <Switch on={prefs[k]} title={t(`al_${k}`)} onChange={(v) => data.can_edit && busy === null && save(k, v)} />
          </div>
        ))}
      </div></div>
      <h3 className="sound-h">{t("snd_device")}</h3>
      <div className="card section"><div className="bd">
        <SoundSettingsPanel />
        <p className="small muted" style={{ marginTop: 12 }}>{t("snd_device_note")} {t("al_files")}</p>
      </div></div>
      <h3 className="sound-h">{t("snd_diag")}</h3>
      <div className="card section"><div className="bd">
        <div className="list-row">
          <span className="sp"><span style={{ fontWeight: 500 }}>{t("snd_diag_ws")}</span>
            <div className="small muted">{wsText}</div></span>
          <span className={`badge ${live ? "b-ok" : "b-wa"}`}>{live ? t("al_live") : t("al_poll")}</span>
        </div>
        <div className="list-row">
          <span className="sp"><span style={{ fontWeight: 500 }}>{t("snd_diag_audio")}</span>
            <div className="small muted">{audio.unlocked ? t("snd_diag_audio_ok") : t("al_locked")}</div></span>
          <span className={`badge ${audio.unlocked ? "b-ok" : "b-wa"}`}>{audio.unlocked ? t("snd_diag_ready") : t("snd_diag_blocked")}</span>
        </div>
        <div className="list-row">
          <span className="sp"><span style={{ fontWeight: 500 }}>{t("snd_diag_last")}</span>
            <div className="small muted">{lastAlert}{queued.length ? ` · ${t("snd_diag_pending")}: ${queued.join(", ")}` : ""}</div></span>
          <button type="button" className="btn sm" onClick={test}>{t("snd_diag_test")}</button>
        </div>
        <p className="small muted" style={{ marginTop: 8 }}>{t("snd_diag_hint")}</p>
      </div></div>
    </Section>
  );
}

function Audit() {
  const { data } = useData(() => get("/audit?limit=200"), []);
  if (!data) return <Loading />;
  return (
    <Section title="Audit log" sub="A permanent record of sensitive actions. Entries cannot be edited or deleted." wide>
      <div className="card"><div className="table-wrap"><table className="t"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Details</th></tr></thead><tbody>
        {data.map((a) => <tr key={a.id}><td className="small num" style={{ whiteSpace: "nowrap" }}>{dateTime(a.at)}</td><td className="small">{a.actor}</td><td><code>{a.action}</code></td><td style={{ fontSize: 13 }}>{a.summary}</td></tr>)}
      </tbody></table></div></div>
    </Section>
  );
}
