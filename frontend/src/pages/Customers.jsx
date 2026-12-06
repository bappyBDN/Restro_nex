import { useState } from "react";
import { get, patch, post, put } from "../lib/api";
import { useAuth } from "../lib/auth";
import { dateShort, dateTime, tk, tk0 } from "../lib/format";
import { Badge, Empty, ErrorBox, Kpi, Loading, Modal, PageHead, Switch, Tabs, TakaInput, useData, useToast } from "../components/ui";
import { MemberCard } from "../components/PayModal";

export default function Customers() {
  const [tab, setTab] = useState("list");
  return (
    <>
      <PageHead title="Customers" sub="Guests join the rewards card from the table QR or at the POS by confirming their email or WhatsApp number." />
      <Tabs value={tab} onChange={setTab} tabs={[["list", "Members"], ["offers", "Offers"], ["rules", "Tiers & points"]]} />
      {tab === "list" && <Members />}
      {tab === "offers" && <Offers />}
      {tab === "rules" && <Rules />}
    </>
  );
}

function Members() {
  const [q, setQ] = useState("");
  const [seg, setSeg] = useState("");
  const [open, setOpen] = useState(null);
  const stats = useData(() => get("/customers/stats"), []);
  const list = useData(() => get(`/customers?${new URLSearchParams({ ...(q && { q }), ...(seg && { segment: seg }) })}`), [q, seg]);
  const s = stats.data;
  return (
    <>
      {s && <div className="kpi-row section">
        <Kpi l="Card members" v={s.total.toLocaleString("en-IN")} d={`${s.new_this_month} joined this month`} cls="up" />
        <Kpi l="Repeat guests" v={`${s.repeat_rate_pct}%`} d="Members with 2+ paid visits" />
        <Kpi l="Points outstanding" v={s.points_outstanding.toLocaleString("en-IN")} d={`Liability ≈ ${tk0(s.liability_paisa)}`} />
        <Kpi l="Can receive offers" v={`${s.opted_in_pct}%`} d={`${s.opted_in} opted in to email/WhatsApp`} />
      </div>}
      <div className="row w" style={{ marginBottom: 12 }}>
        <input className="inp search" style={{ width: 300 }} placeholder="Search name, phone, email or card" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="seg">{[["", "All"], ["vip", "Gold & above"], ["inactive", "Inactive 30+ days"], ["opted_in", "Opted in"]].map(([k, l]) => <button key={k} className={seg === k ? "on" : ""} onClick={() => setSeg(k)}>{l}</button>)}</div>
      </div>
      {list.loading && !list.data ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : (
        <div className="card"><table className="t">
          <thead><tr><th>Member</th><th>Contact</th><th>Card</th><th className="r">Points</th><th className="r">Visits</th><th className="r">Spent</th><th>Last visit</th><th>Offers</th></tr></thead>
          <tbody>
            {list.data.map((c) => (
              <tr key={c.id} className="click" onClick={() => setOpen(c.id)}>
                <td><div style={{ fontWeight: 500 }}>{c.name || "—"}</div><div className="small muted">{c.public_code}</div></td>
                <td className="small">{c.contacts.map((x) => <div key={x.value}><span className="muted">{x.kind === "EMAIL" ? "Email" : "WhatsApp"}</span> {x.value}</div>)}</td>
                <td className="small num">{c.card_number}<div>{c.tier && <span className="badge" style={{ background: c.tier_color + "22", color: c.tier_color }}>{c.tier}</span>}</div></td>
                <td className="r num strong">{c.points}</td><td className="r num">{c.visits}</td><td className="r num">{tk0(c.spent_paisa)}</td>
                <td className="small">{c.last_visit_at ? dateShort(c.last_visit_at) : "—"}</td>
                <td>{c.marketing_opt_in ? <Badge kind="ok">Yes</Badge> : <Badge kind="n">No</Badge>}</td>
              </tr>))}
            {!list.data.length && <tr><td colSpan={8}><Empty title="No members found">Guests join from the table QR or at the POS.</Empty></td></tr>}
          </tbody></table></div>
      )}
      {open && <MemberDrawer id={open} onClose={() => { setOpen(null); list.reload(); stats.reload(); }} />}
    </>
  );
}

