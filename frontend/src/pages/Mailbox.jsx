import { useEffect, useState } from "react";
import { get, post, put } from "../lib/api";
import { useAuth } from "../lib/auth";
import { dateTime, label } from "../lib/format";
import { Badge, Empty, Kpi, Loading, Modal, PageHead, Status, Switch, Tabs, useData, useToast } from "../components/ui";
import { useLang } from "../lib/i18n";

const AUD = { ALL_OPTED_IN: "All opted-in members", TIER: "A card tier", INACTIVE: "Not visited for N days", MIN_POINTS: "Members with at least N points" };
const VARS = "{{name}} {{restaurant}} {{card}} {{balance}}";

export default function Mailbox() {
  const { t } = useLang();
  const [tab, setTab] = useState("outbox");
  const sum = useData(() => get("/mailbox/summary"), [tab]);
  const s = sum.data;
  return (
    <>
      <PageHead title={t("mailbox")} sub={t("mail_sub")} />
      {s && <>
        {!s.smtp_enabled && <div className="warnbox" style={{ marginBottom: 12 }}>Email sending isn't connected yet: messages are kept here as <b>Simulated</b>. Add SMTP details (e.g. Gmail app password, Zoho, Mailgun) in the backend <code>.env</code> to deliver for real. WhatsApp needs a WhatsApp Business API provider — WhatsApp messages are recorded here until one is connected.</div>}
        <div className="kpi-row section">
          <Kpi l="Reachable members" v={s.reachable_customers} d="Opted in + verified contact" />
          <Kpi l="Sent" v={s.counts.SENT || 0} d={s.smtp_enabled ? "Delivered via SMTP" : "SMTP not connected"} />
          <Kpi l="Not delivered (test mode)" v={s.counts.SIMULATED || 0} d="Recorded only — connect email/WhatsApp to deliver" />
          <Kpi l="Failed / queued" v={`${s.counts.FAILED || 0} / ${s.counts.QUEUED || 0}`} d="Retried automatically" />
        </div>
      </>}
      <Tabs value={tab} onChange={setTab} tabs={[["outbox", "Outbox"], ["campaigns", "Campaigns"], ["auto", "Automations"]]} />
      {tab === "outbox" && <Outbox />}
      {tab === "campaigns" && <Campaigns />}
      {tab === "auto" && <Automations />}
    </>
  );
}

function Outbox() {
  const [kind, setKind] = useState("");
  const [open, setOpen] = useState(null);
  const { data, loading } = useData(() => get(`/mailbox/messages${kind ? `?kind=${kind}` : ""}`), [kind], { poll: 15000 });
  const msg = useData(() => (open ? get(`/mailbox/messages/${open}`) : Promise.resolve(null)), [open]);
  return (
    <>
      <div className="chips" style={{ marginBottom: 12 }}>{[["", "All"], ["CAMPAIGN", "Campaigns"], ["WELCOME", "Welcome"], ["POINTS_EARNED", "Points"], ["NEW_ITEM", "New dish"], ["NEW_OFFER", "Offers"], ["WIN_BACK", "Win-back"], ["OTP", "Codes"]].map(([k, l]) =>
        <button key={k} className={`chip ${kind === k ? "on" : ""}`} onClick={() => setKind(k)}>{l}</button>)}</div>
      {loading && !data ? <Loading /> : (
        <div className="card"><table className="t"><thead><tr><th>When</th><th>To</th><th>Type</th><th>Subject</th><th>Status</th></tr></thead><tbody>
          {data.map((m) => (
            <tr key={m.id} className="click" onClick={() => setOpen(m.id)}>
              <td className="small">{dateTime(m.created_at)}</td><td className="small">{m.customer || m.to}<div className="muted">{m.to}</div></td>
              <td><Badge kind="n">{label(m.kind)}</Badge></td><td>{m.subject}</td><td><Status s={m.status} /></td></tr>))}
          {!data.length && <tr><td colSpan={5}><Empty title="No messages yet" /></td></tr>}
        </tbody></table></div>
      )}
      {open && <Modal wide title={msg.data?.subject || "Message"} onClose={() => setOpen(null)}>
        {!msg.data ? <Loading /> : <>
          <div className="row small" style={{ marginBottom: 10 }}><span>To <b>{msg.data.to}</b> via {msg.data.channel}</span><span style={{ flex: 1 }} /><Status s={msg.data.status} /></div>
          {msg.data.error && <div className="small muted" style={{ marginBottom: 8 }}>{msg.data.error}</div>}
          <div className="mail-body"><iframe title="preview" sandbox="" srcDoc={msg.data.body_html} style={{ width: "100%", height: 380, border: 0, background: "#fff" }} /></div>
        </>}
      </Modal>}
    </>
  );
}

const blank = { name: "", subject: "", body_html: "<p>Hi {{name}},</p>\n<p>Write your message here. You have <b>{{balance}} points</b> on card {{card}}.</p>", audience: "ALL_OPTED_IN", audience_param: "" };

function Campaigns() {
  const { can } = useAuth();
  const toast = useToast();
  const { data, reload, loading } = useData(() => get("/mailbox/campaigns"), []);
  const cfg = useData(() => get("/loyalty/config"), []);
  const [ed, setEd] = useState(null);
  const [reach, setReach] = useState(null);
  const [pv, setPv] = useState(null);
  useEffect(() => {
    if (!ed) return;
    post("/mailbox/audience-preview", { audience: ed.audience, audience_param: ed.audience_param || null }).then(setReach).catch(() => setReach(null));
  }, [ed?.audience, ed?.audience_param]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (send) => {
    try {
      const r = await post("/mailbox/campaigns", { ...ed, audience_param: ed.audience_param || null, send_now: send });
      toast(send ? `Queued for ${r.queued} members` : "Saved as draft"); setEd(null); reload();
    } catch (e) { toast(e.message, "err"); }
  };
  if (loading) return <Loading />;
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}><div className="note" style={{ flex: 1 }}>Tell repeat guests about new dishes and offers. Only members who opted in receive campaigns. Use {VARS} to personalise.</div>
        {can("mailbox.send") && <button className="btn pri" onClick={() => setEd({ ...blank })}>New campaign</button>}</div>
      <div className="card"><table className="t"><thead><tr><th>Campaign</th><th>Audience</th><th>Source</th><th className="r">Recipients</th><th>Status</th><th>Sent</th><th /></tr></thead><tbody>
        {data.map((c) => (
          <tr key={c.id}><td><b>{c.name}</b><div className="small muted">{c.subject}</div></td><td className="small">{AUD[c.audience]}{c.audience_param ? ` (${c.audience_param.length > 20 ? "tier" : c.audience_param})` : ""}</td>
            <td><Badge kind={c.trigger === "MANUAL" ? "n" : "p"}>{c.trigger === "MANUAL" ? "Manual" : `Auto · ${label(c.trigger)}`}</Badge></td>
            <td className="r num">{c.recipients}</td><td><Status s={c.status} /></td><td className="small">{c.sent_at ? dateTime(c.sent_at) : "—"}</td>
            <td>{c.status === "DRAFT" && can("mailbox.send") && <button className="btn sm pri" onClick={async () => { const r = await post(`/mailbox/campaigns/${c.id}/send`); toast(`Queued for ${r.queued}`); reload(); }}>Send</button>}</td></tr>))}
        {!data.length && <tr><td colSpan={7}><Empty title="No campaigns yet" /></td></tr>}
      </tbody></table></div>
      {ed && (
        <Modal wide title="New campaign" onClose={() => setEd(null)} footer={<>
          <button className="btn ghost" onClick={async () => setPv(await post("/mailbox/preview", ed))}>Preview</button><span style={{ flex: 1 }} />
          <button className="btn" onClick={() => save(false)}>Save draft</button>
          <button className="btn pri" disabled={!ed.name || !ed.subject || !reach?.count} onClick={() => save(true)}>Send to {reach?.count ?? "…"} members</button></>}>
          <div className="grid g2" style={{ gap: 12 }}>
            <label className="field">Campaign name<input value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} placeholder="e.g. Eid special menu" /></label>
            <label className="field">Subject<input value={ed.subject} onChange={(e) => setEd({ ...ed, subject: e.target.value })} placeholder="Eid Mubarak from {{restaurant}}" /></label>
            <label className="field">Send to<select value={ed.audience} onChange={(e) => setEd({ ...ed, audience: e.target.value, audience_param: "" })}>{Object.entries(AUD).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            {ed.audience === "TIER" && <label className="field">Tier<select value={ed.audience_param} onChange={(e) => setEd({ ...ed, audience_param: e.target.value })}><option value="">Choose…</option>{(cfg.data?.tiers || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
            {ed.audience === "INACTIVE" && <label className="field">Days since last visit<input type="number" value={ed.audience_param || 30} onChange={(e) => setEd({ ...ed, audience_param: e.target.value })} /></label>}
            {ed.audience === "MIN_POINTS" && <label className="field">Minimum points<input type="number" value={ed.audience_param || 100} onChange={(e) => setEd({ ...ed, audience_param: e.target.value })} /></label>}
          </div>
          <label className="field">Message (HTML allowed)<textarea style={{ height: 160, fontFamily: "ui-monospace,Consolas,monospace", fontSize: 13 }} value={ed.body_html} onChange={(e) => setEd({ ...ed, body_html: e.target.value })} /><div className="hint">Placeholders: {VARS}</div></label>
          {reach && <div className="okbox small">Will reach <b>{reach.count}</b> member(s){reach.sample.length ? `: ${reach.sample.join(", ")}${reach.count > reach.sample.length ? "…" : ""}` : ""}</div>}
        </Modal>
      )}
      {pv && <Modal wide title={pv.subject} onClose={() => setPv(null)}><iframe title="preview" sandbox="" srcDoc={pv.html} style={{ width: "100%", height: 420, border: 0 }} /></Modal>}
    </>
  );
}

function Automations() {
  const { can } = useAuth();
  const toast = useToast();
  const { data, reload, loading } = useData(() => get("/mailbox/automations"), []);
  const [ed, setEd] = useState(null);
  if (loading) return <Loading />;
  const save = async (r, patchR) => {
    try { await put(`/mailbox/automations/${r.id}`, { subject: r.subject, body_html: r.body_html, is_enabled: r.is_enabled, param_days: r.param_days, ...patchR }); toast("Saved"); setEd(null); reload(); } catch (e) { toast(e.message, "err"); }
  };
  const WHEN = { WELCOME: "When a guest joins the rewards card", POINTS_EARNED: "After every paid bill that earns points", NEW_ITEM: "When you add a new dish (and tick “announce”)", NEW_OFFER: "When you create a new offer (and tick “announce”)", WIN_BACK: "Daily check for members who stopped visiting" };
  return (
    <>
      <div className="grid g2">
        {data.map((r) => (
          <div key={r.id} className="card" style={{ padding: 16 }}>
            <div className="row"><b style={{ flex: 1 }}>{r.name}</b>{r.marketing && <Badge kind="p">Marketing</Badge>}<Switch on={r.is_enabled} onChange={(v) => can("mailbox.send") && save(r, { is_enabled: v })} /></div>
            <div className="small muted" style={{ margin: "6px 0" }}>{WHEN[r.trigger]}{r.trigger === "WIN_BACK" ? ` · after ${r.param_days} days` : ""}</div>
            <div className="small">Subject: <i>{r.subject}</i></div>
            <div className="row small" style={{ marginTop: 10 }}><span className="muted" style={{ flex: 1 }}>{r.sent} sent so far{r.marketing ? " · opted-in members only" : ""}</span>{can("mailbox.send") && <button className="btn sm" onClick={() => setEd({ ...r })}>Edit message</button>}</div>
          </div>))}
      </div>
      {ed && (
        <Modal wide title={ed.name} onClose={() => setEd(null)} footer={<><button className="btn ghost" onClick={() => setEd(null)}>Cancel</button><button className="btn pri" onClick={() => save(ed, {})}>Save</button></>}>
          <label className="field">Subject<input value={ed.subject} onChange={(e) => setEd({ ...ed, subject: e.target.value })} /></label>
          <label className="field">Message (HTML)<textarea style={{ height: 180, fontFamily: "ui-monospace,Consolas,monospace", fontSize: 13 }} value={ed.body_html} onChange={(e) => setEd({ ...ed, body_html: e.target.value })} />
            <div className="hint">Placeholders: {VARS} {"{{points}} {{item}} {{price}} {{offer}}"}</div></label>
          {ed.trigger === "WIN_BACK" && <label className="field">Inactive for (days)<input type="number" min={7} value={ed.param_days} onChange={(e) => setEd({ ...ed, param_days: +e.target.value })} /></label>}
        </Modal>
      )}
    </>
  );
}
