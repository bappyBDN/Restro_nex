import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useLang } from "../lib/i18n";
import { dayLabel, hhmm, pct, since, tk0 } from "../lib/format";
import { Badge, Disclosure, ErrorBox, Icon, PageHead, PageSkeleton, Status, Thumb, useData } from "../components/ui";
import { BarsChart, TrendChart } from "../components/charts";
import { get } from "../lib/api";
import OwnerOverview from "./OwnerOverview";

// Where each attention item is resolved. Approvals open the Expenses tab directly.
const ATT = { escalated: ["da", "/app/waiter", "tasks.use"], late: ["wa", "/app/kitchen", "kitchen.use"],
  low_stock: ["wa", "/app/inventory", "inventory.view"], approve: ["in", "/app/finance?tab=exp", "finance.view"] };
const ATT_ORDER = { approve: 0, escalated: 1, late: 2, low_stock: 3 };
const PIPE = [["new", "pipe_new", "var(--info)"], ["preparing", "pipe_preparing", "#d39a3a"], ["served", "pipe_served", "var(--brand)"], ["completed", "pipe_completed", "var(--ink-400)"], ["cancelled", "pipe_cancelled", "var(--err)"]];
const QUICK = [["/app/pos", "pos", "new_order", ["pos.use"]], ["/app/floor", "floor", "nav_tables", ["floor.view"]], ["/app/kitchen", "kds", "kitchen", ["kitchen.use"]],
  ["/app/orders", "orders", "orders", ["orders.view"]], ["/app/sales", "rep", "nav_reports", ["reports.sales"]], ["/app/finance", "fin", "nav_finance", ["finance.view"]]];

// Owners get the business view; everyone else with dashboard access keeps the operations view.
export default function Dashboard() {
  const { me } = useAuth();
  return me.role.key === "owner" ? <OwnerOverview /> : <OpsOverview />;
}