function MemberDrawer({ id, onClose }) {
  const { can } = useAuth();
  const toast = useToast();
  const { data: c, reload } = useData(() => get(`/customers/${id}`), [id]);
  const [adj, setAdj] = useState({ points: "", note: "" });
  const adjust = async () => {
    try { await post(`/customers/${id}/adjust`, { points: parseInt(adj.points, 10), note: adj.note }); toast("Points adjusted"); setAdj({ points: "", note: "" }); reload(); } catch (e) { toast(e.message, "err"); }
  };
  return (
    <>
      <div className="drawer-bg" onClick={onClose} />
      <div className="drawer">
        <div className="dh"><h2>{c?.name || "Member"}</h2><div className="sp" style={{ flex: 1 }} /><button className="btn ghost sm" onClick={onClose}>✕</button></div>
        <div className="db">
          {!c ? <Loading /> : <>
            <MemberCard c={c} />
            {c.next_tier && <div style={{ margin: "10px 0" }}><div className="small muted">{c.next_tier.needs} more points to {c.next_tier.name}</div><div className="bar"><i style={{ width: `${c.next_tier.progress_pct}%` }} /></div></div>}
            <div className="grid g2" style={{ margin: "12px 0" }}>
              <div className="small"><div className="muted">Joined</div>{dateShort(c.joined_at)}</div>
              <div className="small"><div className="muted">Contact</div>{c.contacts.map((x) => <div key={x.value}>{x.value} {x.verified && "✓"}</div>)}</div>
            </div>
            {can("customers.manage") && <label className="row small" style={{ marginBottom: 12 }}><Switch on={c.marketing_opt_in} onChange={async (v) => { await patch(`/customers/${id}`, { marketing_opt_in: v }); reload(); }} /> Receives offers & new-dish messages</label>}
            {can("customers.manage") && (
              <div className="card" style={{ padding: 12, marginBottom: 14 }}>
                <b className="small">Adjust points (audited)</b>
                <div className="row" style={{ marginTop: 8 }}>
                  <input className="inp" style={{ width: 90 }} placeholder="+50 / -20" value={adj.points} onChange={(e) => setAdj({ ...adj, points: e.target.value })} />
                  <input className="inp" style={{ flex: 1 }} placeholder="Reason (e.g. complaint goodwill)" value={adj.note} onChange={(e) => setAdj({ ...adj, note: e.target.value })} />
                  <button className="btn sm pri" disabled={!adj.points || adj.note.length < 3} onClick={adjust}>Save</button>
                </div>
              </div>
            )}
            <h3 style={{ marginBottom: 6 }}>Points history</h3>
            {c.ledger.map((e, i) => <div key={i} className="list-row small"><span className="muted" style={{ width: 110 }}>{dateTime(e.at)}</span><Badge kind={e.points > 0 ? "ok" : "da"}>{e.kind}</Badge><span className="sp">{e.note}</span><b className={`num ${e.points > 0 ? "up" : "down"}`}>{e.points > 0 ? "+" : ""}{e.points}</b></div>)}
            <h3 style={{ margin: "14px 0 6px" }}>Visits</h3>
            {c.invoices.map((v) => <div key={v.id} className="list-row small"><span className="muted">{dateTime(v.at)}</span><span className="sp num">{v.serial}</span><b className="num">{tk(v.total_paisa)}</b></div>)}
            {!c.invoices.length && <div className="small muted">No paid visits yet.</div>}
          </>}
        </div>
      </div>
    </>
  );
}

const blankOffer = { title: "", description: "", kind: "POINTS_REWARD", percent_off: 0, flat_off_paisa: 10000, max_discount_paisa: 0, points_cost: 100, min_order_paisa: 0, min_tier_id: "", max_uses_per_customer: 0, is_active: true, announce: true, ends_at: "" };

