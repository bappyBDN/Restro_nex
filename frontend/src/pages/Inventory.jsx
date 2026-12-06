import { useState } from "react";
import { get, post, put } from "../lib/api";
import { useAuth } from "../lib/auth";
import { dateShort, dateTime, tk, tk0 } from "../lib/format";
import { Badge, Empty, Kpi, Loading, Modal, PageHead, Tabs, TakaInput, useApproval, useData, useToast } from "../components/ui";
import { useLang } from "../lib/i18n";

const fmtQ = (q, u) => (u === "pcs" ? `${Math.round(q)} pcs` : Math.abs(q) >= 1000 ? `${(q / 1000).toFixed(2).replace(/\.?0+$/, "")} ${u === "g" ? "kg" : "L"}` : `${Math.round(q)} ${u}`);
const per = (u) => (u === "pcs" ? "pc" : u === "g" ? "kg" : "L");

export default function Inventory() {
  const { t } = useLang();
  const { can } = useAuth();
  const [tab, setTab] = useState("stock");
  const ings = useData(() => get("/inventory/ingredients"), [tab]);
  const [modal, setModal] = useState(null);
  const manage = can("inventory.manage");
  return (
    <>
      <PageHead title={t("inventory")} sub={t("inv_sub")}>
        {manage && <><button className="btn" onClick={() => setModal("waste")}>{t("record_waste")}</button><button className="btn" onClick={() => setModal("count")}>{t("count_stock")}</button><button className="btn pri" onClick={() => setModal("buy")}>{t("receive_goods")}</button></>}
      </PageHead>
      <Tabs value={tab} onChange={setTab} tabs={[["stock", "Stock on hand"], ["ledger", "Stock ledger"], ["purchases", "Purchases & suppliers"]]} />
      {tab === "stock" && <Stock ings={ings} manage={manage} />}
      {tab === "ledger" && <Ledger />}
      {tab === "purchases" && <Purchases manage={manage} />}
      {modal === "buy" && ings.data && <BuyModal ings={ings.data} onClose={() => { setModal(null); ings.reload(); }} />}
      {modal === "waste" && ings.data && <WasteModal ings={ings.data} onClose={() => { setModal(null); ings.reload(); }} />}
      {modal === "count" && ings.data && <CountModal ings={ings.data} onClose={() => { setModal(null); ings.reload(); }} />}
    </>
  );
}

