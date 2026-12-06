import { useEffect, useRef, useState } from "react";
import { get, patch, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useLang } from "../lib/i18n";
import { mmss } from "../lib/format";
import { useShell } from "../components/Layout";
import { useAlertPrefs, useRealtime } from "../lib/realtime";
import { playAlert } from "../lib/alertSound";
import { soundOn } from "../components/TaskAlerts";
import { Badge, ErrorBox, Icon, Loading, Modal, PageHead, PageSkeleton, Switch, Thumb, useData, useNow, useToast } from "../components/ui";

// lane colours are the app's status codes: new = info blue, preparing = amber, ready = ok green
const LANES = [["new", "lane_new", "kds_hint_new"], ["preparing", "lane_preparing", "kds_hint_preparing"], ["ready", "lane_ready", "kds_hint_ready"]];
const EMPTY = { new: "no_new", preparing: "no_cooking", ready: "no_ready" };

export default function Kitchen() {
  const { can } = useAuth();
  const { t, lang, setLang } = useLang();
  const { focus, setFocus } = useShell();
  const toast = useToast();
  const now = useNow(1000);
  const [station, setStation] = useState("");
  const [avail, setAvail] = useState(false);
  const [busy, setBusy] = useState(null);
  const { data, error, loading, reload } = useData(() => get(`/kitchen${station ? `?station_id=${station}` : ""}`), [station], { poll: 4000 });
  const prefs = useAlertPrefs();
  const alerted = useRef(null); // order ids already announced (real-time or poll), seeded on first load

  const ring = (label) => {
    if (prefs && prefs.kitchen === false) return;
    toast(label, "warn");
    if (soundOn()) playAlert("kitchen");
  };
  // instant: the server pushes every new order; refresh the board and ring the kitchen bell
  useRealtime("order.new", (m) => {
    const o = m.order;
    if (alerted.current) alerted.current.add(String(o.id));
    reload();
    const where = o.table ? t("table_n", { t: o.table }) : o.guest_label || t(`ch_${o.channel}`);
    ring(`${t("kds_new_order")} · ${where} · #${String(o.public_no).slice(-4)}`);
  });
  // fallback: if the socket was down, the 4-second poll still spots new tickets and rings once
  useEffect(() => {
    const tickets = data?.tickets;
    if (!tickets) return;
    const ids = tickets.map((tk) => String(tk.order_id));
    if (alerted.current === null) { alerted.current = new Set(ids); return; }
    const fresh = tickets.filter((tk) => tk.lane === "new" && !alerted.current.has(String(tk.order_id)));
    ids.forEach((id) => alerted.current.add(id));
    if (fresh.length) {
      const tk = fresh[0];
      ring(`${t("kds_new_order")} · ${tk.table ? t("table_n", { t: tk.table }) : tk.guest_label || t(`ch_${tk.channel}`)}${fresh.length > 1 ? ` +${fresh.length - 1}` : ""}`);
    }
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = async (tk, items, to) => {
    setBusy(tk.order_id);
    try {
      for (const i of items) await post(`/orders/${tk.order_id}/items/${i.id}/transition`, { to });
      await reload();
    } catch (e) { toast(e.message, "err"); } finally { setBusy(null); }
  };
  if (loading && !data) return <PageSkeleton />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const tickets = data.tickets || [];
  const isLate = (tk) => tk.due_at && tk.lane !== "ready" && new Date(tk.due_at).getTime() < now;
  const lateN = tickets.filter(isLate).length;
  // "all day": what still has to be cooked, summed across open tickets
  const todo = {};
  tickets.forEach((tk) => tk.items.forEach((i) => { if (i.status === "PLACED" || i.status === "PREPARING") todo[i.name] = (todo[i.name] || 0) + i.qty; }));
  const allDay = Object.entries(todo).sort((a, b) => b[1] - a[1]);
  // phones/tablets show one lane at a time: the count pills jump to their lane
  const jumpTo = (key) => document.getElementById(`lane-${key}`)?.scrollIntoView({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest", inline: "start" });

  const ticket = (tk) => {
    const age = now - new Date(tk.placed_at).getTime();
    const due = tk.due_at ? new Date(tk.due_at).getTime() - now : null;
    const late = due !== null && due < 0 && tk.lane !== "ready";
    const warn = due !== null && due >= 0 && due < 120000 && tk.lane !== "ready";
    const placed = tk.items.filter((i) => i.status === "PLACED");
    const cooking = tk.items.filter((i) => i.status === "PREPARING");
    const isPickup = !tk.table;
    return (
      <article key={tk.order_id} className={`ticket ${tk.lane} ${late ? "late" : ""}`} aria-label={`${tk.table ? t("table_n", { t: tk.table }) : tk.guest_label || t(`ch_${tk.channel}`)} #${tk.public_no.slice(-4)}`}>
        <div className="ticket-hd">
          <span className="where">{tk.table ? t("table_n", { t: tk.table }) : tk.guest_label || t(`ch_${tk.channel}`)}</span>
          <span className="no num">#{tk.public_no.slice(-4)}</span>
          <span className={`age ${late ? "late" : warn ? "warn" : ""}`} title={t("kds_waiting")}><Icon k="clock" s={14} />{mmss(age)}</span>
        </div>
        <div className="ticket-meta">
          <Badge kind="n">{t(`ch_${tk.channel}`)}</Badge>
          {late && <Badge kind="da">{t("late_by", { t: mmss(-due) })}</Badge>}
          {warn && <Badge kind="wa">{t("due_in", { t: mmss(due) })}</Badge>}
        </div>
        {tk.note && <div className="ticket-item" style={{ borderTop: "1px solid var(--line-soft)" }}><div className="note">{t("order_note")}: {tk.note}</div></div>}
        <div className="ticket-items">
          {tk.items.map((i) => (
            <div key={i.id} className={`ticket-item ${tk.lane === "preparing" && i.status === "READY" ? "done" : ""}`}>
              <span className="q num">{i.qty}×</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="nm">{i.name}</div>
                {i.detail && <div className="mods">{i.detail}</div>}
                {i.note && <div className="note">{t("note")}: {i.note}</div>}
              </div>
              {tk.lane === "preparing" && i.status === "PREPARING" && (
                <button type="button" className="btn item-ready" disabled={busy === tk.order_id} onClick={() => move(tk, [i], "READY")}><Icon k="check" s={16} />{t("ready")}</button>
              )}
              {tk.lane === "preparing" && i.status === "READY" && <Badge kind="ok">{t("ready")}</Badge>}
              {tk.lane === "ready" && i.runner && <span className="small muted">{i.runner}</span>}
            </div>
          ))}
        </div>
        <div className="ticket-ft">
          {tk.lane === "new" && <button type="button" className="btn kds-go go-new" disabled={busy === tk.order_id} onClick={() => move(tk, placed, "PREPARING")}>{t("start_cooking")}</button>}
          {tk.lane === "preparing" && <>
            {placed.length > 0 && <button type="button" className="btn" disabled={busy === tk.order_id} onClick={() => move(tk, placed, "PREPARING")}>{t("start_more", { n: placed.length })}</button>}
            <button type="button" className="btn kds-go go-preparing" disabled={busy === tk.order_id || !cooking.length} onClick={() => move(tk, cooking, "READY")}>{t("all_ready")}</button>
          </>}
          {tk.lane === "ready" && (isPickup
            ? <button type="button" className="btn kds-go go-ready" disabled={busy === tk.order_id} onClick={() => move(tk, tk.items, "COLLECTED")}>{t("handed")}</button>
            : <div className="small muted" style={{ flex: 1, padding: "10px 0" }}>{t("waiter_notified", { r: tk.items[0]?.runner ? ` · ${tk.items[0].runner}` : "" })}</div>)}
        </div>
      </article>
    );
  };

  const tools = (
    <>
      <div className="chips scroll-x kds-stations" role="group" aria-label="Stations">
        <button type="button" aria-pressed={!station} className={`chip ${!station ? "on" : ""}`} onClick={() => setStation("")}>{t("all_stations")}</button>
        {data.all_stations.map((s) => <button key={s.id} type="button" aria-pressed={station === s.id} className={`chip ${station === s.id ? "on" : ""}`} onClick={() => setStation(s.id)}>{s.name}</button>)}
      </div>
      {can("kitchen.86") && <button type="button" className="btn" onClick={() => setAvail(true)}>{t("sold_out_items")}</button>}
      <button type="button" className="btn ghost" aria-pressed={focus} onClick={() => setFocus(!focus)}><Icon k="focus" s={16} />{focus ? t("focus_off") : t("focus_on")}</button>
    </>
  );

  return (
    <>
      {focus ? (
        <div className="kds-top">
          <h1>{t("kitchen")}</h1>
          <span className="small muted">{t("kds_sub")}</span>
          <span className="sp" />
          {tools}
          <button type="button" className="lang-btn" onClick={() => setLang(lang === "en" ? "bn" : "en")}>{t("switch_lang")}</button>
        </div>
      ) : <PageHead title={t("kitchen")} sub={t("kds_sub")}>{tools}</PageHead>}
      <div className="kds-sum" role="status">
        {LANES.map(([key, l]) => (
          <button key={key} type="button" className={`kds-pill k-${key}`} aria-controls={`lane-${key}`} onClick={() => jumpTo(key)}><b className="num">{tickets.filter((x) => x.lane === key).length}</b>{t(l)}</button>
        ))}
        {lateN > 0 && <span className="kds-pill k-late"><b className="num">{lateN}</b>{t("kds_late")}</span>}
        {allDay.length > 0 && (
          <div className="kds-allday" aria-label={t("kds_all_day")}>
            <span className="small muted">{t("kds_all_day")}</span>
            {allDay.slice(0, 8).map(([n, q]) => <span key={n} className="ad"><b className="num">{q}×</b> {n}</span>)}
          </div>
        )}
      </div>
      <div className="kds-board">
        {LANES.map(([key, l, hint]) => {
          const list = tickets.filter((x) => x.lane === key);
          return (
            <section key={key} id={`lane-${key}`} className={`lane lane-${key}`} aria-label={t(l)}>
              <div className="lane-hd"><i className="marker" /><div className="lane-t"><h3>{t(l)}</h3><span className="small">{t(hint)}</span></div><span className="count num">{list.length}</span></div>
              <div className="lane-body">
                {list.map(ticket)}
                {!list.length && <div className="empty">{t(EMPTY[key])}</div>}
              </div>
            </section>
          );
        })}
      </div>
      {avail && <AvailabilityModal onClose={() => setAvail(false)} />}
    </>
  );
}

export function AvailabilityModal({ onClose }) {
  const toast = useToast();
  const { t, lang } = useLang();
  const [q, setQ] = useState("");
  const { data, reload } = useData(() => get("/menu"), []);
  const toggle = async (m, v) => {
    try {
      const r = await patch(`/menu/items/${m.id}/availability`, { is_available: v });
      toast(v ? `${m.name_en} is available again` : `${m.name_en} marked sold out${r.resolve_tasks ? ` · ${r.resolve_tasks} table(s) to inform` : ""}`, v ? "ok" : "warn");
      reload();
    } catch (e) { toast(e.message, "err"); }
  };
  const nm = (m) => (lang === "bn" && m.name_bn ? m.name_bn : m.name_en);
  const items = (data?.items || []).filter((m) => !q || `${m.name_en} ${m.name_bn || ""}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => Number(a.is_available) - Number(b.is_available));
  return (
    <Modal title={t("sold_out_items")} onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>{t("so_hint")}</p>
      <input className="inp search" type="search" style={{ width: "100%", marginBottom: 8 }} placeholder={t("search_menu")} aria-label={t("search_menu")} value={q} onChange={(e) => setQ(e.target.value)} />
      {!data ? <Loading /> : items.map((m) => (
        <div key={m.id} className="list-row">
          <Thumb src={m.image_url} w={160} className="r" style={{ width: 36, height: 36 }} />
          <span className="sp">{nm(m)}</span>
          <span className={`small ${m.is_available ? "muted" : "down"}`} style={{ width: 80 }}>{m.is_available ? t("available") : t("sold_out")}</span>
          <Switch on={m.is_available} onChange={(v) => toggle(m, v)} title={nm(m)} />
        </div>))}
    </Modal>
  );
}