function Offers() {
  const { can } = useAuth();
  const toast = useToast();
  const { data, reload, loading } = useData(() => get("/loyalty/config"), []);
  const [ed, setEd] = useState(null);
  if (loading) return <Loading />;
  const save = async () => {
    const body = { ...ed, min_tier_id: ed.min_tier_id || null, ends_at: ed.ends_at ? new Date(ed.ends_at + "T23:59:00+06:00").toISOString() : null };
    try {
      if (ed.id) await put(`/loyalty/offers/${ed.id}`, body);
      else { const r = await post("/loyalty/offers", body); if (r.announced_to) toast(`Announced to ${r.announced_to} members`); }
      toast("Offer saved"); setEd(null); reload();
    } catch (e) { toast(e.message, "err"); }
  };
  const kindText = (o) => o.kind === "POINTS_REWARD" ? `Spend ${o.points_cost} pts → ${o.percent_off ? o.percent_off + "% off" : tk(o.flat_off_paisa) + " off"}` : o.kind === "PERCENT_OFF" ? `${o.percent_off}% off${o.max_discount_paisa ? ` (max ${tk(o.max_discount_paisa)})` : ""}` : `${tk(o.flat_off_paisa)} off`;
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}><div className="note" style={{ flex: 1 }}>Offers show on the guest's card in the QR menu and at the POS. The server checks eligibility again at payment, so an offer can never make a bill negative.</div>
        {can("loyalty.manage") && <button className="btn pri" onClick={() => setEd({ ...blankOffer })}>+ New offer</button>}</div>
      <div className="grid g3">
        {data.offers.map((o) => (
          <div key={o.id} className="card" style={{ padding: 16, opacity: o.is_active ? 1 : 0.6 }}>
            <div className="row"><b style={{ flex: 1, fontWeight: 600 }}>{o.title}</b>{o.is_active ? <Badge kind="ok">Active</Badge> : <Badge kind="n">Paused</Badge>}</div>
            <div className="small muted" style={{ margin: "6px 0" }}>{o.description}</div>
            <div className="small"><b>{kindText(o)}</b></div>
            <div className="small muted">{o.min_order_paisa ? `Min bill ${tk(o.min_order_paisa)} · ` : ""}{o.min_tier_id ? `${data.tiers.find((t) => t.id === o.min_tier_id)?.name}+ only · ` : ""}{o.redemptions} used{o.ends_at ? ` · ends ${dateShort(o.ends_at)}` : ""}</div>
            {can("loyalty.manage") && <button className="btn sm" style={{ marginTop: 10 }} onClick={() => setEd({ ...o, min_tier_id: o.min_tier_id || "", ends_at: o.ends_at ? o.ends_at.slice(0, 10) : "", announce: false })}>Edit</button>}
          </div>))}
        {!data.offers.length && <Empty title="No offers yet">Create one to reward repeat guests.</Empty>}
      </div>
      {ed && (
        <Modal title={ed.id ? "Edit offer" : "New offer"} onClose={() => setEd(null)} footer={<><button className="btn ghost" onClick={() => setEd(null)}>Cancel</button><button className="btn pri" onClick={save}>Save offer</button></>}>
          <label className="field">Title<input value={ed.title} onChange={(e) => setEd({ ...ed, title: e.target.value })} placeholder="e.g. ৳100 off for 100 points" /></label>
          <label className="field">Description<input value={ed.description || ""} onChange={(e) => setEd({ ...ed, description: e.target.value })} /></label>
          <label className="field">Type<select value={ed.kind} onChange={(e) => setEd({ ...ed, kind: e.target.value })}>
            <option value="POINTS_REWARD">Points reward — guest spends points</option><option value="PERCENT_OFF">Member % off</option><option value="FLAT_OFF">Member flat ৳ off</option></select></label>
          <div className="grid g2" style={{ gap: 12 }}>
            {ed.kind === "POINTS_REWARD" && <label className="field">Points needed<input type="number" min={0} value={ed.points_cost} onChange={(e) => setEd({ ...ed, points_cost: +e.target.value })} /></label>}
            {ed.kind !== "FLAT_OFF" && <label className="field">Percent off<input type="number" min={0} max={100} value={ed.percent_off} onChange={(e) => setEd({ ...ed, percent_off: +e.target.value })} /></label>}
            {ed.kind !== "PERCENT_OFF" && <label className="field">Taka off (৳)<TakaInput value={ed.flat_off_paisa} onChange={(v) => setEd({ ...ed, flat_off_paisa: v })} /></label>}
            <label className="field">Max discount (৳, 0 = none)<TakaInput value={ed.max_discount_paisa} onChange={(v) => setEd({ ...ed, max_discount_paisa: v })} /></label>
            <label className="field">Minimum bill (৳)<TakaInput value={ed.min_order_paisa} onChange={(v) => setEd({ ...ed, min_order_paisa: v })} /></label>
            <label className="field">Card tier<select value={ed.min_tier_id} onChange={(e) => setEd({ ...ed, min_tier_id: e.target.value })}><option value="">All members</option>{data.tiers.map((t) => <option key={t.id} value={t.id}>{t.name} and above</option>)}</select></label>
            <label className="field">Uses per guest (0 = unlimited)<input type="number" min={0} value={ed.max_uses_per_customer} onChange={(e) => setEd({ ...ed, max_uses_per_customer: +e.target.value })} /></label>
            <label className="field">Ends on (optional)<input type="date" value={ed.ends_at} onChange={(e) => setEd({ ...ed, ends_at: e.target.value })} /></label>
          </div>
          <label className="row small" style={{ marginBottom: 8 }}><Switch on={ed.is_active} onChange={(v) => setEd({ ...ed, is_active: v })} /> Active</label>
          {!ed.id && <label className="row small"><input type="checkbox" checked={ed.announce} onChange={(e) => setEd({ ...ed, announce: e.target.checked })} /> Announce to opted-in members by email/WhatsApp now</label>}
        </Modal>
      )}
    </>
  );
}

