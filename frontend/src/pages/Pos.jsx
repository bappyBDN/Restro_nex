import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { get, newKey, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { hhmm, tk, tk0 } from "../lib/format";
import { Empty, ErrorBox, Kpi, Loading, Modal, PageHead, TakaInput, Thumb, useApproval, useData, useToast } from "../components/ui";
import { hasOptions, initialSel, OptionsBody, QtyAdd, toLine, unitPrice } from "../components/ItemOptions";
import PayModal from "../components/PayModal";

const TYPES = [["POS", "Dine-in"], ["TAKEAWAY", "Takeaway"], ["DELIVERY", "Delivery app"]];

export default function Pos() {
  const { me, can } = useAuth();
  const toast = useToast();
  const [params] = useSearchParams();
  const menu = useData(() => get("/menu"), []);
  const floor = useData(() => get("/floor"), [], { poll: 15000 });
  const [cat, setCat] = useState(null);
  const [q, setQ] = useState("");
  const [type, setType] = useState("POS");
  const [tableId, setTableId] = useState(params.get("table") || "");
  const [ref, setRef] = useState("");
  const [label, setLabel] = useState("");
  const [lines, setLines] = useState([]);
  const [opt, setOpt] = useState(null);
  const [sending, setSending] = useState(false);
  const [key, setKey] = useState(newKey());
  const [pay, setPay] = useState(null);
  const [shift, setShift] = useState(false);

  const cats = menu.data?.categories || [];
  useEffect(() => { if (!cat && cats.length) setCat(cats[0].id); }, [cats, cat]);
  useEffect(() => {
    if (!tableId && floor.data?.tables?.length) setTableId((floor.data.tables.find((t) => ["free", "seated", "dining"].includes(t.status)) || floor.data.tables[0]).id);
  }, [floor.data, tableId]);

  const items = useMemo(() => (menu.data?.items || []).filter((m) => q ? (m.name_en + (m.name_bn || "")).toLowerCase().includes(q.toLowerCase()) : m.category_id === cat), [menu.data, cat, q]);
  const sub = lines.reduce((a, l) => a + l.unit * l.qty, 0);
  const vat = Math.round(sub * me.branch.vat_rate_bp / 10000);
  const table = floor.data?.tables.find((t) => t.id === tableId);

  const add = (m) => {
    if (!m.is_available) return toast(`${m.name_en} is sold out`, "err");
    if (hasOptions(m)) return setOpt({ m, st: initialSel(m) });
    const ex = lines.find((l) => l.menu_item_id === m.id && !l.option_ids.length && !l.note);
    if (ex) setLines(lines.map((l) => (l === ex ? { ...l, qty: l.qty + 1 } : l)));
    else setLines([...lines, toLine(m, initialSel(m))]);
  };
  const setQty = (i, d) => setLines(lines.flatMap((l, j) => (j !== i ? [l] : l.qty + d <= 0 ? [] : [{ ...l, qty: l.qty + d }])));

  const send = async () => {
    if (type === "DELIVERY" && !ref.trim()) return toast("Enter the delivery-app order reference", "err");
    setSending(true);
    try {
      const r = await post("/orders", { channel: type, table_id: type === "POS" ? tableId : null, external_ref: ref || null, guest_label: label || null,
        lines: lines.map(({ menu_item_id, variant_id, option_ids, qty, note }) => ({ menu_item_id, variant_id, option_ids, qty, note })) },
        { headers: { "Idempotency-Key": key } });
      toast(`${r.order.public_no} sent to kitchen${r.order.table ? " · " + r.order.table : ""}`);
      setLines([]); setKey(newKey()); setRef(""); setLabel("");
      floor.reload();
      if (type !== "POS" && can("billing.collect")) setPay({ target: { order_ids: [r.order.id] }, title: `${type === "TAKEAWAY" ? "Takeaway" : "Delivery"} · ${r.order.public_no}` });
    } catch (e) {
      toast(e.message, "err");
    } finally {
      setSending(false);
    }
  };

  if (menu.loading) return <Loading />;
  if (menu.error) return <ErrorBox error={menu.error} />;
  const openTables = (floor.data?.tables || []).filter((t) => t.session && t.session.bill_total_paisa > 0 && !t.session.all_paid);

  return (
    <>
      <PageHead title="Point of sale" sub={`VAT ${me.branch.vat_rate_bp / 100}%${me.branch.service_charge_bp ? ` · service charge ${me.branch.service_charge_bp / 100}%` : ""} · prices from menu version ${menu.data.menu_version}`}>
        <div className="seg">{TYPES.map(([k, l]) => <button key={k} className={type === k ? "on" : ""} onClick={() => setType(k)}>{l}</button>)}</div>
        {can("shift.manage") && <button className="btn" onClick={() => setShift(true)}>Cash shift</button>}
      </PageHead>
      <div className="pos">
        <div className="card" style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}>
          <div className="hd" style={{ flexWrap: "wrap" }}>
            <div className="chips">{cats.filter((c) => c.is_active).map((c) => <button key={c.id} className={`chip ${!q && cat === c.id ? "on" : ""}`} onClick={() => { setCat(c.id); setQ(""); }}>{c.name_en}</button>)}</div>
            <div className="sp" /><input className="inp sm search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 180 }} />
          </div>
          <div className="bd" style={{ overflow: "auto" }}>
            <div className="menu-grid">{items.map((m) => (
              <button key={m.id} className={`mi ${m.is_available ? "" : "out"}`} onClick={() => add(m)}>
                <Thumb src={m.image_url} w={320} alt={m.name_en} />
                <span className="mi-b">
                  <b>{m.name_en}</b>
                  <span className="st">{hasOptions(m) ? "Has options" : m.station_name || "Counter item"}</span>
                  <span className="pr num">{m.is_available ? `${m.variants.length > 1 ? "From " : ""}${tk(m.price_from_paisa)}` : "Sold out"}</span>
                </span>
              </button>))}
              {!items.length && <Empty title="No items">Try another category.</Empty>}
            </div>
          </div>
        </div>
        <div className="card cart">
          <div className="hd" style={{ flexWrap: "wrap" }}>
            {type === "POS" && <label className="small" style={{ fontWeight: 600 }}>Table <select className="inp sm" value={tableId} onChange={(e) => setTableId(e.target.value)} style={{ marginLeft: 6 }}>
              {(floor.data?.tables || []).map((t) => <option key={t.id} value={t.id}>{t.code} · {t.status}</option>)}</select></label>}
            {type === "POS" && table && <span className="small muted">{table.session ? `Open · ${table.session.orders} order(s)` : "Opens on send"}</span>}
            {type === "TAKEAWAY" && <><b>Takeaway</b><input className="inp sm" placeholder="Guest name (optional)" value={label} onChange={(e) => setLabel(e.target.value)} style={{ flex: 1 }} /></>}
            {type === "DELIVERY" && <><b>App ref</b><input className="inp sm" placeholder="e.g. FP-88213" value={ref} onChange={(e) => setRef(e.target.value)} style={{ flex: 1 }} /></>}
          </div>
          <div className="lines">
            {lines.map((l, i) => (
              <div className="cl" key={l.key}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600 }}>{l.name} <span className="muted small num">@ {tk(l.unit)}</span></div>
                  {l.detail && <div className="small muted">{l.detail}</div>}
                  <input value={l.note || ""} maxLength={200} placeholder="Note for kitchen" onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))}
                    style={{ marginTop: 4, width: "100%", height: 28, border: "1px solid var(--n200)", borderRadius: 6, padding: "0 8px", fontSize: 12 }} />
                </div>
                <div style={{ textAlign: "right" }}>
                  <div className="qty"><button onClick={() => setQty(i, -1)}>−</button><span>{l.qty}</span><button onClick={() => setQty(i, 1)}>+</button></div>
                  <div className="num" style={{ marginTop: 6, fontWeight: 600 }}>{tk(l.unit * l.qty)}</div>
                </div>
              </div>))}
            {!lines.length && <Empty title="Cart is empty">Tap dishes to add them.</Empty>}
          </div>
          <div className="tot num">
            <div className="r"><span>Subtotal</span><span>{tk(sub)}</span></div>
            <div className="r muted small"><span>VAT {me.branch.vat_rate_bp / 100}% (estimate; final on the bill)</span><span>{tk(vat)}</span></div>
            <div className="r g"><span>Approx. total</span><span>{tk0(sub + vat)}</span></div>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn ghost" disabled={!lines.length} onClick={() => setLines([])}>Clear</button><div style={{ flex: 1 }} />
              <button className="btn pri lg" disabled={!lines.length || sending} onClick={send}>{sending ? "Sending…" : type === "POS" ? "Send to kitchen" : "Send & take payment"}</button>
            </div>
          </div>
        </div>
      </div>

      {can("billing.collect") && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="hd"><h3>Open bills</h3><div className="sp" /><span className="small muted">Updates every 15 seconds</span></div>
          {openTables.length ? (
            <div className="table-wrap"><table className="t"><thead><tr><th>Table</th><th>Status</th><th>Orders</th><th>Pending items</th><th className="r">Bill</th><th /></tr></thead>
              <tbody>{openTables.map((t) => (
                <tr key={t.id}><td><b>{t.code}</b></td><td>{t.status === "billing" ? <span className="badge b-wa">Bill requested</span> : <span className="badge b-n">Dining</span>}</td>
                  <td>{t.session.orders}</td><td>{t.session.pending_items || "—"}</td><td className="r num">{tk(t.session.bill_total_paisa)}</td>
                  <td className="r"><button className="btn sm pri" onClick={() => setPay({ target: { table_session_id: t.session.id }, title: `Bill · ${t.code}` })}>Bill & pay</button></td></tr>))}
              </tbody></table></div>
          ) : <Empty title="No open bills">Dine-in orders appear here until paid.</Empty>}
        </div>
      )}

      {opt && (
        <Modal title={opt.m.name_en} onClose={() => setOpt(null)} footer={<div className="row" style={{ width: "100%" }}>
          <QtyAdd m={opt.m} st={opt.st} setSt={(st) => setOpt({ ...opt, st })} onAdd={() => { setLines([...lines, toLine(opt.m, opt.st)]); setOpt(null); }} t={(k) => ({ add: "Add", required: "Required", optional: "Optional", sold_out: "Sold out" }[k] || k)} />
        </div>}>
          <div className="small muted">{opt.m.name_bn} · {tk(unitPrice(opt.m, opt.st))}</div>
          <OptionsBody m={opt.m} st={opt.st} setSt={(st) => setOpt({ ...opt, st })} t={(k) => ({ required: "Required", optional: "Optional", note: "Kitchen note" }[k] || k)} />
        </Modal>
      )}
      {pay && <PayModal target={pay.target} title={pay.title} onClose={() => setPay(null)} onDone={() => floor.reload()} />}
      {shift && <ShiftModal onClose={() => setShift(false)} />}
    </>
  );
}

