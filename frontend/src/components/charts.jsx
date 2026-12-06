import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { METHOD_LABEL, tk0, tkShort } from "../lib/format";

// One accent hue for single-series charts; neutrals for everything else. One y-axis per chart.
const C = { line: "#1f6b4e", fill: "#1f6b4e", bar: "#c9ddd2", barHi: "#1f6b4e", grid: "#f0eeea", axis: "#6f6b65" }; // axis text: 4.5:1+ on cards
const axis = { stroke: C.axis, fontSize: 11, tickLine: false, axisLine: false };

function Tip({ active, payload, label, fmt = tk0, extra, name }) {
  if (!active || !payload?.length) return null;
  const p = payload[0];
  return (
    <div className="rtip">
      <div className="tl">{label}</div>
      <div className="tv">{fmt(p.value)} <span className="muted" style={{ fontWeight: 400 }}>{name || p.name}</span></div>
      {extra && <div className="muted">{extra(p.payload)}</div>}
    </div>
  );
}

export function TrendChart({ data, x = "label", y = "net_paisa", name = "Net sales", height = 260, extra, fmt = tk0, tickFmt = tkShort }) {
  return (
    <div className="chart-wrap" style={{ height }}>
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={C.grid} vertical={false} />
          <XAxis dataKey={x} {...axis} minTickGap={20} tickMargin={8} />
          <YAxis {...axis} tickFormatter={tickFmt} width={56} />
          <Tooltip content={<Tip extra={extra} fmt={fmt} name={name} />} cursor={{ stroke: "#bdb8b0", strokeDasharray: "3 3" }} />
          <Area type="monotone" dataKey={y} name={name} stroke={C.line} strokeWidth={2} fill={C.fill} fillOpacity={0.06}
            dot={false} activeDot={{ r: 4, stroke: "#fff", strokeWidth: 2, fill: C.line }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function BarsChart({ data, x, y, name = "Net sales", height = 220, fmt = tk0, highlight = true, extra, tickFmt }) {
  const max = Math.max(...data.map((d) => d[y] || 0));
  return (
    <div className="chart-wrap" style={{ height }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="22%">
          <CartesianGrid stroke={C.grid} vertical={false} />
          <XAxis dataKey={x} {...axis} interval="preserveStartEnd" tickMargin={8} />
          <YAxis {...axis} tickFormatter={tickFmt || (fmt === tk0 ? tkShort : undefined)} width={56} allowDecimals={false} />
          <Tooltip content={<Tip fmt={fmt} extra={extra} name={name} />} cursor={{ fill: "#f7f6f3" }} />
          <Bar dataKey={y} name={name} radius={[3, 3, 0, 0]} maxBarSize={36}>
            {data.map((d, i) => <Cell key={i} fill={highlight && d[y] === max && max > 0 ? C.barHi : C.bar} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Horizontal share bars: label, bar, value and % on every row (no colour-only encoding). */
export function ShareBars({ rows, labelKey, valueKey, sub, fmt = tk0 }) {
  const total = rows.reduce((a, r) => a + r[valueKey], 0) || 1;
  const max = Math.max(...rows.map((r) => r[valueKey]), 1);
  if (!rows.length) return <div className="empty">No data for this period</div>;
  return (
    <div className="col" style={{ gap: 12 }}>
      {rows.map((r) => (
        <div key={r[labelKey]}>
          <div className="row small" style={{ gap: 8 }}>
            <span style={{ flex: 1, fontWeight: 500, fontSize: 13, color: "var(--ink-800)" }}>{r[labelKey]}</span>
            {sub && <span className="muted">{sub(r)}</span>}
            <span className="num" style={{ fontWeight: 500, fontSize: 13 }}>{fmt(r[valueKey])}</span>
            <span className="num muted" style={{ width: 40, textAlign: "right" }}>{Math.round((100 * r[valueKey]) / total)}%</span>
          </div>
          <div className="bar" style={{ marginTop: 6 }}><i className="brand" style={{ width: `${(100 * r[valueKey]) / max}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

export function PaymentDonut({ data }) {
  return <ShareBars rows={data.map((d) => ({ ...d, name: METHOD_LABEL[d.method] || d.method }))} labelKey="name" valueKey="amount_paisa" sub={(r) => `${r.count} bills`} />;
}

export function RankBars({ rows, valueKey, labelKey, sub }) {
  return <ShareBars rows={rows} valueKey={valueKey} labelKey={labelKey} sub={sub} />;
}