function Rules() {
  const { can } = useAuth();
  const toast = useToast();
  const { data, reload, loading } = useData(() => get("/loyalty/config"), []);
  const [rule, setRule] = useState(null);
  const [tiers, setTiers] = useState(null);
  if (loading) return <Loading />;
  const r = rule || data.rule;
  const ts = tiers || data.tiers;
  const edit = can("loyalty.manage");
  return (
    <div className="grid g2">
      <div className="card"><div className="hd"><h3>How guests earn & spend</h3></div><div className="bd">
        <div className="grid g2" style={{ gap: 12 }}>
          <label className="field">Spend per 1 point (৳)<TakaInput disabled={!edit} value={r.earn_spend_paisa} onChange={(v) => setRule({ ...r, earn_spend_paisa: v })} /></label>
          <label className="field">Value of 1 point (৳)<TakaInput disabled={!edit} value={r.point_value_paisa} onChange={(v) => setRule({ ...r, point_value_paisa: v })} /></label>
          <label className="field">Minimum points to redeem<input disabled={!edit} type="number" value={r.min_redeem_points} onChange={(e) => setRule({ ...r, min_redeem_points: +e.target.value })} /></label>
          <label className="field">Max % of a bill paid by points<input disabled={!edit} type="number" value={r.max_redeem_pct} onChange={(e) => setRule({ ...r, max_redeem_pct: +e.target.value })} /></label>
          <label className="field">Welcome bonus points<input disabled={!edit} type="number" value={r.welcome_bonus_points} onChange={(e) => setRule({ ...r, welcome_bonus_points: +e.target.value })} /></label>
          <label className="field">Points expire after (days)<input disabled={!edit} type="number" value={r.points_expiry_days} onChange={(e) => setRule({ ...r, points_expiry_days: +e.target.value })} /></label>
        </div>
        <div className="note small">Example: a {tk(100000)} bill earns <b>{Math.floor(100000 / r.earn_spend_paisa)}</b> points worth <b>{tk(Math.floor(100000 / r.earn_spend_paisa) * r.point_value_paisa)}</b>. Points are added only after the bill is paid. Rule changes create a new version from now on.</div>
        {edit && rule && <button className="btn pri" style={{ marginTop: 12 }} onClick={async () => { try { await put("/loyalty/rule", rule); toast("New points rule is active"); setRule(null); reload(); } catch (e) { toast(e.message, "err"); } }}>Save rule</button>}
      </div></div>
      <div className="card"><div className="hd"><h3>Card tiers</h3></div><div className="bd">
        {ts.map((t, i) => (
          <div key={t.id || i} className="ed-grp">
            <div className="ed-row">
              <input type="color" value={t.color} disabled={!edit} onChange={(e) => setTiers(ts.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))} style={{ width: 40, padding: 2 }} />
              <input style={{ flex: 1 }} value={t.name} disabled={!edit} onChange={(e) => setTiers(ts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <span className="small muted">from</span><input type="number" style={{ width: 80 }} disabled={!edit || i === 0} value={t.min_lifetime_points} onChange={(e) => setTiers(ts.map((x, j) => (j === i ? { ...x, min_lifetime_points: +e.target.value } : x)))} /><span className="small muted">pts</span>
            </div>
            <div className="ed-row"><span className="small muted">Earn rate</span><input type="number" style={{ width: 70 }} disabled={!edit} value={t.earn_multiplier_pct} onChange={(e) => setTiers(ts.map((x, j) => (j === i ? { ...x, earn_multiplier_pct: +e.target.value } : x)))} /><span className="small muted">%</span>
              <input style={{ flex: 1 }} placeholder="Perks" disabled={!edit} value={t.perks || ""} onChange={(e) => setTiers(ts.map((x, j) => (j === i ? { ...x, perks: e.target.value } : x)))} />
              {edit && i > 0 && <button className="ib" onClick={() => setTiers(ts.filter((_, j) => j !== i))}>×</button>}</div>
          </div>))}
        {edit && <div className="row"><button className="btn sm" onClick={() => setTiers([...ts, { name: "New tier", min_lifetime_points: (ts[ts.length - 1]?.min_lifetime_points || 0) + 1000, earn_multiplier_pct: 150, color: "#0F766E", perks: "" }])}>+ Tier</button>
          {tiers && <button className="btn pri sm" onClick={async () => { try { await put("/loyalty/tiers", tiers); toast("Tiers saved — members re-ranked"); setTiers(null); reload(); } catch (e) { toast(e.message, "err"); } }}>Save tiers</button>}</div>}
        <div className="small muted" style={{ marginTop: 8 }}>Tier is based on lifetime points earned, so spending points never drops a guest's tier.</div>
      </div></div>
    </div>
  );
}
