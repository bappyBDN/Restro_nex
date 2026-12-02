import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { get, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { since, tk, tk0 } from "../lib/format";
import { Badge, ErrorBox, Loading, Modal, PageHead, Status, useApproval, useData, useNow, useToast } from "../components/ui";
import PayModal from "../components/PayModal";

const LBL = { free: "Free", seated: "Seated", dining: "Dining", billing: "Bill requested", cleaning: "Paid · cleaning" };
const KIND = { free: "n", seated: "in", dining: "p", billing: "wa", cleaning: "ok" };

export default function Floor() {
  const { data, error, loading, reload } = useData(() => get("/floor"), [], { poll: 10000 });
  const [open, setOpen] = useState(null);
  const [qr, setQr] = useState(null);
  const now = useNow(30000);
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const counts = {};
  data.tables.forEach((t) => (counts[t.status] = (counts[t.status] || 0) + 1));
  const areas = [...data.areas, { id: null, name: "Other" }];

  return (
    <>
      <PageHead title="Tables" sub="Select a table to seat guests, add an order, take payment or free it.">
        <div className="chips">{Object.entries(LBL).map(([k, l]) => <Badge key={k} kind={KIND[k]}>{l} {counts[k] || 0}</Badge>)}</div>
        <button className="btn" onClick={() => setQr("all")}>Print QR codes</button>
      </PageHead>
      {areas.map((a) => {
        const ts = data.tables.filter((t) => (t.area_id || null) === a.id);
        if (!ts.length) return null;
        return (
          <div key={a.name}>
            <h3 style={{ margin: "8px 0 12px" }}>{a.name}</h3>
            <div className="floor" style={{ marginBottom: 20 }}>
              {ts.map((t) => (
                <div key={t.id} className={`tbl s-${t.status}`} role="button" tabIndex={0} onClick={() => setOpen(t)}>
                  <div className="row"><span className="tn">{t.code}</span><span style={{ flex: 1 }} /><span className="small muted">{t.capacity} seats</span></div>
                  <div><Badge kind={KIND[t.status]}>{LBL[t.status]}</Badge>{t.session?.opened_via === "QR" && <span className="tag" style={{ marginLeft: 6 }}>QR</span>}</div>
                  {t.session ? <>
                    <div className="small muted">Open {since(t.session.opened_at, now)} · {t.session.guests} guests</div>
                    <div className="small"><b className="num">{tk0(t.session.bill_total_paisa)}</b>{t.session.pending_items ? ` · ${t.session.pending_items} cooking` : ""}{t.session.open_tasks ? ` · ${t.session.open_tasks} request${t.session.open_tasks > 1 ? "s" : ""}` : ""}</div>
                  </> : <div className="small muted">Ready for guests</div>}
                </div>))}
            </div>
          </div>
        );
      })}
      {open && <TableModal t={open} tables={data.tables} onClose={() => setOpen(null)} reload={reload} showQr={() => setQr(open)} />}
      {qr && <QrModal tables={qr === "all" ? data.tables : [qr]} onClose={() => setQr(null)} />}
    </>
  );
}

function TableModal({ t, tables, onClose, reload, showQr }) {
  const { can } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const approve = useApproval();
  const [guests, setGuests] = useState(2);
  const [pay, setPay] = useState(false);
  const [move, setMove] = useState(false);
  const detail = useData(() => (t.session ? get(`/floor/sessions/${t.session.id}`) : Promise.resolve(null)), [t.id]);
  const act = async (fn, msg) => {
    try { await fn(); toast(msg); reload(); onClose(); } catch (e) { if (e.code !== "CANCELLED") toast(e.message, "err"); }
  };

  if (pay) return <PayModal target={{ table_session_id: t.session.id }} title={`Bill · ${t.code}`} onClose={() => { setPay(false); onClose(); }} onDone={reload} />;
  if (!t.session) {
    return (
      <Modal title={`Table ${t.code}`} onClose={onClose} footer={<>
        <button className="btn ghost" onClick={showQr}>Show QR</button><span style={{ flex: 1 }} />
        {can("pos.use") && <button className="btn" onClick={() => nav(`/app/pos?table=${t.id}`)}>Take order</button>}
        {can("floor.manage") && <button className="btn pri" onClick={() => act(() => post(`/floor/tables/${t.id}/open`, { guests }), `${t.code} seated`)}>Seat guests</button>}
      </>}>
        <p>Seats {t.capacity}. Opening the table lets guests at it order from the QR code.</p>
        <label className="field">Guests<input type="number" min={1} max={50} value={guests} onChange={(e) => setGuests(+e.target.value)} /></label>
      </Modal>
    );
  }
  const d = detail.data;
  const s = t.session;
  const unpaid = s.bill_total_paisa > 0 && !s.all_paid;
  const closeTable = () => act(async () => {
    let reason = null;
    if (unpaid) {
      reason = window.prompt(`${t.code} has an unpaid bill of ${tk(s.bill_total_paisa)}. Reason for closing without payment?`);
      if (!reason) throw Object.assign(new Error("cancelled"), { code: "CANCELLED" });
    }
    await approve((pin) => post(`/floor/sessions/${s.id}/close`, { reason, approver_pin: pin }), `Closing ${t.code} unpaid needs manager approval.`);
  }, unpaid ? `${t.code} closed (unpaid, recorded in audit)` : `${t.code} is free`);

  return (
    <Modal wide title={`Table ${t.code} · ${LBL[t.status]}`} onClose={onClose} footer={t.status === "cleaning" ? (
      <button className="btn pri" onClick={closeTable}>Mark clean & free</button>
    ) : <>
      {can("floor.manage") && <button className="btn dan" onClick={closeTable}>Close table</button>}
      {can("floor.manage") && <button className="btn" onClick={() => setMove(true)}>Move</button>}
      <span style={{ flex: 1 }} />
      {can("pos.use") && <button className="btn" onClick={() => nav(`/app/pos?table=${t.id}`)}>Add order</button>}
      {can("billing.collect") && <button className="btn pri" disabled={!unpaid} onClick={() => setPay(true)}>Bill & pay · {tk(s.bill_total_paisa)}</button>}
    </>}>
      <div className="row w" style={{ marginBottom: 12 }}>
        <Badge kind="p">Open {since(s.opened_at)}</Badge><Badge kind="n">{s.guests} guests</Badge>
        {d && <Badge kind="n">{d.qr_devices} phone(s) on QR</Badge>}
      </div>
      {!d ? <Loading /> : d.orders.length ? d.orders.map((o) => (
        <div key={o.id} className="card" style={{ padding: "10px 12px", marginBottom: 8 }}>
          <div className="row"><b className="num">{o.public_no}</b><Badge kind="n">{o.channel}</Badge><span style={{ flex: 1 }} />{o.is_paid && <Badge kind="ok">Paid</Badge>}<Status s={o.status} /></div>
          {o.items.map((i) => <div key={i.id} className="row small" style={{ marginTop: 6 }}><span style={{ flex: 1 }}>{i.qty}× {i.name}{i.detail && <span className="muted"> · {i.detail}</span>}</span><span className="num muted" style={{ marginRight: 8 }}>{tk(i.line_total_paisa)}</span><Status s={i.status} /></div>)}
        </div>)) : <div className="empty small">No orders yet.</div>}
      {move && (
        <Modal title={`Move ${t.code}`} onClose={() => setMove(false)}>
          <p className="small muted">Orders, the bill and guest phones move together.</p>
          <div className="chips">{tables.filter((x) => x.status === "free").map((x) => (
            <button key={x.id} className="chip" onClick={() => act(() => post(`/floor/sessions/${s.id}/move`, { to_table_id: x.id }), `Moved to ${x.code}`)}>{x.code}</button>))}</div>
        </Modal>
      )}
    </Modal>
  );
}

export function QrModal({ tables, onClose }) {
  const { me } = useAuth();
  return (
    <Modal wide title="Table QR codes" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Close</button><button className="btn pri" onClick={() => window.print()}>Print</button></>}>
      <p className="small muted no-print">Stick one on each table. Guests scan to see the menu, order, call a waiter and join your rewards card. If a code is photographed and misused, replace it in Settings → Tables.</p>
      <div className="grid g3">
        {tables.map((t) => (
          <div key={t.id} className="qr-card">
            <div style={{ fontWeight: 700, fontSize: 18 }}>{me.tenant.name}</div>
            <div className="small muted" style={{ marginBottom: 8 }}>Scan to order · স্ক্যান করে অর্ডার দিন</div>
            <QRCodeSVG value={t.qr_url} size={150} level="M" fgColor="#163d32" marginSize={4} />
            <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>Table {t.code}</div>
            <div className="small muted" style={{ wordBreak: "break-all" }}>{t.qr_url}</div>
          </div>))}
      </div>
    </Modal>
  );
}
