import { useEffect, useMemo, useState } from "react";
import { get, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { METHOD_LABEL, tk } from "../lib/format";
import { Badge, Modal, TakaInput, useApproval, useToast } from "./ui";
import Receipt from "./Receipt";

const METHODS = [["CASH", "Cash"], ["BKASH", "bKash"], ["NAGAD", "Nagad"], ["BANGLA_QR", "Bangla QR"], ["CARD", "Card"]];

export function MemberCard({ c, compact }) {
  return (
    <div className="loyal-card" style={{ minHeight: compact ? 120 : 150 }}>
      <div className="row"><span style={{ fontWeight: 500 }}>{c.name || "Member"}</span><span className="sp" />
        <span className="small" style={{ color: "#cfcac2" }}><i className="tier-dot" style={{ background: c.tier?.color || "#bdb8b0" }} />{c.tier?.name || "Member"}</span></div>
      <div style={{ marginTop: 10 }}><span className="pts num">{c.balance.toLocaleString("en-IN")}</span> <span style={{ color: "#cfcac2" }}>points · worth {tk(c.value_paisa)}</span></div>
      <div className="cn">{c.card_number}{c.contact && <span style={{ letterSpacing: 0 }}> · {c.contact}</span>}</div>
    </div>
  );
}

function CustomerPicker({ onPick }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState([]);
  const [enroll, setEnroll] = useState(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const search = async () => setRes(await get(`/billing/customers/lookup?q=${encodeURIComponent(q)}`));
  if (enroll) {
    const e = enroll;
    return (
      <div className="card" style={{ padding: 12 }}>
        <b>New rewards card</b>
        <div className="row" style={{ margin: "8px 0" }}>
          <div className="seg">{["WHATSAPP", "EMAIL"].map((k) => <button key={k} className={e.kind === k ? "on" : ""} onClick={() => setEnroll({ ...e, kind: k })}>{k === "EMAIL" ? "Email" : "WhatsApp"}</button>)}</div>
        </div>
        <input className="inp" style={{ width: "100%", marginBottom: 8 }} placeholder={e.kind === "EMAIL" ? "guest@email.com" : "01XXXXXXXXX"} value={e.value} onChange={(x) => setEnroll({ ...e, value: x.target.value })} />
        {e.sent && <>
          <input className="inp" style={{ width: "100%", marginBottom: 8 }} placeholder="Guest name" value={e.name} onChange={(x) => setEnroll({ ...e, name: x.target.value })} />
          <input className="inp otp-inp" style={{ width: "100%", marginBottom: 6 }} maxLength={6} placeholder="••••••" value={e.code} onChange={(x) => setEnroll({ ...e, code: x.target.value.replace(/\D/g, "") })} />
          <div className="small muted">Ask the guest to read the code sent to {e.sent.to}.{e.sent.dev_code && <> <b>Dev code: {e.sent.dev_code}</b></>}</div>
        </>}
        <div className="row" style={{ marginTop: 8 }}>
          <button className="btn ghost sm" onClick={() => setEnroll(null)}>Cancel</button><span style={{ flex: 1 }} />
          {!e.sent ? <button className="btn sm pri" disabled={busy || e.value.length < 5} onClick={async () => {
            setBusy(true);
            try { setEnroll({ ...e, sent: await post("/billing/customers/enroll/start", { kind: e.kind, value: e.value }) }); } catch (x) { toast(x.message, "err"); } finally { setBusy(false); }
          }}>Send code</button>
            : <button className="btn sm pri" disabled={busy || e.code.length !== 6} onClick={async () => {
              setBusy(true);
              try { onPick(await post("/billing/customers/enroll/verify", { kind: e.kind, value: e.value, code: e.code, name: e.name || null })); toast("Card created"); } catch (x) { toast(x.message, "err"); } finally { setBusy(false); }
            }}>Verify & attach</button>}
        </div>
      </div>
    );
  }
  return (
    <div>
      <div className="row">
        <input className="inp" style={{ flex: 1 }} placeholder="Phone, email, card no. or name" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()} />
        <button className="btn sm" onClick={search} disabled={q.length < 3}>Find</button>
        <button className="btn sm ghost" onClick={() => setEnroll({ kind: "WHATSAPP", value: q.match(/^\d/) ? q : "", name: "", code: "" })}>+ New</button>
      </div>
      {res.map((c) => (
        <div key={c.customer_id} className="list-row" style={{ cursor: "pointer" }} onClick={() => onPick(c)}>
          <div className="sp"><b>{c.name || c.public_code}</b> <span className="small muted">{c.card_number} · {c.contact}</span></div>
          <Badge kind="p">{c.balance} pts</Badge>
        </div>
      ))}
    </div>
  );
}

export default function PayModal({ target, title, onClose, onDone }) {
  const { can, me } = useAuth();
  const accepted = me.branch.payment_methods || METHODS.map((m) => m[0]);
  const approve = useApproval();
  const toast = useToast();
  const [customer, setCustomer] = useState(null);
  const [discountPct, setDiscountPct] = useState(0);
  const [redeem, setRedeem] = useState(0);
  const [offerId, setOfferId] = useState(null);
  const [pv, setPv] = useState(null);
  const [err, setErr] = useState("");
  const [tenders, setTenders] = useState([]);
  const [method, setMethod] = useState("CASH");
  const [amount, setAmount] = useState(0);
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState(null);

  const body = useMemo(() => ({ ...target, customer_id: customer?.customer_id || null, discount_pct: discountPct, redeem_points: redeem, offer_id: offerId }),
    [target, customer, discountPct, redeem, offerId]);

  useEffect(() => {
    let live = true;
    post("/billing/preview", body).then((r) => {
      if (!live) return;
      setPv(r);
      setErr("");
      if (!customer && r.customer) setCustomer(r.customer);
    }).catch((e) => live && setErr(e.message));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body]);

  const total = pv?.bill.total || 0;
  const paid = tenders.reduce((a, t) => a + t.amount_paisa, 0);
  const due = total - paid;
  useEffect(() => { setAmount(Math.max(0, due)); }, [due]);

  const addTender = () => {
    if (amount <= 0) return toast("Enter an amount", "err");
    if (method !== "CASH" && !ref.trim()) return toast(`Enter the ${METHOD_LABEL[method]} transaction ID / approval code`, "err");
    if (method === "CASH") setTenders([...tenders, { method, amount_paisa: Math.min(amount, due), tendered_paisa: amount }]);
    else setTenders([...tenders, { method, amount_paisa: Math.min(amount, due), reference: ref.trim() }]);
    setRef("");
  };

  const finish = async () => {
    setBusy(true);
    try {
      const inv = await approve((pin) => post("/billing/invoices", { ...body, payments: tenders, approver_pin: pin }),
        discountPct > 10 ? `A ${discountPct}% discount needs a manager's approval.` : undefined);
      toast(`Invoice ${inv.serial} paid`);
      setReceipt(inv);
      onDone?.(inv);
    } catch (e) {
      if (e.code !== "CANCELLED") toast(e.message, "err");
    } finally {
      setBusy(false);
    }
  };

  if (receipt) return <Receipt inv={receipt} onClose={onClose} />;
  const offers = pv?.customer?.offers || [];
  const L = pv?.loyalty;

  return (
    <Modal wide title={title} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn pri lg" disabled={busy || !pv || due !== 0 || !tenders.length} onClick={finish}>{busy ? "Saving…" : `Finalize invoice · ${tk(total)}`}</button></>}>
      {err && <div className="errbox" style={{ marginBottom: 12 }}>{err}</div>}
      {!pv ? <div className="page-loading"><span className="spin" /></div> : (
        <div className="grid g2">
          <div>
            <div className="card" style={{ maxHeight: 210, overflow: "auto", marginBottom: 10 }}>
              {pv.lines.map((l) => <div key={l.id} className="row small" style={{ padding: "6px 12px", borderBottom: "1px solid var(--n100)" }}>
                <span style={{ flex: 1 }}>{l.qty}× {l.name}{l.detail && <span className="muted"> · {l.detail}</span>}</span><b className="num">{tk(l.line_total_paisa)}</b></div>)}
            </div>
            <div className="tot num" style={{ border: "1px solid var(--n200)", borderRadius: 8 }}>
              <div className="r"><span>Subtotal</span><span>{tk(pv.bill.subtotal)}</span></div>
              {pv.adjustments.map((a, i) => <div key={i} className="r" style={{ color: "var(--ok)" }}><span>{a.description}</span><span>−{tk(a.amount)}</span></div>)}
              {pv.bill.service_charge > 0 && <div className="r"><span>Service charge {pv.bill.service_charge_bp / 100}%</span><span>{tk(pv.bill.service_charge)}</span></div>}
              <div className="r"><span>VAT {pv.bill.vat_rate_bp / 100}%</span><span>{tk(pv.bill.vat)}</span></div>
              <div className="r small muted"><span>Rounding (to ৳1)</span><span>{tk(pv.bill.rounding)}</span></div>
              <div className="r g"><span>Total</span><span>{tk(total)}</span></div>
              {tenders.map((t, i) => <div key={i} className="r small"><span>{METHOD_LABEL[t.method]}{t.reference ? ` · ${t.reference}` : ""}{t.tendered_paisa > t.amount_paisa ? ` (given ${tk(t.tendered_paisa)}, change ${tk(t.tendered_paisa - t.amount_paisa)})` : ""}</span>
                <span>−{tk(t.amount_paisa)} <a href="#" onClick={(e) => { e.preventDefault(); setTenders(tenders.filter((_, j) => j !== i)); }}>✕</a></span></div>)}
              <div className="r" style={{ fontWeight: 700, color: due > 0 ? "var(--da)" : "var(--ok)" }}><span>{due > 0 ? "Remaining" : "Fully paid"}</span><span>{tk(Math.max(0, due))}</span></div>
            </div>
            <div style={{ marginTop: 12 }}>
              <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>Payment</div>
              <div className="chips" style={{ marginBottom: 8 }}>{METHODS.filter(([k]) => accepted.includes(k)).map(([k, l]) => <button key={k} className={`chip ${method === k ? "on" : ""}`} onClick={() => setMethod(k)}>{l}</button>)}</div>
              <div className="row">
                <TakaInput className="inp" style={{ width: 120 }} value={amount} onChange={setAmount} placeholder="Amount ৳" />
                {method !== "CASH" && <input className="inp" style={{ flex: 1 }} placeholder="TrxID / approval code" value={ref} onChange={(e) => setRef(e.target.value)} />}
                <button className="btn" disabled={due <= 0} onClick={addTender}>Add</button>
              </div>
              {method === "CASH" && due > 0 && <div className="row" style={{ marginTop: 6, gap: 6 }}>{[due, Math.ceil(due / 50000) * 50000, Math.ceil(due / 100000) * 100000].filter((v, i, a) => a.indexOf(v) === i).map((v) => (
                <button key={v} className="btn sm ghost" onClick={() => setAmount(v)}>{tk(v)}</button>))}<span className="small muted">Cash given → change is calculated</span></div>}
            </div>
          </div>
          <div>
            <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>Rewards card</div>
            {customer ? (
              <>
                <MemberCard c={pv.customer || customer} compact />
                <div className="row small" style={{ margin: "6px 0 10px" }}>
                  <span className="muted" style={{ flex: 1 }}>This bill earns about <b>{L.points_to_earn}</b> points</span>
                  <a href="#" onClick={(e) => { e.preventDefault(); setCustomer(null); setRedeem(0); setOfferId(null); }}>Remove</a>
                </div>
                {L.max_redeemable > 0 && (
                  <div className="card" style={{ padding: 10, marginBottom: 10 }}>
                    <div className="row small"><b style={{ flex: 1 }}>Pay with points</b><span className="muted">max {L.max_redeemable}</span></div>
                    <input type="range" min={0} max={L.max_redeemable} value={redeem} onChange={(e) => setRedeem(+e.target.value)} style={{ width: "100%" }} />
                    <div className="small">{redeem} points = <b>{tk(redeem * L.point_value_paisa)}</b> off</div>
                  </div>
                )}
                {offers.length > 0 && <div className="col" style={{ gap: 6 }}>{offers.map((o) => (
                  <label key={o.id} className={`offer ${o.eligible ? "ok" : ""}`} style={{ cursor: o.eligible ? "pointer" : "not-allowed", opacity: o.eligible ? 1 : 0.6 }}>
                    <input type="radio" name="offer" disabled={!o.eligible} checked={offerId === o.id} onChange={() => setOfferId(offerId === o.id ? null : o.id)} onClick={() => offerId === o.id && setOfferId(null)} />
                    <div style={{ flex: 1 }}><b className="small">{o.title}</b><div className="small muted">{o.eligible ? `Saves ${tk(o.discount_paisa)}${o.points_cost ? ` · uses ${o.points_cost} pts` : ""}` : o.reason}</div></div>
                  </label>))}</div>}
              </>
            ) : <CustomerPicker onPick={setCustomer} />}
            <label className="field" style={{ marginTop: 14 }}>Discount
              <select value={discountPct} onChange={(e) => setDiscountPct(+e.target.value)}>
                <option value={0}>No discount</option>
                {can("billing.discount") && [5, 10].map((v) => <option key={v} value={v}>{v}% (cashier limit)</option>)}
                {[15, 20, 50, 100].map((v) => <option key={v} value={v}>{v === 100 ? "Complimentary" : `${v}%`} — manager PIN</option>)}
              </select>
            </label>
            <div className="small muted">Digital payments are recorded with the provider's transaction ID; cash and card work at any time.</div>
          </div>
        </div>
      )}
    </Modal>
  );
}
