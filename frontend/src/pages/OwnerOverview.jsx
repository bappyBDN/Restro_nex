import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useLang } from "../lib/i18n";
import { dateShort, dayLabel, hhmm, pct, tk0, todayDhaka } from "../lib/format";
import { get, post } from "../lib/api";
import { Badge, ErrorBox, Icon, PageHead, PageSkeleton, Thumb, useData, useDialog, useToast } from "../components/ui";
import { BarsChart, PaymentDonut, TrendChart } from "../components/charts";

/* Owner overview: approvals that need the owner, then how the business is doing.
   Operational exceptions (late food, unanswered tables) stay on the manager's overview.
   Uses only existing endpoints: /dashboard/overview, /finance/pl, /finance/expenses, /floor/reservations. */

const prevMonth = (m) => {
  const [y, mo] = m.split("-").map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
};

function Approvals({ t }) {
  const { can, me } = useAuth();
  const toast = useToast();
  const dlg = useDialog();
  const [busy, setBusy] = useState(null);
  const month = todayDhaka().slice(0, 7);
  const canApprove = can("finance.approve");
  const canRes = can("floor.view");
  // Expenses waiting for a second person; last month too, so nothing submitted on the 31st is missed.
  const exp = useData(() => (canApprove
    ? Promise.all([get(`/finance/expenses?month=${month}`), get(`/finance/expenses?month=${prevMonth(month)}`)]).then(([a, b]) => [...new Map([...a, ...b].map((x) => [x.id, x])).values()])
    : Promise.resolve([])), [], { poll: 60000 });
  const res = useData(() => (canRes ? get("/floor/reservations") : Promise.resolve({ reservations: [] })), [], { poll: 60000 });

  const expenses = (exp.data || []).filter((x) => x.status === "SUBMITTED" && x.submitted_by_id !== me.user.id);
  const requests = (res.data?.reservations || []).filter((r) => r.status === "REQUESTED");
  const total = expenses.length + requests.length;

  const decide = async (x, approve) => {
    if (!approve && !(await dlg.confirm({ title: t("reject"), body: t("reject_exp_q", { d: x.description, a: tk0(x.amount_paisa) }), okLabel: t("reject"), danger: true }))) return;
    setBusy(x.id);
    try { await post(`/finance/expenses/${x.id}/decide`, { approve }); toast(approve ? t("exp_approved") : t("exp_rejected")); await exp.reload(); }
    catch (e) { toast(e.message, "err"); } finally { setBusy(null); }
  };
  const confirmRes = async (r) => {
    setBusy(r.id);
    try { await post(`/floor/reservations/${r.id}/status`, { status: "CONFIRMED" }); toast(t("res_confirmed_t", { n: r.guest_name })); await res.reload(); }
    catch (e) { toast(e.message, "err"); } finally { setBusy(null); }
  };

  if (!canApprove && !canRes) return null;
  const loading = (exp.loading && !exp.data) || (res.loading && !res.data);
  return (
    <section className={`att-panel section ${total ? "has" : "clear"}`} aria-labelledby="appr-h" aria-busy={loading}>
      <div className="att-hd">
        <Icon k={total ? "alert" : "dash"} s={18} />
        <h2 id="appr-h">{t("needs_approval")}</h2>
        {total > 0 && <Badge kind="wa">{total}</Badge>}
      </div>
      {(exp.error || res.error) && <p className="att-clear err-t">{(exp.error || res.error).message}</p>}
      {loading ? <p className="att-clear">{t("loading")}</p> : total ? (
        <ul className="att-list">
          {expenses.map((x) => (
            <li key={x.id}>
              <Badge kind="in">{t("att_approve")}</Badge>
              <span className="att-text"><b className="num">{tk0(x.amount_paisa)}</b> · {x.description}
                <small className="muted"> · {x.category} · {x.submitted_by || "—"} · {dateShort(x.expense_date)}</small></span>
              <span className="att-act">
                <button type="button" className="btn sm" disabled={busy === x.id} onClick={() => decide(x, false)}>{t("reject")}</button>
                <button type="button" className="btn sm pri" disabled={busy === x.id} onClick={() => decide(x, true)}>{t("approve")}</button>
              </span>
            </li>
          ))}
          {requests.map((r) => (
            <li key={r.id}>
              <Badge kind="wa">{t("att_reservation")}</Badge>
              <span className="att-text"><b>{r.guest_name}</b> · {t("guests_n", { n: r.guests })}
                <small className="muted"> · {dateShort(r.reserved_for)} {hhmm(r.reserved_for)}{r.table ? ` · ${r.table.code}` : ""}</small></span>
              <span className="att-act">
                <Link className="btn sm" to="/app/floor">{t("go")}</Link>
                {can("floor.manage") && <button type="button" className="btn sm pri" disabled={busy === r.id} onClick={() => confirmRes(r)}>{t("confirm_res")}</button>}
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="att-clear">{t("nothing_to_approve")}</p>}
    </section>
  );
}

export default function OwnerOverview() {
  const { can, me } = useAuth();
  const { t } = useLang();
  const month = todayDhaka().slice(0, 7);
  const { data: d, error, loading, reload } = useData(() => get("/dashboard/overview"), [], { poll: 60000 });
  const pl = useData(() => (can("finance.view") ? get(`/finance/pl?month=${month}`) : Promise.resolve(null)), [], { poll: 120000 });
  if (loading) return <PageSkeleton />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;

  const k = d.kpis;
  const p = pl.data;
  const vs = k.vs_yesterday_pct;
  const series = d.last14.map((x) => ({ ...x, label: dayLabel(x.date) }));
  const hours = d.hourly.filter((h) => h.hour >= 10).map((h) => ({ ...h, label: h.hour > 12 ? `${h.hour - 12}p` : `${h.hour}${h.hour === 12 ? "p" : "a"}` }));
  const pp = d.pipeline;
  const done = pp.completed + pp.served, inProg = pp.new + pp.preparing, all = done + inProg + pp.cancelled;
  const ORD = [["done", done, "var(--ok)"], ["in_progress", inProg, "#d39a3a"], ["cancelled", pp.cancelled, "var(--err)"]];
  const flash = p?.daily_flash;
  const gp = k.gross_profit_paisa;

  return (
    <>
      <PageHead title={t("hello", { name: me.user.name.split(" ")[0] })} sub={t("owner_sub")}>
        {can("reports.sales") && <Link className="btn" to="/app/sales">{t("open_reports")}</Link>}
        {can("finance.view") && <Link className="btn pri" to="/app/finance">{t("finance")}</Link>}
      </PageHead>

      <Approvals t={t} />

      {/* today's money */}
      <section className="section" aria-label={t("today_business")}>
        <div className="stat-strip">
          <div className="stat"><span className="stat-l">{t("revenue_today")}</span><span className="stat-v num">{tk0(k.net_sales_paisa)}</span>
            <span className={`small ${!k.net_sales_paisa || vs === null ? "muted" : vs >= 0 ? "up" : "down"}`}>
              {!k.net_sales_paisa ? t("no_paid_yet") : vs === null ? t("net_of_vat") : t("vs_yday", { p: `${vs >= 0 ? "↑" : "↓"} ${pct(vs).replace("+", "").replace("-", "")}` })}</span></div>
          <div className="stat"><span className="stat-l">{t("gross_profit")}</span><span className={`stat-v num ${gp < 0 ? "down" : ""}`}>{tk0(gp)}</span>
            <span className="small muted">{k.net_sales_paisa ? t("food_cost_p", { p: k.food_cost_pct }) : "—"}</span></div>
          <div className="stat"><span className="stat-l">{t("profit_today")}</span>
            <span className={`stat-v num ${flash && flash.result_paisa < 0 ? "down" : ""}`}>{flash ? tk0(flash.result_paisa) : "—"}</span>
            <span className="small muted">{flash ? t("after_costs", { c: tk0(flash.fixed_accrued_paisa) }) : can("finance.view") ? t("loading") : t("no_access")}</span></div>
          <div className="stat"><span className="stat-l">{t("avg_bill")}</span><span className="stat-v num">{tk0(k.avg_ticket_paisa)}</span>
            <span className="small muted">{t("paid_bills_n", { n: k.invoices })}</span></div>
        </div>
      </section>

      {/* trend + today's orders */}
      <div className="owner-row section">
        <section className="card" aria-labelledby="trend-h">
          <div className="hd"><h3 id="trend-h">{t("rev_14")}</h3><div className="sp" /><span className="small muted">{t("avg7", { v: tk0(k.avg7_net_paisa) })}</span></div>
          <div className="bd"><TrendChart data={series} extra={(x) => `${x.orders} bills · ${x.weekday}`} /></div>
        </section>
        <section className="card" aria-labelledby="ord-h">
          <div className="hd"><h3 id="ord-h">{t("orders_today")}</h3><div className="sp" /><b className="num">{all}</b></div>
          <div className="bd">
            <div className="status-strip" style={{ marginBottom: 14 }} aria-hidden="true">
              {ORD.map(([key, v, c]) => v > 0 && <i key={key} style={{ width: `${(100 * v) / Math.max(1, all)}%`, background: c }} />)}
            </div>
            <ul className="ord-stats">
              {ORD.map(([key, v, c]) => (
                <li key={key}><i style={{ background: c }} /><span>{t(`os_${key}`)}</span><b className="num">{v}</b>
                  <small className="muted num">{all ? Math.round((100 * v) / all) : 0}%</small></li>
              ))}
            </ul>
            <p className="small muted" style={{ margin: "12px 0 0" }}>{t("os_unbilled", { v: tk0(k.unpaid_paisa) })}</p>
          </div>
        </section>
      </div>

      {/* month P&L + hour + payments */}
      <div className="grid g3 section owner-g3">
        <section className="card" aria-labelledby="pl-h">
          <div className="hd"><h3 id="pl-h">{t("month_pl")}</h3><div className="sp" />{can("finance.view") && <Link className="small" to="/app/finance">{t("details")}</Link>}</div>
          <div className="bd">
            {!p ? <div className="empty">{pl.loading ? t("loading") : pl.error ? pl.error.message : t("no_access")}</div> : (
              <dl className="pl-list">
                <div><dt>{t("revenue")}</dt><dd className="num">{tk0(p.revenue_paisa)}</dd></div>
                <div><dt>{t("food_cost")}</dt><dd className="num">−{tk0(p.cogs_paisa)}</dd></div>
                <div className="sub"><dt>{t("gross_profit")}</dt><dd className="num">{tk0(p.gross_profit_paisa)}</dd></div>
                <div><dt>{t("expenses")}</dt><dd className="num">−{tk0(p.total_expenses_paisa)}</dd></div>
                <div className={`total ${p.operating_result_paisa < 0 ? "loss" : "profit"}`}><dt>{p.operating_result_paisa < 0 ? t("loss") : t("profit")}</dt>
                  <dd className="num">{tk0(p.operating_result_paisa)}</dd></div>
              </dl>
            )}
          </div>
        </section>
        <section className="card" aria-labelledby="hr-h">
          <div className="hd"><h3 id="hr-h">{t("by_hour")}</h3></div>
          <div className="bd"><BarsChart data={hours} x="label" y="net_paisa" extra={(x) => `${x.orders} bills`} /></div>
        </section>
        <section className="card" aria-labelledby="pay-h">
          <div className="hd"><h3 id="pay-h">{t("payments_today")}</h3></div>
          <div className="bd"><PaymentDonut data={d.payments || []} /></div>
        </section>
      </div>

      {/* details: what sells, and what doesn't */}
      <div className="grid g2 section owner-sellers">
      <section className="card" aria-labelledby="top-h">
        <div className="hd"><h3 id="top-h">{t("best_sellers_today")}</h3><div className="sp" />{can("reports.sales") && <Link className="small" to="/app/sales">{t("open_reports")}</Link>}</div>
        <div className="bd" style={{ paddingTop: 4, paddingBottom: 4 }}>
          {d.top_items.map((it, i) => (
            <div key={it.menu_item_id} className="list-row">
              <span className="rank num">{i + 1}</span>
              <Thumb src={it.image_url} w={160} className="r" style={{ width: 40, height: 40 }} />
              <div className="sp"><div style={{ fontWeight: 500 }}>{it.name}</div><div className="small muted">{t("sold_n", { n: it.qty })}</div></div>
              <span className="num">{tk0(it.revenue_paisa)}</span>
            </div>
          ))}
          {!d.top_items.length && <div className="empty"><b>{t("no_sales_today")}</b></div>}
        </div>
      </section>
      {d.bottom_items_7d && (
        <section className="card" aria-labelledby="low-h">
          <div className="hd"><h3 id="low-h">{t("least_sellers_7d")}</h3></div>
          <div className="bd" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {d.bottom_items_7d.map((it, i) => (
              <div key={it.menu_item_id} className="list-row">
                <span className="rank num">{i + 1}</span>
                <Thumb src={it.image_url} w={160} className="r" style={{ width: 40, height: 40 }} />
                <div className="sp"><div style={{ fontWeight: 500 }}>{it.name}</div>
                  <div className={`small ${it.qty === 0 ? "down" : "muted"}`}>{it.qty === 0 ? t("not_sold_7d") : t("sold_n", { n: it.qty })}{!it.is_available ? ` · ${t("sold_out")}` : ""}</div></div>
                <span className="num">{tk0(it.revenue_paisa)}</span>
              </div>
            ))}
            {!d.bottom_items_7d.length && <div className="empty">{t("no_sales_today")}</div>}
          </div>
        </section>
      )}
      </div>
    </>
  );
}
