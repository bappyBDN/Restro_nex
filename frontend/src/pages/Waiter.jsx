import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { get, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { hhmm, mmss, tk0 } from "../lib/format";
import { Badge, ErrorBox, Loading, Modal, PageHead, Status, useData, useNow, useToast } from "../components/ui";
import PayModal from "../components/PayModal";

const TYPE = { RUN_FOOD: "Serve food", CALL_WAITER: "Guest calling", BILL_REQUEST: "Bill requested", WATER: "Water requested", RESOLVE_86: "Item sold out" };
const DONE = { RUN_FOOD: "Delivered to table", BILL_REQUEST: "Bill taken to table", CALL_WAITER: "Done", WATER: "Done", RESOLVE_86: "Resolved with guest" };

export default function Waiter() {
  const { me, can } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const now = useNow(1000);
  const tasks = useData(() => get("/tasks"), [], { poll: 5000 });
  const floor = useData(() => get("/floor"), [], { poll: 10000 });
  const waiters = useData(() => (can("tasks.manage") ? get("/floor/waiters") : Promise.resolve([])), []);
  const [pay, setPay] = useState(null);
  const [reassign, setReassign] = useState(null);

  const act = async (path, msg, body) => {
    try { await post(path, body); toast(msg); tasks.reload(); floor.reload(); } catch (e) { toast(e.message, "err"); }
  };
  if (tasks.loading) return <Loading />;
  if (tasks.error) return <ErrorBox error={tasks.error} />;
  const list = tasks.data.tasks;
  const myTables = (floor.data?.tables || []).filter((t) => t.session);

  const card = (t) => {
    const left = t.ack_deadline_at ? new Date(t.ack_deadline_at).getTime() - now : null;
    return (
      <div key={t.id} className={`task ${t.state === "ESCALATED" ? "esc" : ""}`}>
        <div className="tt"><b>{TYPE[t.type] || t.type}</b>{t.table && <Badge kind="n">Table {t.table}</Badge>}{t.repeat_count > 1 && <Badge kind="wa">×{t.repeat_count}</Badge>}<span style={{ flex: 1 }} /><Status s={t.state} /></div>
        {t.items.length > 0 && <div className="small" style={{ margin: "6px 0" }}>{t.items.map((i) => `${i.qty}× ${i.name}`).join(" · ")} <span className="muted">({t.order_no?.slice(-4)})</span></div>}
        {t.note && <div className="small" style={{ margin: "6px 0", color: "var(--warn)" }}>{t.note}</div>}
        <div className="row small muted" style={{ margin: "6px 0 10px" }}>
          {t.assignee ? `→ ${t.assignee}` : "Unassigned"} · {hhmm(t.created_at)}
          {left !== null && ["ASSIGNED", "REASSIGNED", "OPEN"].includes(t.state) && <b className={`timer ${left < 15000 ? "late" : left < 30000 ? "warn" : ""}`}>{left > 0 ? `${mmss(left)} to respond` : "Overdue"}</b>}
        </div>
        {t.history.length > 2 && <div className="small muted" style={{ marginBottom: 8 }}>{t.history.slice(-3).map((h) => `${hhmm(h.at)} ${h.type.toLowerCase()}${h.who ? " → " + h.who : ""}`).join(" · ")}</div>}
        <div className="row">
          {["ASSIGNED", "REASSIGNED", "OPEN", "ESCALATED"].includes(t.state)
            ? <button className="btn pri" style={{ flex: 1 }} onClick={() => act(`/tasks/${t.id}/ack`, "Acknowledged")}>Acknowledge</button>
            : <button className="btn okb" style={{ flex: 1 }} onClick={() => act(`/tasks/${t.id}/complete`, "Done")}>{DONE[t.type]}</button>}
          {can("tasks.manage") && <button className="btn ghost sm" onClick={() => setReassign(t)}>Reassign</button>}
        </div>
      </div>
    );
  };

  return (
    <>
      <PageHead title="Service tasks" sub={`Acknowledge each task within ${me.branch.task_ack_seconds || 60} seconds, or it moves to another waiter and then to the manager.`}>
        <span className="small muted">Refreshes every 5 seconds</span>
      </PageHead>
      <div className="grid g3">
        <div className="span2">
          <div className="card">
            <div className="hd"><h3>Open tasks</h3><span className="muted num">{list.length}</span></div>
            <div style={{ padding: "4px 0" }}>
              {list.length ? list.map(card) : <div className="empty"><b>Nothing to do right now</b>Food that is ready and guest requests will appear here.</div>}
            </div>
          </div>
        </div>
        <div className="col" style={{ gap: 16 }}>
          <div className="card">
            <div className="hd"><h3>Occupied tables</h3><span className="muted num">{myTables.length}</span></div>
            <div className="bd" style={{ paddingTop: 4, paddingBottom: 4 }}>
              {myTables.map((t) => (
                <div key={t.id} className="list-row">
                  <span style={{ fontWeight: 600, width: 40 }}>{t.code}</span>
                  <span className="sp small muted">{t.status === "cleaning" ? "Paid · needs cleaning" : t.status === "billing" ? "Bill requested" : t.session.pending_items ? `${t.session.pending_items} items in progress` : t.status === "seated" ? "Seated" : "Dining"}</span>
                  <span className="num">{tk0(t.session.bill_total_paisa)}</span>
                  {can("pos.use") && <button className="btn sm ghost" onClick={() => nav(`/app/pos?table=${t.id}`)}>Order</button>}
                  {can("billing.collect") && t.session.bill_total_paisa > 0 && !t.session.all_paid && <button className="btn sm" onClick={() => setPay(t)}>Bill</button>}
                </div>))}
              {!myTables.length && <div className="empty">No occupied tables.</div>}
            </div>
          </div>
          <div className="card">
            <div className="hd"><h3>Recent activity</h3></div>
            <div className="bd activity" style={{ paddingTop: 4, paddingBottom: 4 }}>
              {tasks.data.recent_events.map((e, i) => <div key={i} className="list-row small"><span className="when num">{hhmm(e.at)}</span><span className="sp" style={{ fontSize: 13 }}>{e.type.charAt(0) + e.type.slice(1).toLowerCase()}{e.who ? ` · ${e.who}` : ""}{e.note ? <div className="small muted">{e.note}</div> : null}</span></div>)}
            </div>
          </div>
        </div>
      </div>
      {pay && <PayModal target={{ table_session_id: pay.session.id }} title={`Bill · ${pay.code}`} onClose={() => setPay(null)} onDone={() => floor.reload()} />}
      {reassign && (
        <Modal title="Reassign task" onClose={() => setReassign(null)}>
          <div className="col">
            <button className="btn" onClick={() => { act(`/tasks/${reassign.id}/reassign`, "Reassigned", {}); setReassign(null); }}>Least-busy waiter (automatic)</button>
            {(waiters.data || []).map((w) => <button key={w.id} className="btn ghost" onClick={() => { act(`/tasks/${reassign.id}/reassign`, `Assigned to ${w.name}`, { to_user_id: w.id }); setReassign(null); }}>{w.name}</button>)}
          </div>
        </Modal>
      )}
    </>
  );
}