function OpsOverview() {
  const { can, canAny, me } = useAuth();
  const { t } = useLang();
  const { data: d, error, loading, reload } = useData(() => get("/dashboard/overview"), [], { poll: 30000 });
  if (loading) return <PageSkeleton />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const k = d.kpis;
  const series = d.last14.map((x) => ({ ...x, label: dayLabel(x.date) }));
  const hours = d.hourly.filter((h) => h.hour >= 10).map((h) => ({ ...h, label: h.hour > 12 ? `${h.hour - 12}p` : `${h.hour}${h.hour === 12 ? "p" : "a"}` }));
  const pipeTotal = PIPE.reduce((a, [key]) => a + d.pipeline[key], 0);
  const vs = k.vs_yesterday_pct;
  const attention = [...d.attention].sort((a, b) => (ATT_ORDER[a.kind] ?? 9) - (ATT_ORDER[b.kind] ?? 9));
  const quick = QUICK.filter(([, , , p]) => canAny(...p));
  const tablePct = k.total_tables ? Math.round((100 * k.open_tables) / k.total_tables) : 0;

  return (
    <>
      <PageHead title={t("hello", { name: me.user.name.split(" ")[0] })} sub={t("dash_sub")}>
        {can("reports.sales") && <Link className="btn" to="/app/sales">{t("open_reports")}</Link>}
        {can("pos.use") && <Link className="btn pri" to="/app/pos">{t("new_order")}</Link>}
      </PageHead>

      {/* 1 · what needs a person right now */}
      <section className={`att-panel section ${attention.length ? "has" : "clear"}`} aria-labelledby="att-h">
        <div className="att-hd">
          <Icon k={attention.length ? "alert" : "dash"} s={18} />
          <h2 id="att-h">{t("attention")}</h2>
          {attention.length > 0 && <Badge kind="da">{attention.length}</Badge>}
        </div>
        {attention.length ? (
          <ul className="att-list">
            {attention.map((a, i) => {
              const [kind, to, perm] = ATT[a.kind] || ["n", null, null];
              return (
                <li key={i}>
                  <Badge kind={kind}>{t(`att_${a.kind}`)}</Badge>
                  <span className="att-text">{a.text}</span>
                  {to && can(perm) && <Link className="btn sm" to={to}>{t("go")}</Link>}
                </li>
              );
            })}
          </ul>
        ) : <p className="att-clear">{t("all_clear")}</p>}
      </section>

      {/* 2 · live counts */}
      <section className="section" aria-label={t("live_now")}>
        <div className="stat-strip">
          <div className="stat"><span className="stat-l">{t("pending_orders")}</span><span className={`stat-v num ${k.pending_orders > 10 ? "down" : ""}`}>{k.pending_orders}</span></div>
          <div className="stat"><span className="stat-l">{t("tables_busy")}</span><span className="stat-v num">{k.open_tables}<small> / {k.total_tables}</small></span>
            <span className="meter" aria-hidden="true"><i style={{ width: `${tablePct}%` }} /></span></div>
          <div className="stat"><span className="stat-l">{t("not_billed")}</span><span className="stat-v num">{tk0(k.unpaid_paisa)}</span></div>
          <div className="stat"><span className="stat-l">{t("orders_today")}</span><span className="stat-v num">{k.orders_today}</span></div>
        </div>
      </section>

      {/* 3 · today's sales + where to go */}
      <div className="dash-row section">
        <section className="card" aria-labelledby="sales-h">
          <div className="hd"><h3 id="sales-h">{t("todays_sales")}</h3></div>
          <div className="bd sales-tiles">
            <div><div className="stat-l">{t("revenue")}</div><div className="big-v num">{tk0(k.net_sales_paisa)}</div>
              <div className={`small ${!k.net_sales_paisa || vs === null ? "muted" : vs >= 0 ? "up" : "down"}`}>
                {!k.net_sales_paisa ? t("no_paid_yet") : vs === null ? "Net of VAT" : t("vs_yday", { p: `${vs >= 0 ? "↑" : "↓"} ${pct(vs).replace("+", "")}` })}</div></div>
            <div><div className="stat-l">{t("avg_bill")}</div><div className="mid-v num">{tk0(k.avg_ticket_paisa)}</div></div>
            <div><div className="stat-l">{t("paid_bills")}</div><div className="mid-v num">{k.invoices}</div></div>
          </div>
        </section>
        <section className="card" aria-labelledby="flow-h">
          <div className="hd"><h3 id="flow-h">{t("order_flow")}</h3><div className="sp" /><span className="small muted num">{pipeTotal}</span></div>
          <div className="bd">
            <div className="status-strip" style={{ marginBottom: 12 }}>
              {PIPE.map(([key, , c]) => d.pipeline[key] > 0 && <i key={key} style={{ width: `${(100 * d.pipeline[key]) / Math.max(1, pipeTotal)}%`, background: c }} />)}
            </div>
            <div className="pipe-grid">
              {PIPE.map(([key, l, c]) => (
                <div key={key} className="pipe-i"><i style={{ background: c }} /><span>{t(l)}</span><b className="num">{d.pipeline[key]}</b></div>
              ))}
            </div>
          </div>
        </section>
        {quick.length > 0 && (
          <nav className="card quick" aria-labelledby="quick-h">
            <div className="hd"><h3 id="quick-h">{t("quick_actions")}</h3></div>
            <div className="bd quick-grid">
              {quick.map(([to, i, l]) => <Link key={to} to={to} className="quick-a"><Icon k={i} s={18} /><span>{t(l)}</span></Link>)}
            </div>
          </nav>
        )}
      </div>

      {/* 4 · recent orders */}
      <section className="card section" aria-labelledby="recent-h">
        <div className="hd"><h3 id="recent-h">{t("recent_orders")}</h3><div className="sp" />{can("orders.view") && <Link className="small" to="/app/orders">{t("all_orders")}</Link>}</div>
        {d.recent_orders.length ? (
          <ul className="order-list">
            {d.recent_orders.slice(0, 6).map((o) => (
              <li key={o.id}>
                <span className="num strong ol-no">#{o.public_no.slice(-4)}</span>
                <span className="ol-who">{o.customer || (o.table ? t("table_n", { t: o.table }) : t("walk_in"))}<small className="muted"> · {t(`ch_${o.channel}`)}</small></span>
                <Status s={o.status} />
                <span className="muted num ol-time">{hhmm(o.created_at)}</span>
                <span className="num ol-amt">{tk0(o.total_paisa)}</span>
              </li>
            ))}
          </ul>
        ) : <div className="empty"><b>{t("no_orders_yet")}</b>{t("no_orders_sub")}</div>}
      </section>

      {/* 5 · analysis, on demand */}
      <Disclosure title={t("trends")} className="section">
        <div className="grid g2">
          <div className="card span2"><div className="hd"><h3>{t("rev_14")}</h3><div className="sp" /><span className="small muted">7-day avg {tk0(k.avg7_net_paisa)}</span></div>
            <div className="bd"><TrendChart data={series} extra={(p) => `${p.orders} bills · ${p.weekday}`} /></div></div>
          <div className="card"><div className="hd"><h3>{t("by_hour")}</h3></div><div className="bd"><BarsChart data={hours} x="label" y="net_paisa" extra={(p) => `${p.orders} bills`} /></div></div>
          <div className="card"><div className="hd"><h3>{t("popular_today")}</h3></div>
            <div className="bd" style={{ paddingTop: 4, paddingBottom: 4 }}>
              {d.top_items.map((it) => (
                <div key={it.menu_item_id} className="list-row">
                  <Thumb src={it.image_url} w={160} className="r" style={{ width: 40, height: 40 }} />
                  <div className="sp"><div style={{ fontWeight: 500 }}>{it.name}</div><div className="small muted">{t("sold_n", { n: it.qty })}</div></div>
                  <span className="num">{tk0(it.revenue_paisa)}</span>
                </div>
              ))}
              {!d.top_items.length && <div className="empty"><b>{t("no_sales_today")}</b></div>}
            </div></div>
          <div className="card span2"><div className="hd"><h3>{t("activity")}</h3></div>
            <div className="bd activity" style={{ paddingTop: 4, paddingBottom: 4 }}>
              {d.activity.map((a, i) => (
                <div key={i} className="list-row">
                  <span className="when num">{since(a.at)}</span>
                  <div className="sp"><div style={{ fontSize: 13 }}>{a.summary}</div><div className="small muted">{a.actor}</div></div>
                </div>
              ))}
              {!d.activity.length && <div className="empty">{t("no_activity")}</div>}
            </div></div>
        </div>
        {k.net_sales_paisa > 0 && <p className="small muted" style={{ margin: "12px 2px 0" }}>Food cost today: {k.food_cost_pct}% of revenue.</p>}
      </Disclosure>
    </>
  );
}
