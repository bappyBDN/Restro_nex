import { useState } from "react";
import { get, patch, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { mmss } from "../lib/format";
import { Badge, ErrorBox, Loading, Modal, PageHead, Switch, Thumb, useData, useNow, useToast } from "../components/ui";

const LANES = [["new", "New", "var(--info)"], ["preparing", "Preparing", "#d39a3a"], ["ready", "Ready to serve", "var(--ok)"]];
const TYPE = { POS: "Dine-in", QR: "QR", TAKEAWAY: "Takeaway", DELIVERY: "Delivery" };

export default function Kitchen() {
  const { can } = useAuth();
  const toast = useToast();
  const now = useNow(1000);
  const [station, setStation] = useState("");
  const [avail, setAvail] = useState(false);
  const [busy, setBusy] = useState(null);
  const { data, error, loading, reload } = useData(() => get(`/kitchen${station ? `?station_id=${station}` : ""}`), [station], { poll: 4000 });

  const move = async (t, items, to) => {
    setBusy(t.order_id);
    try {
      for (const i of items) await post(`/orders/${t.order_id}/items/${i.id}/transition`, { to });
      await reload();
    } catch (e) { toast(e.message, "err"); } finally { setBusy(null); }
  };
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const tickets = data.tickets || [];

  const ticket = (t) => {
    const age = now - new Date(t.placed_at).getTime();
    const due = t.due_at ? new Date(t.due_at).getTime() - now : null;
    const late = due !== null && due < 0 && t.lane !== "ready";
    const warn = due !== null && due >= 0 && due < 120000 && t.lane !== "ready";
    const placed = t.items.filter((i) => i.status === "PLACED");
    const cooking = t.items.filter((i) => i.status === "PREPARING");
    const isPickup = !t.table;
    return (
      <div key={t.order_id} className={`ticket ${t.lane} ${late ? "late" : ""}`}>
        <div className="ticket-hd">
          <span className="where">{t.table ? `Table ${t.table}` : t.guest_label || TYPE[t.channel]}</span>
          <span className="no num">#{t.public_no.slice(-4)}</span>
          <span className={`age ${late ? "late" : warn ? "warn" : ""}`}>{mmss(age)}</span>
        </div>
        <div className="ticket-meta">
          <Badge kind="n">{TYPE[t.channel]}</Badge>
          {late && <Badge kind="da">Late {mmss(-due)}</Badge>}
          {warn && <Badge kind="wa">Due in {mmss(due)}</Badge>}
        </div>
        {t.note && <div className="ticket-item" style={{ borderTop: "1px solid var(--line-soft)" }}><div className="note">Order note: {t.note}</div></div>}
        <div className="ticket-items">
          {t.items.map((i) => (
            <div key={i.id} className={`ticket-item ${t.lane === "preparing" && i.status === "READY" ? "done" : ""}`}>
              <span className="q num">{i.qty}×</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="nm">{i.name}</div>
                {i.detail && <div className="mods">{i.detail}</div>}
                {i.note && <div className="note">Note: {i.note}</div>}
              </div>
              {t.lane === "preparing" && i.status === "PREPARING" && (
                <button className="btn sm" disabled={busy === t.order_id} onClick={() => move(t, [i], "READY")}>Ready</button>
              )}
              {t.lane === "preparing" && i.status === "READY" && <Badge kind="ok">Ready</Badge>}
              {t.lane === "ready" && i.runner && <span className="small muted">{i.runner}</span>}
            </div>
          ))}
        </div>
        <div className="ticket-ft">
          {t.lane === "new" && <button className="btn pri" disabled={busy === t.order_id} onClick={() => move(t, placed, "PREPARING")}>Start cooking</button>}
          {t.lane === "preparing" && <>
            {placed.length > 0 && <button className="btn" disabled={busy === t.order_id} onClick={() => move(t, placed, "PREPARING")}>Start {placed.length} more</button>}
            <button className="btn pri" disabled={busy === t.order_id || !cooking.length} onClick={() => move(t, cooking, "READY")}>All ready</button>
          </>}
          {t.lane === "ready" && (isPickup
            ? <button className="btn pri" disabled={busy === t.order_id} onClick={() => move(t, t.items, "COLLECTED")}>Handed to customer</button>
            : <div className="small muted" style={{ flex: 1, padding: "10px 0" }}>Waiter notified{t.items[0]?.runner ? ` · ${t.items[0].runner}` : ""} — clears when served</div>)}
        </div>
      </div>
    );
  };

  return (
    <>
      <PageHead title="Kitchen display" sub="Oldest orders first. Refreshes every 4 seconds.">
        <div className="chips">
          <button className={`chip ${!station ? "on" : ""}`} onClick={() => setStation("")}>All stations</button>
          {data.all_stations.map((s) => <button key={s.id} className={`chip ${station === s.id ? "on" : ""}`} onClick={() => setStation(s.id)}>{s.name}</button>)}
        </div>
        {can("kitchen.86") && <button className="btn" onClick={() => setAvail(true)}>Sold out items</button>}
      </PageHead>
      <div className="kds-board">
        {LANES.map(([key, l, c]) => {
          const list = tickets.filter((t) => t.lane === key);
          return (
            <div key={key} className="lane">
              <div className="lane-hd"><i className="marker" style={{ background: c }} /><h3>{l}</h3><span className="count num">{list.length}</span></div>
              <div className="lane-body">
                {list.map(ticket)}
                {!list.length && <div className="empty">{key === "new" ? "No new orders" : key === "preparing" ? "Nothing cooking" : "Nothing waiting at the pass"}</div>}
              </div>
            </div>
          );
        })}
      </div>
      {avail && <AvailabilityModal onClose={() => setAvail(false)} />}
    </>
  );
}

export function AvailabilityModal({ onClose }) {
  const toast = useToast();
  const { data, reload } = useData(() => get("/menu"), []);
  const toggle = async (m, v) => {
    try {
      const r = await patch(`/menu/items/${m.id}/availability`, { is_available: v });
      toast(v ? `${m.name_en} is available again` : `${m.name_en} marked sold out${r.resolve_tasks ? ` · ${r.resolve_tasks} table(s) to inform` : ""}`, v ? "ok" : "warn");
      reload();
    } catch (e) { toast(e.message, "err"); }
  };
  return (
    <Modal title="Sold out items" onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>Switch a dish off and it disappears from the QR menu and POS within seconds. Waiters are asked to tell guests whose orders included it.</p>
      {!data ? <Loading /> : data.items.map((m) => (
        <div key={m.id} className="list-row">
          <Thumb src={m.image_url} w={160} className="r" style={{ width: 36, height: 36 }} />
          <span className="sp">{m.name_en}</span>
          <span className="small muted" style={{ width: 70 }}>{m.is_available ? "Available" : "Sold out"}</span>
          <Switch on={m.is_available} onChange={(v) => toggle(m, v)} />
        </div>))}
    </Modal>
  );
}
