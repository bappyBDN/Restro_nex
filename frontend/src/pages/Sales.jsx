import { useMemo, useState } from "react";
import { get } from "../lib/api";
import { dateShort, dayLabel, pct, tk0, todayDhaka } from "../lib/format";
import { Disclosure, ErrorBox, Kpi, PageHead, PageSkeleton, Thumb, useData, useToast } from "../components/ui";
import ZReport from "../components/ZReport";
import { useLang } from "../lib/i18n";
import { BarsChart, PaymentDonut, RankBars, TrendChart } from "../components/charts";

const PERIODS = [["7d", "Last 7 days"], ["30d", "Last 30 days"], ["month", "This month"], ["last_month", "Last month"], ["90d", "Last 90 days"]];
const delta = (v) => (v === null || v === undefined ? "No earlier data" : `${v >= 0 ? "↑" : "↓"} ${pct(v).replace("+", "")} vs previous period`);

function bucket(daily, mode) {
  if (mode === "day") return daily.map((d) => ({ ...d, label: dayLabel(d.date) }));
  const out = new Map();
  daily.forEach((d) => {
    const dt = new Date(d.date + "T00:00:00");
    let key, label;
    if (mode === "week") { // weeks start on Saturday in Bangladesh
      const off = (dt.getDay() + 1) % 7;
      const s = new Date(dt); s.setDate(dt.getDate() - off);
      key = s.toISOString().slice(0, 10); label = `Wk ${s.getDate()}/${s.getMonth() + 1}`;
    } else { key = d.date.slice(0, 7); label = dt.toLocaleDateString("en-GB", { month: "short", year: "2-digit" }); }
    const r = out.get(key) || { label, net_paisa: 0, orders: 0, days: 0 };
    r.net_paisa += d.net_paisa; r.orders += d.orders; r.days += 1;
    out.set(key, r);
  });
  return [...out.values()];
}