function Stock({ ings, manage }) {
  const toast = useToast();
  const [ed, setEd] = useState(null);
  if (ings.loading && !ings.data) return <Loading />;
  const d = ings.data;
  const val = d.reduce((a, i) => a + i.value_paisa, 0);
  const low = d.filter((i) => i.low);
  const save = async () => {
    try { if (ed.id) await put(`/inventory/ingredients/${ed.id}`, ed); else await post("/inventory/ingredients", ed); toast("Saved"); setEd(null); ings.reload(); } catch (e) { toast(e.message, "err"); }
  };
  return (
    <>
      <div className="kpi-row section">
        <Kpi l="Stock value" v={tk0(val)} d="Weighted-average cost" />
        <Kpi l="Below minimum" v={low.length} d={low.length ? low.slice(0, 3).map((i) => i.name).join(", ") : "All above minimum"} cls={low.length ? "down" : "up"} />
        <Kpi l="Ingredients" v={d.length} />
        <Kpi l="Out of stock" v={d.filter((i) => i.stock <= 0).length} />
      </div>
      <div className="card"><div className="hd"><h3>Ingredients</h3><span className="sp" />{manage && <button className="btn sm" onClick={() => setEd({ name: "", unit: "g", unit_cost_paisa: 0, min_stock: 0 })}>Add ingredient</button>}</div><div className="table-wrap"><table className="t"><thead><tr><th>Ingredient</th><th>Status</th><th className="r">In stock</th><th className="r">Minimum</th><th style={{ width: 140 }}>Level</th><th>Unit</th><th className="r">Unit cost</th><th className="r">Value</th><th>Last supplier</th><th /></tr></thead><tbody>
        {[...d].sort((a, b) => (b.stock <= 0) - (a.stock <= 0) || Number(!!b.low) - Number(!!a.low)).map((i) => {
          const lvl = Math.max(0, Math.min(100, (i.stock / Math.max(1, i.min_stock * 3)) * 100));
          const status = i.stock <= 0 ? ["da", "Out of stock"] : i.low ? ["wa", "Low"] : ["ok", "In stock"];
          return (
            <tr key={i.id}><td className="strong">{i.name}</td><td><Badge kind={status[0]}>{status[1]}</Badge></td>
              <td className="r num">{fmtQ(i.stock, i.unit)}</td><td className="r num muted">{fmtQ(i.min_stock, i.unit)}</td>
              <td><div className="bar"><i className={i.low ? "da" : i.stock < i.min_stock * 1.5 ? "wa" : "ok"} style={{ width: `${lvl}%` }} /></div></td>
              <td className="muted">{i.unit === "pcs" ? "pieces" : i.unit}</td>
              <td className="r num">{tk(i.unit_cost_paisa)}<span className="muted">/{per(i.unit)}</span></td><td className="r num">{tk0(i.value_paisa)}</td>
              <td className="small">{i.last_purchase ? <>{i.last_purchase.supplier}<div className="muted">{dateShort(i.last_purchase.at)}</div></> : <span className="muted">—</span>}</td>
              <td className="r">{manage && <button className="btn sm ghost" onClick={() => setEd({ ...i })}>Edit</button>}</td></tr>);
        })}
      </tbody></table></div></div>
      {ed && (
        <Modal title={ed.id ? `Edit ${ed.name}` : "New ingredient"} onClose={() => setEd(null)} footer={<button className="btn pri" onClick={save}>Save</button>}>
          <label className="field">Name<input value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} /></label>
          <label className="field">Base unit<select disabled={!!ed.id} value={ed.unit} onChange={(e) => setEd({ ...ed, unit: e.target.value })}><option value="g">grams (cost per kg)</option><option value="ml">ml (cost per litre)</option><option value="pcs">pieces (cost per piece)</option></select></label>
          <label className="field">Cost per {per(ed.unit)} (৳)<TakaInput value={ed.unit_cost_paisa} onChange={(v) => setEd({ ...ed, unit_cost_paisa: v })} /></label>
          <label className="field">Minimum stock ({ed.unit})<input type="number" value={ed.min_stock} onChange={(e) => setEd({ ...ed, min_stock: +e.target.value })} /></label>
        </Modal>
      )}
    </>
  );
}

function Ledger() {
  const { data, loading } = useData(() => get("/inventory/ledger"), []);
  if (loading) return <Loading />;
  const K = { RECEIPT: "ok", SALE: "n", WASTE: "da", COUNT_ADJUST: "wa", REVERSAL: "in" };
  return (
    <div className="card"><table className="t"><thead><tr><th>When</th><th>Ingredient</th><th>Type</th><th className="r">Qty</th><th className="r">Value</th><th>Reason</th><th>By</th></tr></thead><tbody>
      {data.map((e) => <tr key={e.id}><td className="small">{dateTime(e.at)}</td><td>{e.ingredient}</td><td><Badge kind={K[e.kind]}>{e.kind.replace("_", " ")}</Badge></td>
        <td className={`r num ${e.qty < 0 ? "down" : "up"}`}>{e.qty > 0 ? "+" : ""}{fmtQ(e.qty, e.unit)}</td><td className="r num">{tk(e.value_paisa)}</td><td className="small">{e.reason}</td><td className="small">{e.by || "—"}</td></tr>)}
      {!data.length && <tr><td colSpan={7}><Empty title="No stock movements yet" /></td></tr>}
    </tbody></table></div>
  );
}

