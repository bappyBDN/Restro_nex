import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useLang } from "../lib/i18n";
import { download, get, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { dateShort, hhmm, tk, tk0, todayDhaka } from "../lib/format";
import { Badge, Empty, Kpi, Loading, Modal, PageHead, Status, Tabs, TakaInput, useData, useToast } from "../components/ui";
import Receipt from "../components/Receipt";

const TABS = ["pl", "exp", "vat"];
export default function Finance() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get("tab")) ? params.get("tab") : "pl"; // ?tab=exp deep-links from the overview
  const setTab = (k) => setParams(k === "pl" ? {} : { tab: k }, { replace: true });
  const [month, setMonth] = useState(todayDhaka().slice(0, 7));
  const toast = useToast();
  const { t } = useLang();
  const { me, can } = useAuth();
  const pend = useData(() => get(`/finance/expenses?month=${month}`), [month, tab]);
  const pending = !can("finance.approve") ? 0 : (pend.data || []).filter((x) => x.status === "SUBMITTED" && x.submitted_by_id !== me.user.id).length;
  return (
    <>
      <PageHead title={t("finance")} sub={t("fin_sub")}>
        {tab !== "vat" && <input type="month" className="inp" aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)} />}
        <button className="btn" onClick={() => download(`/finance/export.csv?month=${month}`, `sales-journal-${month}.csv`).catch((e) => toast(e.message, "err"))}>{t("export_csv")}</button>
      </PageHead>
      {pending > 0 && tab !== "exp" && <button type="button" className="note row inline-alert" onClick={() => setTab("exp")}><b>{t("pending_approval", { n: pending })}</b><span className="sp" /><span className="linkbtn">{t("tab_exp")} →</span></button>}
      <Tabs value={tab} onChange={setTab} tabs={[["pl", t("tab_pl")], ["exp", t("tab_exp"), pending], ["vat", t("tab_vat")]]} />
      {tab === "pl" && <PL month={month} />}
      {tab === "exp" && <Expenses month={month} />}
      {tab === "vat" && <Vat />}
    </>
  );
}

function PL({ month }) {
  const { data: p, loading } = useData(() => get(`/finance/pl?month=${month}`), [month]);
  if (loading) return <Loading />;
  const rows = [["Sales (net of VAT, incl. service charge)", p.revenue_paisa, "b"], ["Food cost (from recipes)", -p.cogs_paisa, ""], ["Gross profit", p.gross_profit_paisa, "b"],
    ...p.expenses.map((e) => [e.head, -e.amount_paisa, "i"]), ["Total expenses", -p.total_expenses_paisa, ""], ["Operating profit", p.operating_result_paisa, "g"]];
  const f = p.daily_flash;
  return (
    <>
      <div className="kpi-row section">
        <Kpi l="Sales this month" v={tk0(p.revenue_paisa)} d={`${p.sales.invoices} bills`} />
        <Kpi l="Food cost" v={`${p.food_cost_pct}%`} d={p.food_cost_pct > 38 ? "Above 38% target" : "Within 38% target"} cls={p.food_cost_pct > 38 ? "down" : "up"} />
        <Kpi l="Expenses" v={tk0(p.total_expenses_paisa)} d="Approved only" />
        <Kpi l="Operating profit" v={tk0(p.operating_result_paisa)} d={p.revenue_paisa ? `${((100 * p.operating_result_paisa) / p.revenue_paisa).toFixed(1)}% of sales` : ""} cls={p.operating_result_paisa >= 0 ? "up" : "down"} />
      </div>
      <div className="grid g3">
        <div className="card span2"><div className="hd"><h3>Profit & loss · {p.month}</h3></div>
          <table className="t"><tbody>{rows.map(([l, v, k]) => (
            <tr key={l}><td style={{ paddingLeft: k === "i" ? 28 : 12, color: k === "i" ? "var(--n600)" : undefined, fontWeight: k === "b" || k === "g" ? 600 : 400 }}>{l}</td>
              <td className="r num" style={{ fontWeight: k === "g" ? 700 : k === "b" ? 600 : 400, fontSize: k === "g" ? 16 : undefined, color: k === "g" ? (v >= 0 ? "var(--ok)" : "var(--da)") : undefined }}>{v < 0 ? `(${tk0(-v)})` : tk0(v)}</td>
              <td className="r small muted" style={{ width: 80 }}>{p.revenue_paisa ? ((100 * Math.abs(v)) / p.revenue_paisa).toFixed(1) : 0}%</td></tr>))}</tbody></table>
        </div>
        <div className="card"><div className="hd"><h3>Today's quick result</h3></div><div className="bd">
          {[["Sales", f.net_paisa], ["Food cost", -f.cogs_paisa], ["Fixed costs share (rent, salary…)", -f.fixed_accrued_paisa], ["Result today", f.result_paisa]].map(([l, v], i) => (
            <div key={l} className="list-row" style={{ fontWeight: i === 3 ? 700 : 400 }}><span className="sp">{l}</span><span className={`num ${i === 3 && v < 0 ? "down" : ""}`}>{v < 0 ? `(${tk0(-v)})` : tk0(v)}</span></div>))}
          <div className="small muted" style={{ marginTop: 10 }}>Fixed costs are spread per day so the daily number is honest.</div>
          <div className="list-row small" style={{ marginTop: 10 }}><span className="sp">VAT collected this month</span><b className="num">{tk0(p.sales.vat_paisa)}</b></div>
          <div className="list-row small"><span className="sp">Discounts given</span><b className="num">{tk0(p.sales.discount_paisa)}</b></div>
        </div></div>
      </div>
    </>
  );
}