export default function Sales() {
  const [period, setPeriod] = useState("30d");
  const [gran, setGran] = useState("day");
  const [z, setZ] = useState(null);
  const { t } = useLang();
  const toast = useToast();
  const url = period === "90d"
    ? (() => { const e = todayDhaka(); const s = new Date(e); s.setDate(s.getDate() - 89); return `/dashboard/sales?period=custom&start=${s.toISOString().slice(0, 10)}&end=${e}`; })()
    : `/dashboard/sales?period=${period}`;
  const { data: d, error, loading } = useData(() => get(url), [period]);
  const series = useMemo(() => (d ? bucket(d.daily, gran) : []), [d, gran]);
  const aov = useMemo(() => series.filter((s) => s.orders > 0).map((s) => ({ ...s, aov_paisa: Math.round(s.net_paisa / s.orders) })), [series]);

  return (
    <>
      <PageHead title={t("sales")} sub={t("sales_sub")}>
        <select className="inp" aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value)}>{PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <button className="btn" onClick={async () => { try { setZ(await get("/reports/z")); } catch (e) { toast(e.message, "err"); } }}>{t("z_report")}</button>
      </PageHead>
      {loading && !d ? <PageSkeleton /> : error ? <ErrorBox error={error} /> : <>
        <div className="small muted" style={{ marginTop: -12, marginBottom: 16 }}>{dateShort(d.period.start + "T06:00:00Z")} – {dateShort(d.period.end + "T06:00:00Z")} · {d.period.days} days</div>
        <div className="kpi-row section" style={{ "--n": 5 }}>
          <Kpi l="Net revenue" v={tk0(d.kpis.net_paisa)} d={delta(d.kpis.change.net)} cls={d.kpis.change.net >= 0 ? "up" : "down"} />
          <Kpi l="Orders" v={d.kpis.invoices.toLocaleString("en-IN")} d={delta(d.kpis.change.invoices)} cls={d.kpis.change.invoices >= 0 ? "up" : "down"} />
          <Kpi l="Average order value" v={tk0(d.kpis.avg_ticket_paisa)} d="Incl. VAT, per paid bill" />
          <Kpi l="Gross profit" v={tk0(d.kpis.gross_profit_paisa)} d={`Food cost ${d.kpis.food_cost_pct}% of revenue`} />
          <Kpi l="Daily average" v={tk0(d.kpis.avg_daily_net_paisa)} d={d.kpis.best_day ? `Best: ${dayLabel(d.kpis.best_day.date)} · ${tk0(d.kpis.best_day.net_paisa)}` : ""} />
        </div>

        <div className="card section">
          <div className="hd"><h3>Revenue</h3><div className="sp" />
            <div className="seg">{[["day", "Daily"], ["week", "Weekly"], ["month", "Monthly"]].map(([k, l]) => <button key={k} className={gran === k ? "on" : ""} onClick={() => setGran(k)}>{l}</button>)}</div></div>
          <div className="bd">{gran === "day"
            ? <TrendChart data={series} name="net revenue" extra={(p) => `${p.orders} orders · ${p.weekday}`} height={280} />
            : <BarsChart data={series} x="label" y="net_paisa" name="net revenue" height={280} highlight={false} extra={(p) => `${p.orders} orders over ${p.days} days`} />}</div>
        </div>

        <Disclosure title={t("more_charts")} className="section">
        <div className="grid g2 section">
          <div className="card"><div className="hd"><h3>Order volume</h3><div className="sp" /><span className="small muted">Paid bills per {gran}</span></div>
            <div className="bd"><BarsChart data={series} x="label" y="orders" name="orders" fmt={(v) => v.toLocaleString("en-IN")} tickFmt={(v) => v} highlight={false} /></div></div>
          <div className="card"><div className="hd"><h3>Average order value</h3><div className="sp" /><span className="small muted">Net revenue ÷ orders</span></div>
            <div className="bd"><TrendChart data={aov} y="aov_paisa" name="per order" height={220} tickFmt={tk0} /></div></div>
        </div>

        <div className="grid g2 section">
          <div className="card"><div className="hd"><h3>Busiest hours</h3><div className="sp" /><span className="small muted">Plan staffing around the peak</span></div>
            <div className="bd"><BarsChart data={d.hourly.filter((h) => h.hour >= 10).map((h) => ({ ...h, label: h.hour > 12 ? `${h.hour - 12}pm` : `${h.hour}${h.hour === 12 ? "pm" : "am"}` }))} x="label" y="net_paisa" extra={(p) => `${p.orders} orders`} /></div></div>
          <div className="card"><div className="hd"><h3>Average by weekday</h3><div className="sp" /><span className="small muted">Week starts Saturday</span></div>
            <div className="bd"><BarsChart data={d.weekday} x="weekday" y="avg_net_paisa" name="average revenue" /></div></div>
        </div>

        <div className="grid g3 section">
          <div className="card"><div className="hd"><h3>Categories</h3></div><div className="bd"><RankBars rows={d.categories} labelKey="category" valueKey="revenue_paisa" sub={(r) => `${r.qty} sold`} /></div></div>
          <div className="card"><div className="hd"><h3>Payment methods</h3></div><div className="bd"><PaymentDonut data={d.payments} /></div></div>
          <div className="card"><div className="hd"><h3>Order types</h3></div><div className="bd"><RankBars rows={d.channels} labelKey="channel" valueKey="net_paisa" sub={(r) => `${r.orders} orders`} /></div></div>
        </div>
        </Disclosure>

        <div className="card">
          <div className="hd"><h3>Best-selling dishes</h3></div>
          <div className="table-wrap"><table className="t">
            <thead><tr><th style={{ width: 40 }}>#</th><th>Dish</th><th className="r">Sold</th><th className="r">Revenue</th><th className="r">Share of sales</th></tr></thead>
            <tbody>{d.top_items.map((t, i) => (
              <tr key={t.menu_item_id}><td className="muted num">{i + 1}</td>
                <td><div className="row" style={{ gap: 10 }}><Thumb src={t.image_url} w={160} className="r" style={{ width: 32, height: 32 }} /><span style={{ fontWeight: 500 }}>{t.name}</span></div></td>
                <td className="r num">{t.qty.toLocaleString("en-IN")}</td><td className="r num">{tk0(t.revenue_paisa)}</td>
                <td className="r num">{d.kpis.gross_paisa ? ((100 * t.revenue_paisa) / d.kpis.gross_paisa).toFixed(1) : 0}%</td></tr>))}
              {!d.top_items.length && <tr><td colSpan={5}><div className="empty">No sales in this period.</div></td></tr>}
            </tbody></table></div>
        </div>

        {d.bottom_items && (
          <div className="card section">
            <div className="hd"><h3>{t("least_sellers")}</h3><div className="sp" /><span className="small muted">{t("least_hint")}</span></div>
            <div className="table-wrap"><table className="t">
              <thead><tr><th style={{ width: 40 }}>#</th><th>Dish</th><th className="r">Sold</th><th className="r">Revenue</th></tr></thead>
              <tbody>{d.bottom_items.map((x, i) => (
                <tr key={x.menu_item_id}><td className="muted num">{i + 1}</td>
                  <td><div className="row" style={{ gap: 10 }}><Thumb src={x.image_url} w={160} className="r" style={{ width: 32, height: 32 }} /><span style={{ fontWeight: 500 }}>{x.name}</span>
                    {!x.is_available && <span className="badge b-da">{t("sold_out")}</span>}</div></td>
                  <td className={`r num ${x.qty === 0 ? "down" : ""}`}>{x.qty.toLocaleString("en-IN")}</td><td className="r num">{tk0(x.revenue_paisa)}</td></tr>))}
              </tbody></table></div>
          </div>
        )}
      </>}
      {z && <ZReport z={z} onClose={() => setZ(null)} />}
    </>
  );
}
