import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { dayLabel, hhmm, pct, since, tk0 } from "../lib/format";
import { Badge, ErrorBox, Kpi, Loading, PageHead, Status, Thumb, useData } from "../components/ui";
import { BarsChart, TrendChart } from "../components/charts";
import { get } from "../lib/api";

const ATT = { escalated: ["da", "Escalated", "/app/waiter"], late: ["wa", "Late", "/app/kitchen"], low_stock: ["wa", "Low stock", "/app/inventory"],
  approve: ["in", "Approval", "/app/finance"] };
const PIPE = [["new", "New", "var(--info)"], ["preparing", "Preparing", "#d39a3a"], ["served", "Served, unpaid", "var(--brand)"], ["completed", "Completed", "var(--ink-400)"], ["cancelled", "Cancelled", "var(--err)"]];
const CHANNEL = { POS: "Dine-in", QR: "QR", TAKEAWAY: "Takeaway", DELIVERY: "Delivery" };

export default function Dashboard() {
  const { can } = useAuth();
  const { data: d, error, loading } = useData(() => get("/dashboard/overview"), [], { poll: 30000 });
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const k = d.kpis;
  const series = d.last14.map((x) => ({ ...x, label: dayLabel(x.date) }));
  const hours = d.hourly.filter((h) => h.hour >= 10).map((h) => ({ ...h, label: h.hour > 12 ? `${h.hour - 12}p` : `${h.hour}${h.hour === 12 ? "p" : "a"}` }));
  const pipeTotal = PIPE.reduce((a, [key]) => a + d.pipeline[key], 0);
  const vs = k.vs_yesterday_pct;

  return (
    <>
      <PageHead title="Overview" sub={`${new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Dhaka" })} · refreshes every 30 seconds`}>
        {can("reports.sales") && <Link className="btn" to="/app/sales">View analytics</Link>}
        {can("pos.use") && <Link className="btn pri" to="/app/pos">New order</Link>}
      </PageHead>

      <div className="kpi-row section" style={{ "--n": 5 }}>
        <Kpi l="Today's revenue" v={tk0(k.net_sales_paisa)} d={!k.net_sales_paisa ? "No paid bills yet today" : vs === null ? "Net of VAT" : `${vs >= 0 ? "↑" : "↓"} ${pct(vs).replace("+", "")} vs yesterday, same time`} cls={!k.net_sales_paisa || vs === null ? "" : vs >= 0 ? "up" : "down"} />
        <Kpi l="Orders today" v={k.orders_today} d={`${k.invoices} paid bills`} />
        <Kpi l="Average order value" v={tk0(k.avg_ticket_paisa)} d="Per paid bill, incl. VAT" />
        <Kpi l="Pending orders" v={k.pending_orders} d={`${k.open_tables} of ${k.total_tables} tables occupied`} cls={k.pending_orders > 10 ? "down" : ""} />
        <Kpi l="Completed orders" v={k.completed_orders} d={k.net_sales_paisa ? `Food cost ${k.food_cost_pct}% of revenue` : "Served or paid today"} />
      </div>

      <div className="grid g3 section">
        <div className="card span2">
          <div className="hd"><h3>Revenue · last 14 days</h3><div className="sp" /><span className="small muted">7-day average {tk0(k.avg7_net_paisa)}</span></div>
          <div className="bd"><TrendChart data={series} extra={(p) => `${p.orders} bills · ${p.weekday}`} /></div>
        </div>
        <div className="card">
          <div className="hd"><h3>Order status · today</h3><div className="sp" /><span className="small muted num">{pipeTotal} orders</span></div>
          <div className="bd">
            <div className="status-strip" style={{ marginBottom: 16 }}>
              {PIPE.map(([key, , c]) => d.pipeline[key] > 0 && <i key={key} style={{ width: `${(100 * d.pipeline[key]) / Math.max(1, pipeTotal)}%`, background: c }} />)}
            </div>
            {PIPE.map(([key, l, c]) => (
              <div key={key} className="list-row" style={{ minHeight: 36, padding: "6px 0" }}>
                <i style={{ width: 8, height: 8, borderRadius: 2, background: c, display: "inline-block" }} />
                <span className="sp">{l}</span><b className="num" style={{ fontWeight: 600 }}>{d.pipeline[key]}</b>
              </div>
            ))}
            <div className="list-row" style={{ minHeight: 36, padding: "6px 0" }}><span className="sp muted">Not yet billed</span><span className="num">{tk0(k.unpaid_paisa)}</span></div>
          </div>
        </div>
      </div>

      <div className="grid g3 section">
        <div className="card span2">
          <div className="hd"><h3>Recent orders</h3><div className="sp" />{can("orders.view") && <Link className="small" to="/app/orders">All orders</Link>}</div>
          <div className="table-wrap"><table className="t">
            <thead><tr><th>Order</th><th>Customer / table</th><th>Type</th><th>Status</th><th>Time</th><th className="r">Amount</th></tr></thead>
            <tbody>
              {d.recent_orders.map((o) => (
                <tr key={o.id}>
                  <td className="num strong">{o.public_no.slice(-9)}</td>
                  <td>{o.customer || (o.table ? `Table ${o.table}` : "Walk-in")}{o.customer && o.table && <span className="muted"> · {o.table}</span>}</td>
                  <td className="muted">{CHANNEL[o.channel]}</td>
                  <td><Status s={o.status} /></td>
                  <td className="muted num">{hhmm(o.created_at)}</td>
                  <td className="r num">{tk0(o.total_paisa)}</td>
                </tr>
              ))}
              {!d.recent_orders.length && <tr><td colSpan={6}><div className="empty"><b>No orders yet</b>New orders from the POS and table QR codes appear here.</div></td></tr>}
            </tbody>
          </table></div>
        </div>
        <div className="card">
          <div className="hd"><h3>Popular today</h3></div>
          <div className="bd" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {d.top_items.map((t, i) => (
              <div key={t.menu_item_id} className="list-row">
                <Thumb src={t.image_url} w={160} className="r" style={{ width: 40, height: 40 }} />
                <div className="sp"><div style={{ fontWeight: 500 }}>{t.name}</div><div className="small muted">{t.qty} sold</div></div>
                <span className="num">{tk0(t.revenue_paisa)}</span>
              </div>
            ))}
            {!d.top_items.length && <div className="empty"><b>No sales yet today</b>Best sellers show after the first paid bill.</div>}
          </div>
        </div>
      </div>

      <div className="grid g3">
        <div className="card">
          <div className="hd"><h3>Needs attention</h3><div className="sp" />{d.attention.length > 0 && <Badge kind="da">{d.attention.length}</Badge>}</div>
          <div className="bd" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {d.attention.map((a, i) => (
              <div className="list-row" key={i}>
                <Badge kind={ATT[a.kind][0]}>{ATT[a.kind][1]}</Badge><div className="sp small" style={{ fontSize: 13 }}>{a.text}</div>
                <Link className="btn sm ghost" to={ATT[a.kind][2]}>Open</Link>
              </div>
            ))}
            {!d.attention.length && <div className="empty"><b>All clear</b>No escalations, late dishes or low stock.</div>}
          </div>
        </div>
        <div className="card">
          <div className="hd"><h3>Sales by hour · today</h3></div>
          <div className="bd"><BarsChart data={hours} x="label" y="net_paisa" extra={(p) => `${p.orders} bills`} /></div>
        </div>
        <div className="card">
          <div className="hd"><h3>Activity</h3></div>
          <div className="bd activity" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {d.activity.map((a, i) => (
              <div key={i} className="list-row">
                <span className="when num">{since(a.at)}</span>
                <div className="sp"><div style={{ fontSize: 13 }}>{a.summary}</div><div className="small muted">{a.actor}</div></div>
              </div>
            ))}
            {!d.activity.length && <div className="empty">No activity yet.</div>}
          </div>
        </div>
      </div>
    </>
  );
}