function Purchases({ manage }) {
  const toast = useToast();
  const sup = useData(() => get("/inventory/suppliers"), []);
  const pur = useData(() => get("/inventory/purchases"), []);
  const [ns, setNs] = useState(null);
  return (
    <div className="grid g2">
      <div className="card"><div className="hd"><h3>Suppliers & dues</h3><div className="sp" />{manage && <button className="btn sm" onClick={() => setNs({ name: "", phone: "", bin_no: "" })}>+ Supplier</button>}</div>
        {!sup.data ? <Loading /> : <table className="t"><thead><tr><th>Supplier</th><th className="r">Due</th></tr></thead><tbody>
          {sup.data.map((s) => <tr key={s.id}><td><b>{s.name}</b><div className="small muted">{s.phone}{s.bin_no ? ` · BIN ${s.bin_no}` : ""}</div></td><td className={`r num ${s.due_paisa ? "down" : ""}`}>{s.due_paisa ? tk0(s.due_paisa) : "—"}</td></tr>)}
        </tbody></table>}</div>
      <div className="card"><div className="hd"><h3>Recent purchases</h3></div>
        {!pur.data ? <Loading /> : <table className="t"><thead><tr><th>Date</th><th>Supplier</th><th>Items</th><th className="r">Total</th><th /></tr></thead><tbody>
          {pur.data.map((p) => <tr key={p.id}><td className="small">{dateShort(p.at)}</td><td className="small">{p.supplier}</td><td className="small">{p.lines.map((l) => l.ingredient).join(", ")}</td><td className="r num">{tk0(p.total_paisa)}</td>
            <td>{p.is_paid ? <Badge kind="ok">Paid</Badge> : manage ? <button className="btn sm" onClick={async () => { await post(`/inventory/purchases/${p.id}/pay`); pur.reload(); sup.reload(); }}>Mark paid</button> : <Badge kind="wa">Credit</Badge>}</td></tr>)}
        </tbody></table>}</div>
      {ns && <Modal title="New supplier" onClose={() => setNs(null)} footer={<button className="btn pri" onClick={async () => { try { await post("/inventory/suppliers", ns); setNs(null); sup.reload(); } catch (e) { toast(e.message, "err"); } }}>Save</button>}>
        <label className="field">Name<input value={ns.name} onChange={(e) => setNs({ ...ns, name: e.target.value })} /></label>
        <label className="field">Phone<input value={ns.phone} onChange={(e) => setNs({ ...ns, phone: e.target.value })} /></label>
        <label className="field">BIN (optional)<input value={ns.bin_no} onChange={(e) => setNs({ ...ns, bin_no: e.target.value })} /></label>
      </Modal>}
    </div>
  );
}

function BuyModal({ ings, onClose }) {
  const toast = useToast();
  const sup = useData(() => get("/inventory/suppliers"), []);
  const [f, setF] = useState({ supplier_id: "", is_paid: true, note: "", lines: [{ ingredient_id: "", qty: 0, unit_cost_paisa: 0 }] });
  const byId = Object.fromEntries(ings.map((i) => [i.id, i]));
  const total = f.lines.reduce((a, l) => a + (byId[l.ingredient_id] ? Math.round(l.qty * l.unit_cost_paisa / (byId[l.ingredient_id].unit === "pcs" ? 1 : 1000)) : 0), 0);
  const setLine = (i, p) => setF({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...p } : l)) });
  const save = async () => {
    try { await post("/inventory/purchases", { ...f, supplier_id: f.supplier_id || null, lines: f.lines.filter((l) => l.ingredient_id && l.qty > 0) }); toast(`Received ${tk0(total)} of goods`); onClose(); } catch (e) { toast(e.message, "err"); }
  };
  return (
    <Modal wide title="Receive goods (daily bazar or supplier)" onClose={onClose} footer={<><span style={{ flex: 1 }}>Total <b>{tk(total)}</b></span><button className="btn pri" onClick={save}>Save & add to stock</button></>}>
      <div className="grid g3" style={{ gap: 12 }}>
        <label className="field">Supplier<select value={f.supplier_id} onChange={(e) => setF({ ...f, supplier_id: e.target.value })}><option value="">Market (no supplier)</option>{(sup.data || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="field">Payment<select value={f.is_paid ? "1" : "0"} onChange={(e) => setF({ ...f, is_paid: e.target.value === "1" })}><option value="1">Paid now</option><option value="0">On credit (due)</option></select></label>
        <label className="field">Note<input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      </div>
      {f.lines.map((l, i) => {
        const u = byId[l.ingredient_id]?.unit || "g";
        return (
          <div key={i} className="ed-row">
            <select style={{ flex: 1 }} value={l.ingredient_id} onChange={(e) => setLine(i, { ingredient_id: e.target.value, unit_cost_paisa: byId[e.target.value]?.unit_cost_paisa || 0 })}><option value="">Ingredient</option>{ings.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
            <input type="number" style={{ width: 100 }} placeholder="Qty" value={l.qty || ""} onChange={(e) => setLine(i, { qty: +e.target.value })} /><span className="small muted">{u}</span>
            ৳<TakaInput style={{ width: 90 }} value={l.unit_cost_paisa} onChange={(v) => setLine(i, { unit_cost_paisa: v })} /><span className="small muted">/{per(u)}</span>
            <button className="ib" onClick={() => setF({ ...f, lines: f.lines.filter((_, j) => j !== i) })}>×</button>
          </div>);
      })}
      <button className="btn sm" onClick={() => setF({ ...f, lines: [...f.lines, { ingredient_id: "", qty: 0, unit_cost_paisa: 0 }] })}>+ Line</button>
    </Modal>
  );
}

function WasteModal({ ings, onClose }) {
  const toast = useToast();
  const [f, setF] = useState({ ingredient_id: "", qty: 0, reason: "Spoiled" });
  return (
    <Modal title="Record waste" onClose={onClose} footer={<button className="btn pri" onClick={async () => { try { const r = await post("/inventory/waste", f); toast(`Waste recorded · ${tk(r.cost_paisa)}`); onClose(); } catch (e) { toast(e.message, "err"); } }}>Save</button>}>
      <label className="field">Ingredient<select value={f.ingredient_id} onChange={(e) => setF({ ...f, ingredient_id: e.target.value })}><option value="">Choose…</option>{ings.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.unit})</option>)}</select></label>
      <label className="field">Quantity<input type="number" value={f.qty || ""} onChange={(e) => setF({ ...f, qty: +e.target.value })} /></label>
      <label className="field">Reason<select value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}>{["Spoiled", "Burnt", "Spilled", "Over-portion", "Staff meal", "Expired", "Other"].map((r) => <option key={r}>{r}</option>)}</select></label>
    </Modal>
  );
}

