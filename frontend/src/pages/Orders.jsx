import { useState } from "react";
import { get, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { dateTime, hhmm, since, tk } from "../lib/format";
import { Badge, Empty, ErrorBox, Loading, Modal, PageHead, Status, useApproval, useData, useToast } from "../components/ui";

const FILTERS = [["", "All"], ["new", "New"], ["preparing", "Preparing"], ["ready", "Ready"], ["completed", "Completed"], ["cancelled", "Cancelled"]];
const TYPE = { POS: "Dine-in", QR: "QR · dine-in", TAKEAWAY: "Takeaway", DELIVERY: "Delivery" };

export default function Orders() {
  const [status, setStatus] = useState("");
  const [scope, setScope] = useState("today");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(null);
  const { data, error, loading, reload } = useData(
    () => get(`/orders?scope=${scope}${status ? `&status=${status}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`), [scope, status, q], { poll: 10000 });

  return (
    <>
      <PageHead title="Orders" sub="Every order from the POS, table QR codes, takeaway and delivery apps.">
        <input className="inp search" placeholder="Search order no. or name" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />
        <div className="seg">{[["today", "Today"], ["active", "Open"], ["all", "Recent"]].map(([k, l]) => <button key={k} className={scope === k ? "on" : ""} onClick={() => setScope(k)}>{l}</button>)}</div>
      </PageHead>
      <div className="tabs">{FILTERS.map(([k, l]) => <a key={k} className={status === k ? "on" : ""} onClick={() => setStatus(k)}>{l}</a>)}</div>
      {loading && !data ? <Loading /> : error ? <ErrorBox error={error} /> : (
        <div className="card"><div className="table-wrap"><table className="t">
          <thead><tr><th>Order</th><th>Customer</th><th>Items</th><th className="r">Qty</th><th>Type</th><th>Payment</th><th>Status</th><th>Time</th><th className="r">Total</th><th /></tr></thead>
          <tbody>
            {data.map((o) => {
              const live = o.items.filter((i) => i.status !== "CANCELLED");
              return (
                <tr key={o.id} className="click" onClick={() => setOpen(o.id)}>
                  <td className="num strong">{o.public_no}</td>
                  <td>{o.customer || (o.table ? `Table ${o.table}` : o.external_ref || "Walk-in")}{o.customer && o.table && <div className="small muted">Table {o.table}</div>}</td>
                  <td style={{ maxWidth: 280 }}><div style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{live.map((i) => `${i.qty}× ${i.name}`).join(", ") || "—"}</div></td>
                  <td className="r num">{live.reduce((a, i) => a + i.qty, 0)}</td>
                  <td className="muted">{TYPE[o.channel]}</td>
                  <td>{o.is_paid ? <Badge kind="ok">Paid</Badge> : o.status === "CANCELLED" ? <Badge kind="n">—</Badge> : <Badge kind="wa">Unpaid</Badge>}</td>
                  <td><Status s={o.status} /></td>
                  <td className="num"><div>{hhmm(o.created_at)}</div><div className="small muted">{since(o.created_at)} ago</div></td>
                  <td className="r num strong">{tk(o.total_paisa)}</td>
                  <td className="r"><button className="btn sm ghost" onClick={(e) => { e.stopPropagation(); setOpen(o.id); }}>Details</button></td>
                </tr>
              );
            })}
            {!data.length && <tr><td colSpan={10}><Empty title="No orders match this filter">Try another status or period.</Empty></td></tr>}
          </tbody>
        </table></div></div>
      )}
      {open && <OrderDetail id={open} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}

function OrderDetail({ id, onClose }) {
  const { can } = useAuth();
  const toast = useToast();
  const approve = useApproval();
  const { data: o, reload } = useData(() => get(`/orders/${id}`), [id]);
  const voidItem = async (i) => {
    const reason = window.prompt(`Reason for voiding ${i.qty}× ${i.name}?`);
    if (!reason) return;
    try {
      const r = await approve((pin) => post(`/orders/${id}/items/${i.id}/cancel`, { reason, approver_pin: pin }),
        `${i.name} is already ${i.status.toLowerCase()}. Voiding it records waste and needs a manager.`);
      toast(r.waste_paisa ? `Item voided · waste of ${tk(r.waste_paisa)} recorded` : "Item voided");
      reload();
    } catch (e) { if (e.code !== "CANCELLED") toast(e.message, "err"); }
  };
  return (
    <Modal wide title={o ? `Order ${o.public_no}` : "Order"} onClose={onClose}>
      {!o ? <Loading /> : <>
        <dl className="dl" style={{ gridTemplateColumns: "repeat(4, auto 1fr)", marginBottom: 20 }}>
          <dt>Type</dt><dd style={{ textAlign: "left" }}>{TYPE[o.channel]}</dd>
          <dt>Table</dt><dd style={{ textAlign: "left" }}>{o.table || "—"}</dd>
          <dt>Status</dt><dd style={{ textAlign: "left" }}><Status s={o.status} /></dd>
          <dt>Payment</dt><dd style={{ textAlign: "left" }}>{o.is_paid ? <Badge kind="ok">Paid</Badge> : <Badge kind="wa">Unpaid</Badge>}</dd>
        </dl>
        {o.note && <div className="note" style={{ marginBottom: 16 }}>Order note: {o.note}</div>}
        <div className="card"><table className="t"><thead><tr><th>Item</th><th>Status</th><th className="r">Amount</th><th /></tr></thead><tbody>
          {o.items.map((i) => (
            <tr key={i.id}>
              <td><div style={{ fontWeight: 500 }}>{i.qty}× {i.name}</div>
                {i.detail && <div className="small muted">{i.detail}</div>}
                {i.note && <div className="small" style={{ color: "var(--err)" }}>Note: {i.note}</div>}
                {i.cancel_reason && <div className="small muted">Voided: {i.cancel_reason}</div>}</td>
              <td><Status s={i.status} /></td>
              <td className="r num">{tk(i.unit_price_paisa * i.qty)}</td>
              <td className="r">{can("orders.cancel") && !o.is_paid && !["SERVED", "COLLECTED", "CANCELLED"].includes(i.status) && <button className="btn sm dan" onClick={() => voidItem(i)}>Void</button>}</td>
            </tr>))}
        </tbody></table></div>
        <h3 style={{ margin: "20px 0 8px" }}>Timeline</h3>
        {o.events.map((e, k) => <div key={k} className="list-row small" style={{ minHeight: 32, padding: "6px 0" }}><span className="num muted" style={{ width: 110 }}>{dateTime(e.at)}</span><span className="sp">{e.type.replace(".", " · ")}{e.actor ? ` — ${e.actor}` : ""}{e.data?.reason ? ` (${e.data.reason})` : ""}</span></div>)}
      </>}
    </Modal>
  );
}