export function ShiftModal({ onClose }) {
  const toast = useToast();
  const approve = useApproval();
  const { data, reload, setData } = useData(() => get("/billing/shift"), []);
  const [floatAmt, setFloat] = useState(500000);
  const [counted, setCounted] = useState(0);
  const [note, setNote] = useState("");
  const [payout, setPayout] = useState({ amount: 0, reason: "" });
  const sh = data?.shift;
  const act = async (fn) => { try { await fn(); } catch (e) { if (e.code !== "CANCELLED") toast(e.message, "err"); } };
  return (
    <Modal title="Cash shift & drawer" onClose={onClose} wide>
      {!data ? <Loading /> : !sh ? (
        <div>
          <p>No shift is open. Count the opening float and start the shift — cash payments will be tracked against it.</p>
          <label className="field">Opening float (৳)<TakaInput value={floatAmt} onChange={setFloat} /></label>
          <button className="btn pri" onClick={() => act(async () => { setData(await post("/billing/shift/open", { opening_float_paisa: floatAmt })); toast("Shift opened"); })}>Open shift</button>
        </div>
      ) : (
        <div className="grid g2">
          <div>
            <div className="small muted">Opened {hhmm(sh.opened_at)} by {sh.opened_by}</div>
            {[["Opening float", sh.opening_float_paisa], ["+ Cash payments", sh.cash_in_paisa], ["− Payouts", -sh.payouts_paisa], ["= Expected in drawer", sh.expected_cash_paisa]].map(([l, v], i) => (
              <div key={l} className="list-row" style={{ fontWeight: i === 3 ? 700 : 400 }}><span className="sp">{l}</span><span className="num">{tk0(v)}</span></div>))}
            <div className="grid g2" style={{ margin: "10px 0" }}>{Object.entries(sh.by_method).map(([k, v]) => <Kpi key={k} small l={k} v={tk0(v)} />)}</div>
            <h3 style={{ margin: "12px 0 8px" }}>Close shift (blind count)</h3>
            <label className="field">Cash counted (৳)<TakaInput value={counted} onChange={setCounted} /></label>
            <label className="field">Note (required if it doesn't match)<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
            <button className="btn pri" onClick={() => act(async () => {
              const r = await approve((pin) => post("/billing/shift/close", { counted_cash_paisa: counted, note: note || null, approver_pin: pin }));
              toast(`Shift closed · difference ${tk(r.variance_paisa)}`); onClose();
            })}>Count & close shift</button>
          </div>
          <div>
            <h3 style={{ marginBottom: 8 }}>Drawer payouts</h3>
            {sh.payouts.map((p, i) => <div key={i} className="list-row small"><span className="num muted">{hhmm(p.at)}</span><span className="sp">{p.reason} · {p.by}</span><b className="num">{tk0(p.amount_paisa)}</b></div>)}
            {!sh.payouts.length && <div className="small muted">No payouts yet.</div>}
            <div className="row" style={{ marginTop: 10 }}>
              <TakaInput className="inp" style={{ width: 100 }} value={payout.amount} onChange={(v) => setPayout({ ...payout, amount: v })} placeholder="৳" />
              <input className="inp" style={{ flex: 1 }} placeholder="Reason, e.g. bazar: green chilli" value={payout.reason} onChange={(e) => setPayout({ ...payout, reason: e.target.value })} />
              <button className="btn" onClick={() => act(async () => { setData(await post("/billing/shift/payouts", { amount_paisa: payout.amount, reason: payout.reason })); setPayout({ amount: 0, reason: "" }); reload(); })}>Add</button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