function CountModal({ ings, onClose }) {
  const toast = useToast();
  const approve = useApproval();
  const [vals, setVals] = useState({});
  const [res, setRes] = useState(null);
  const submit = async () => {
    const lines = Object.entries(vals).filter(([, v]) => v !== "").map(([ingredient_id, v]) => ({ ingredient_id, physical_qty: +v }));
    if (!lines.length) return toast("Enter at least one count", "err");
    try { setRes(await approve((pin) => post("/inventory/counts", { lines, approver_pin: pin }), "Some items differ by more than ৳500 — a second person must approve.")); } catch (e) { if (e.code !== "CANCELLED") toast(e.message, "err"); }
  };
  return (
    <Modal wide title="Stock count (blind)" onClose={onClose} footer={res ? <button className="btn pri" onClick={onClose}>Done</button> : <button className="btn pri" onClick={submit}>Post count</button>}>
      {res ? (
        <>
          <div className={res.total_variance_paisa < 0 ? "warnbox" : "okbox"} style={{ marginBottom: 10 }}>Total difference {tk(res.total_variance_paisa)}. A shortfall isn't automatically theft — check units, missing invoices and portion sizes first.</div>
          <table className="t"><thead><tr><th>Ingredient</th><th className="r">System said</th><th className="r">Difference</th><th className="r">Value</th></tr></thead><tbody>
            {res.lines.map((l) => <tr key={l.ingredient}><td>{l.ingredient}</td><td className="r num">{fmtQ(l.book, l.unit)}</td><td className={`r num ${l.variance < 0 ? "down" : ""}`}>{fmtQ(l.variance, l.unit)}</td><td className="r num">{tk(l.value_paisa)}</td></tr>)}
          </tbody></table>
        </>
      ) : (
        <>
          <p className="small muted">Count what's physically there. The system quantity is hidden on purpose so the count stays honest. Leave blank to skip.</p>
          <div className="grid g2">{ings.map((i) => <label key={i.id} className="row small" style={{ gap: 8 }}><span style={{ flex: 1 }}>{i.name}</span><input className="inp sm" type="number" style={{ width: 100 }} value={vals[i.id] ?? ""} onChange={(e) => setVals({ ...vals, [i.id]: e.target.value })} /><span className="muted" style={{ width: 28 }}>{i.unit}</span></label>)}</div>
        </>
      )}
    </Modal>
  );
}