function Expenses({ month }) {
  const { me, can } = useAuth();
  const toast = useToast();
  const { data, reload, loading } = useData(() => get(`/finance/expenses?month=${month}`), [month]);
  const cats = useData(() => (can("finance.expense") ? get("/finance/expense-categories") : Promise.resolve([])), []);
  const [f, setF] = useState(null);
  if (loading) return <Loading />;
  const decide = async (x, approve) => { try { await post(`/finance/expenses/${x.id}/decide`, { approve }); reload(); } catch (e) { toast(e.message, "err"); } };
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}><div className="note" style={{ flex: 1 }}>Expenses above ৳10,000 need approval from someone other than the person who recorded them.</div>
        {can("finance.expense") && <button className="btn pri" onClick={() => setF({ category_id: cats.data?.[0]?.id, description: "", amount_paisa: 0, paid_from: "Cash", expense_date: todayDhaka() })}>+ Record expense</button>}</div>
      <div className="card"><table className="t"><thead><tr><th>Date</th><th>Head</th><th>Description</th><th>Paid from</th><th>By</th><th>Status</th><th className="r">Amount</th><th /></tr></thead><tbody>
        {data.map((x) => <tr key={x.id}><td className="small">{dateShort(x.expense_date + "T06:00:00Z")}</td><td>{x.category}</td><td>{x.description}</td><td>{x.paid_from}</td><td className="small">{x.submitted_by}</td><td><Status s={x.status} /></td>
          <td className="r num">{tk0(x.amount_paisa)}</td>
          <td className="r">{x.status === "SUBMITTED" && can("finance.approve") && x.submitted_by_id !== me.user.id && <><button className="btn sm pri" onClick={() => decide(x, true)}>Approve</button> <button className="btn sm ghost" onClick={() => decide(x, false)}>Reject</button></>}</td></tr>)}
        {!data.length && <tr><td colSpan={8}><Empty title="No expenses this month" /></td></tr>}
      </tbody></table></div>
      {f && <Modal title="Record expense" onClose={() => setF(null)} footer={<button className="btn pri" onClick={async () => { try { const r = await post("/finance/expenses", f); toast(r.status === "APPROVED" ? "Expense recorded" : "Sent for approval"); setF(null); reload(); } catch (e) { toast(e.message, "err"); } }}>Save</button>}>
        <label className="field">Head<select value={f.category_id} onChange={(e) => setF({ ...f, category_id: e.target.value })}>{(cats.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="field">Description<input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="e.g. DESCO electricity bill" /></label>
        <label className="field">Amount (৳)<TakaInput value={f.amount_paisa} onChange={(v) => setF({ ...f, amount_paisa: v })} /></label>
        <label className="field">Paid from<select value={f.paid_from} onChange={(e) => setF({ ...f, paid_from: e.target.value })}>{["Cash", "Bank", "bKash", "Nagad", "Card", "Petty cash"].map((x) => <option key={x}>{x}</option>)}</select></label>
        <label className="field">Date<input type="date" value={f.expense_date} onChange={(e) => setF({ ...f, expense_date: e.target.value })} /></label>
      </Modal>}
    </>
  );
}

function Vat() {
  const toast = useToast();
  const [day, setDay] = useState(todayDhaka());
  const { data, loading } = useData(() => get(`/finance/vat-register?day=${day}`), [day]);
  const [inv, setInv] = useState(null);
  return (
    <>
      <div className="row w" style={{ marginBottom: 12 }}>
        <div className="warnbox" style={{ flex: 1 }}>Sample Mushak 6.2-style register. VAT rates and invoice format must be confirmed by your VAT adviser before claiming NBR compliance. Invoices are hash-chained so any edit is detectable.</div>
        <input type="date" className="inp" value={day} onChange={(e) => setDay(e.target.value)} />
        <button className="btn" onClick={async () => { const r = await get("/billing/verify-chain"); toast(r.ok ? `Hash chain intact · ${r.checked} invoices checked` : `Chain broken at ${r.broken_at}`, r.ok ? "ok" : "err"); }}>Verify invoice chain</button>
      </div>
      {loading ? <Loading /> : <>
        <div className="kpi-row section">
          <Kpi l="Invoices" v={data.totals.count} d="Gapless serial per branch" /><Kpi l="Taxable value" v={tk0(data.totals.taxable_paisa)} />
          <Kpi l="VAT" v={tk0(data.totals.vat_paisa)} /><Kpi l="Total collected" v={tk0(data.totals.total_paisa)} />
        </div>
        <div className="card"><table className="t"><thead><tr><th>Serial</th><th>Time</th><th>Type</th><th className="r">Taxable</th><th className="r">VAT</th><th className="r">SD</th><th className="r">Total</th><th>Hash</th></tr></thead><tbody>
          {data.rows.map((r) => <tr key={r.id}><td><a href="#" onClick={async (e) => { e.preventDefault(); setInv(await get(`/billing/invoices/${r.id}`)); }} className="num">{r.serial}</a></td><td className="num">{hhmm(r.time)}</td><td><Badge kind="n">{r.channel}</Badge></td>
            <td className="r num">{tk(r.taxable_paisa)}</td><td className="r num">{tk(r.vat_paisa)} <span className="small muted">({r.vat_rate_bp / 100}%)</span></td><td className="r num">৳0</td><td className="r num">{tk(r.total_paisa)}</td><td className="small muted num">{r.hash}</td></tr>)}
          {!data.rows.length && <tr><td colSpan={8}><Empty title="No invoices on this day" /></td></tr>}
        </tbody></table></div>
      </>}
      {inv && <Receipt inv={inv} onClose={() => setInv(null)} />}
    </>
  );
}
