import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { get, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useLang } from "../lib/i18n";
import { hhmm, mmss, tk0 } from "../lib/format";
import { Badge, Disclosure, ErrorBox, Icon, Modal, PageHead, PageSkeleton, Status, useData, useNow, useToast } from "../components/ui";
import PayModal from "../components/PayModal";
import { playAlert, unlockNow, useSoundSettings } from "../lib/alertSound";

const ACK = ["ASSIGNED", "REASSIGNED", "OPEN", "ESCALATED"];

export default function Waiter() {
  const { me, can } = useAuth();
  const { t } = useLang();
  const toast = useToast();
  const nav = useNavigate();
  const now = useNow(1000);
  const tasks = useData(() => get("/tasks"), [], { poll: 5000 });
  const floor = useData(() => get("/floor"), [], { poll: 10000 });
  const waiters = useData(() => (can("tasks.manage") ? get("/floor/waiters") : Promise.resolve([])), []);
  const [pay, setPay] = useState(null);
  const [reassign, setReassign] = useState(null);
  const [busy, setBusy] = useState(null);
  const [snd, setSnd] = useSoundSettings();
  const sound = snd.enabled;
  const toggleSound = async () => { const v = !sound; setSnd({ enabled: v }); if (v) { await unlockNow(); playAlert("service", { force: true }); } };

  const act = async (path, msg, body, id) => {
    setBusy(id || path);
    try {
      const r = await post(path, body);
      toast(r?.freed_table ? t("table_freed", { t: r.freed_table }) : msg);
      tasks.reload(); floor.reload();
    } catch (e) { toast(e.message, "err"); } finally { setBusy(null); }
  };
  if (tasks.loading) return <PageSkeleton />;
  if (tasks.error) return <ErrorBox error={tasks.error} onRetry={tasks.reload} />;
  const list = tasks.data.tasks;
  // every table with an open session in this branch (the API does not filter by waiter)
  const openTables = (floor.data?.tables || []).filter((x) => x.session);
  const label = (k) => (t(`tk_${k}`) !== `tk_${k}` ? t(`tk_${k}`) : k);

  const card = (x) => {
    const left = x.ack_deadline_at ? new Date(x.ack_deadline_at).getTime() - now : null;
    const needsAck = ACK.includes(x.state);
    return (
      <li key={x.id} className={`task ${x.state === "ESCALATED" ? "esc" : ""}`}>
        <div className="tt"><b>{label(x.type)}</b>{x.table && <Badge kind="n">{t("table_n", { t: x.table })}</Badge>}{x.repeat_count > 1 && <Badge kind="wa">×{x.repeat_count}</Badge>}<span style={{ flex: 1 }} /><Status s={x.state} /></div>
        {left !== null && ["ASSIGNED", "REASSIGNED", "OPEN"].includes(x.state) && (
          <div className={`task-timer timer ${left < 15000 ? "late" : left < 30000 ? "warn" : ""}`} role="timer">{left > 0 ? t("to_respond", { t: mmss(left) }) : t("overdue")}</div>
        )}
        {x.items.length > 0 && <div className="task-items">{x.items.map((i) => `${i.qty}× ${i.name}`).join(" · ")} <span className="muted">({x.order_no?.slice(-4)})</span></div>}
        {x.note && <div className="task-note"><span className="muted">{t("guest_says")}</span> “{x.note}”</div>}
        <div className="small muted task-meta">{x.assignee ? `→ ${x.assignee}` : t("unassigned")} · {hhmm(x.created_at)}</div>
        {x.history.length > 2 && <div className="small muted" style={{ marginBottom: 8 }}>{x.history.slice(-3).map((h) => `${hhmm(h.at)} ${h.type.toLowerCase()}${h.who ? " → " + h.who : ""}`).join(" · ")}</div>}
        <div className="row task-act">
          {needsAck
            ? <button type="button" className="btn pri lg" disabled={busy === x.id} onClick={() => act(`/tasks/${x.id}/ack`, t("acknowledge"), undefined, x.id)}>{t("acknowledge")}</button>
            : <button type="button" className="btn okb lg" disabled={busy === x.id} onClick={() => act(`/tasks/${x.id}/complete`, label(x.type), undefined, x.id)}>{t(`td_${x.type}`) !== `td_${x.type}` ? t(`td_${x.type}`) : "Done"}</button>}
          {x.type === "TAKE_ORDER" && x.table_id && can("pos.use") && <button type="button" className="btn lg" onClick={() => nav(`/app/pos?table=${x.table_id}`)}>{t("open_pos_for", { t: x.table })}</button>}
          {can("tasks.manage") && <button type="button" className="btn ghost" onClick={() => setReassign(x)}>{t("reassign")}</button>}
        </div>
      </li>
    );
  };

  return (
    <>
      <PageHead title={t("waiter")} sub={t("tasks_sub", { s: me.branch.task_ack_seconds || 60 })}>
        <span className="small muted">{t("refreshing_every", { s: 5 })}</span>
        <button type="button" className="btn ghost" aria-pressed={sound} onClick={toggleSound}><Icon k="bell" s={16} />{sound ? t("sound_on") : t("sound_off")}</button>
      </PageHead>
      <div className="waiter-grid">
        <section className="card" aria-labelledby="tasks-h">
          <div className="hd"><h3 id="tasks-h">{t("open_tasks")}</h3><span className="count-pill num">{list.length}</span></div>
          {list.length ? <ul className="task-list">{list.map(card)}</ul> : <div className="empty"><b>{t("nothing_to_do")}</b>{t("nothing_sub")}</div>}
        </section>
        <div className="col" style={{ gap: 16 }}>
          <section className="card" aria-labelledby="tables-h">
            <div className="hd"><h3 id="tables-h">{t("open_tables")}</h3><span className="count-pill num">{openTables.length}</span></div>
            <div className="bd" style={{ paddingTop: 4, paddingBottom: 4 }}>
              {openTables.map((x) => (
                <div key={x.id} className="list-row wrap-sm">
                  <span className="strong" style={{ width: 44 }}>{x.code}</span>
                  <span className="sp small muted">{x.status === "cleaning" ? t("tbl_cleaning") : x.status === "billing" ? t("tbl_billing") : x.session.pending_items ? t("pending_items", { n: x.session.pending_items }) : t(`tbl_${x.status}`)}</span>
                  <span className="num">{tk0(x.session.bill_total_paisa)}</span>
                  {can("pos.use") && <button type="button" className="btn sm ghost" onClick={() => nav(`/app/pos?table=${x.id}`)}>{t("order_btn")}</button>}
                  {can("billing.collect") && x.session.bill_total_paisa > 0 && !x.session.all_paid && <button type="button" className="btn sm" onClick={() => setPay(x)}>{t("bill_btn")}</button>}
                  {x.status === "cleaning" && (
                    <button type="button" className="btn sm okb" disabled={busy === `free-${x.id}`}
                      onClick={() => act(`/floor/sessions/${x.session.id}/close`, t("table_freed", { t: x.code }), {}, `free-${x.id}`)}>{t("mark_clean")}</button>
                  )}
                </div>))}
              {!openTables.length && <div className="empty">{t("no_open_tables")}</div>}
            </div>
          </section>
          <Disclosure title={t("recent_activity")}>
            <div className="activity">
              {tasks.data.recent_events.map((e, i) => <div key={i} className="list-row small"><span className="when num">{hhmm(e.at)}</span><span className="sp" style={{ fontSize: 13 }}>{e.type.charAt(0) + e.type.slice(1).toLowerCase().replace(/_/g, " ")}{e.who ? ` · ${e.who}` : ""}{e.note ? <div className="small muted">{e.note}</div> : null}</span></div>)}
              {!tasks.data.recent_events.length && <div className="small muted">{t("no_activity")}</div>}
            </div>
          </Disclosure>
        </div>
      </div>
      {pay && <PayModal target={{ table_session_id: pay.session.id }} title={`Bill · ${pay.code}`} onClose={() => setPay(null)} onDone={() => floor.reload()} />}
      {reassign && (
        <Modal title={t("reassign_title")} onClose={() => setReassign(null)}>
          <div className="col">
            <button type="button" className="btn" onClick={() => { act(`/tasks/${reassign.id}/reassign`, t("reassign"), {}); setReassign(null); }}>{t("least_busy")}</button>
            {(waiters.data || []).map((w) => <button key={w.id} type="button" className="btn ghost" onClick={() => { act(`/tasks/${reassign.id}/reassign`, `Assigned to ${w.name}`, { to_user_id: w.id }); setReassign(null); }}>{w.name}</button>)}
          </div>
        </Modal>
      )}
    </>
  );
}
