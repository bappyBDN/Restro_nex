import { useState } from "react";
import { get, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useLang } from "../lib/i18n";
import { dateTime, hhmm, since, tk } from "../lib/format";
import { Badge, Empty, ErrorBox, Loading, Modal, PageHead, PageSkeleton, Status, useApproval, useData, useDialog, useToast } from "../components/ui";

const FILTERS = [["", "all"], ["new", "f_new"], ["preparing", "f_preparing"], ["ready", "f_ready"], ["completed", "f_completed"], ["cancelled", "f_cancelled"]];
const SCOPES = [["today", "scope_today"], ["active", "scope_open"], ["all", "scope_recent"]];
// "order.item_cancelled" → "Order · item cancelled"
const eventLabel = (type) => { const s = type.replace(/[._]/g, " "); return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase(); };

export default function Orders() {
  const { t } = useLang();
  const [status, setStatus] = useState("");
  const [scope, setScope] = useState("today");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(null);
  const { data, error, loading, reload } = useData(
    () => get(`/orders?scope=${scope}${status ? `&status=${status}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`), [scope, status, q], { poll: 10000 });
  const who = (o) => o.customer || (o.table ? t("table_n", { t: o.table }) : o.external_ref || t("walk_in"));
  const pay = (o) => (o.is_paid ? <Badge kind="ok">{t("paid")}</Badge> : o.status === "CANCELLED" ? <Badge kind="n">—</Badge> : <Badge kind="wa">{t("unpaid")}</Badge>);

  return (
    <>
      <PageHead title={t("orders")} sub={t("orders_sub")} />
      <div className="filter-bar">
        <input className="inp search" type="search" placeholder={t("search_orders")} aria-label={t("search_orders")} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="seg" role="group" aria-label="Period">{SCOPES.map(([k, l]) => <button key={k} type="button" aria-pressed={scope === k} className={scope === k ? "on" : ""} onClick={() => setScope(k)}>{t(l)}</button>)}</div>
        <div className="chips scroll-x" role="group" aria-label={t("col_status")}>{FILTERS.map(([k, l]) => (
          <button key={k} type="button" aria-pressed={status === k} className={`chip ${status === k ? "on" : ""}`} onClick={() => setStatus(k)}>{t(l)}</button>))}</div>
      </div>
      {loading && !data ? <PageSkeleton /> : error ? <ErrorBox error={error} onRetry={reload} /> : !data.length ? (
        <div className="card"><Empty title={t("no_match")}>{t("no_match_sub")}</Empty></div>
      ) : (
        <>
          <div className="card only-desk"><div className="table-wrap"><table className="t">
            <thead><tr><th>{t("col_order")}</th><th>{t("col_customer")}</th><th>{t("col_items")}</th><th>{t("col_type")}</th><th>{t("col_payment")}</th><th>{t("col_status")}</th><th>{t("col_time")}</th><th className="r">{t("total")}</th></tr></thead>
            <tbody>
              {data.map((o) => {
                const live = o.items.filter((i) => i.status !== "CANCELLED");
                const n = live.reduce((a, i) => a + i.qty, 0);
                return (
                  <tr key={o.id} className="click" onClick={() => setOpen(o.id)}>
                    <td className="num strong"><button type="button" className="linkbtn strong" onClick={(e) => { e.stopPropagation(); setOpen(o.id); }}>{o.public_no}</button></td>
                    <td>{who(o)}{o.customer && o.table && <div className="small muted">{t("table_n", { t: o.table })}</div>}</td>
                    <td style={{ maxWidth: 300 }}><div className="ellipsis">{live.map((i) => `${i.qty}× ${i.name}`).join(", ") || "—"}</div><div className="small muted">{n === 1 ? t("item_1") : t("items_n", { n })}</div></td>
                    <td className="muted">{t(`ch_${o.channel}`)}</td>
                    <td>{pay(o)}</td>
                    <td><Status s={o.status} /></td>
                    <td className="num"><div>{hhmm(o.created_at)}</div><div className="small muted">{t("min_ago", { t: since(o.created_at) })}</div></td>
                    <td className="r num strong">{tk(o.total_paisa)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table></div></div>
          <ul className="card-list only-mobile">
            {data.map((o) => {
              const live = o.items.filter((i) => i.status !== "CANCELLED");
              return (
                <li key={o.id}>
                  <button type="button" className="ocard" onClick={() => setOpen(o.id)}>
                    <span className="oc-top"><b className="num">#{o.public_no.slice(-6)}</b><Status s={o.status} /><span className="sp" /><b className="num">{tk(o.total_paisa)}</b></span>
                    <span className="oc-who">{who(o)} · <span className="muted">{t(`ch_${o.channel}`)}</span></span>
                    <span className="oc-items muted">{live.map((i) => `${i.qty}× ${i.name}`).join(", ") || "—"}</span>
                    <span className="oc-foot">{pay(o)}<span className="sp" /><span className="small muted num">{hhmm(o.created_at)} · {t("min_ago", { t: since(o.created_at) })}</span></span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {open && <OrderDetail id={open} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}

function OrderDetail({ id, onClose }) {
  const { can } = useAuth();
  const { t } = useLang();
  const toast = useToast();
  const approve = useApproval();
  const dlg = useDialog();
  const { data: o, reload } = useData(() => get(`/orders/${id}`), [id]);
  const voidItem = async (i) => {
    const reason = await dlg.prompt({ title: t("void_title", { name: `${i.qty}× ${i.name}` }), label: t("void_reason"), okLabel: t("void"), multiline: true });
    if (!reason) return;
    try {
      const r = await approve((pin) => post(`/orders/${id}/items/${i.id}/cancel`, { reason, approver_pin: pin }),
        `${i.name} is already ${i.status.toLowerCase()}. Voiding it records waste and needs a manager.`);
      toast(r.waste_paisa ? `${t("voided")} · waste ${tk(r.waste_paisa)}` : t("voided"));
      reload();
    } catch (e) { if (e.code !== "CANCELLED") toast(e.message, "err"); }
  };
  return (
    <Modal wide title={o ? t("order_n", { no: o.public_no }) : t("col_order")} onClose={onClose}>
      {!o ? <Loading /> : <>
        <dl className="facts">
          <div><dt>{t("col_type")}</dt><dd>{t(`ch_${o.channel}`)}</dd></div>
          <div><dt>{t("table")}</dt><dd>{o.table || "—"}</dd></div>
          <div><dt>{t("col_status")}</dt><dd><Status s={o.status} /></dd></div>
          <div><dt>{t("col_payment")}</dt><dd>{o.is_paid ? <Badge kind="ok">{t("paid")}</Badge> : <Badge kind="wa">{t("unpaid")}</Badge>}</dd></div>
        </dl>
        {o.note && <div className="note" style={{ marginBottom: 16 }}>{t("order_note")}: {o.note}</div>}
        <ul className="detail-lines">
          {o.items.map((i) => (
            <li key={i.id}>
              <div className="sp">
                <div style={{ fontWeight: 500 }}>{i.qty}× {i.name}</div>
                {i.detail && <div className="small muted">{i.detail}</div>}
                {i.note && <div className="small" style={{ color: "var(--err)" }}>{t("note")}: {i.note}</div>}
                {i.cancel_reason && <div className="small muted">Voided: {i.cancel_reason}</div>}
              </div>
              <Status s={i.status} />
              <span className="num dl-amt">{tk(i.unit_price_paisa * i.qty)}</span>
              {can("orders.cancel") && !o.is_paid && !["SERVED", "COLLECTED", "CANCELLED"].includes(i.status)
                ? <button type="button" className="btn sm dan" onClick={() => voidItem(i)}>{t("void")}</button> : <span className="dl-sp" />}
            </li>))}
        </ul>
        <h3 style={{ margin: "20px 0 8px" }}>{t("timeline")}</h3>
        <ol className="timeline">
          {o.events.map((e, k) => <li key={k}><span className="num muted">{dateTime(e.at)}</span><span>{eventLabel(e.type)}{e.actor ? ` — ${e.actor}` : ""}{e.data?.reason ? ` (${e.data.reason})` : ""}</span></li>)}
        </ol>
      </>}
    </Modal>
  );
}
