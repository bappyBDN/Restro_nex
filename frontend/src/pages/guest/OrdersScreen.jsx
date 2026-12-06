import { useState } from "react";
import { tk } from "../../lib/format";
import { GuestImg, Intro, NoPhoto } from "./parts";
import { Ico } from "./icons";

const ACTIVE = ["PLACED", "IN_PROGRESS", "PARTIALLY_READY"];
const STEP = { PLACED: 0, IN_PROGRESS: 1, PARTIALLY_READY: 2, FULFILLED: 3, CLOSED: 3 };
const ITEM_TONE = { PLACED: "", ACCEPTED: "", PREPARING: "is-cooking", READY: "is-ready", SERVED: "is-done", COLLECTED: "is-done", CANCELLED: "is-void" };
const clock = (d, lang) => d.toLocaleTimeString(lang === "bn" ? "bn-BD" : "en-GB", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Dhaka" });

/** Estimate from the menu's own prep times (frontend-only; the API exposes no due time to guests). */
function eta(o, prepByName) {
  const mins = Math.max(0, ...o.items.filter((i) => i.status !== "CANCELLED").map((i) => prepByName[i.name] ?? 0));
  return mins ? new Date(new Date(o.created_at).getTime() + (mins + 2) * 60000) : null;
}

function Steps({ status, c }) {
  const at = STEP[status] ?? 0;
  const labels = [c("step_sent"), c("step_cooking"), c("step_ready"), c("step_served")];
  return (
    <ol className="gx-steps" aria-label={c(`ost_${status}`)}>
      {labels.map((l, i) => (
        <li key={l} className={i < at ? "is-done" : i === at ? "is-now" : undefined} aria-current={i === at ? "step" : undefined}>{l}</li>
      ))}
    </ol>
  );
}

function Lines({ o, lang, c, itemsByName }) {
  return (
    <ul className="gx-olines">
      {o.items.map((i, k) => {
        const m = itemsByName[i.name];
        return (
          <li key={k} className={ITEM_TONE[i.status] || ""}>
            {m?.image_url ? <GuestImg src={m.image_url} w={160} ratio="1 / 1" alt="" className="gx-oline-img" /> : <NoPhoto m={m || { name_en: i.name }} ratio="1 / 1" className="gx-oline-img" />}
            <span className="gx-oline-info">
              <b>{lang === "bn" && i.name_bn ? i.name_bn : i.name}</b>
              <small>{i.qty} × {tk(i.line_total_paisa / i.qty)}{i.detail ? ` · ${i.detail}` : ""}</small>
              <span className="gx-oline-st">{c(`st_${i.status}`)}</span>
            </span>
            <span className="gx-oline-price">{tk(i.line_total_paisa)}</span>
          </li>
        );
      })}
    </ul>
  );
}

export default function OrdersScreen({ orders, bill, lang, c, info, canOrder, onService, onAssist, onMenu, prepByName, itemsByName }) {
  const active = orders.filter((o) => ACTIVE.includes(o.status)).reverse();
  const past = orders.filter((o) => !ACTIVE.includes(o.status)).reverse();
  const [tab, setTab] = useState(active.length || !past.length ? "current" : "past");
  const list = tab === "current" ? active : past;
  const n = (o) => o.items.filter((i) => i.status !== "CANCELLED").reduce((a, i) => a + i.qty, 0);

  return (
    <>
      <Intro eyebrow={c("ordersEyebrow")} title={c("cart")} sub={c("ordersSub")} />
      {!orders.length ? (
        <div className="gx-box gx-empty">
          <p className="gx-empty-h">{c("noOrders")}</p>
          <p>{c("noOrdersSub")}</p>
          <button type="button" className="gx-btn primary" onClick={onMenu}>{c("backToMenu")}</button>
        </div>
      ) : (
        <>
          <div className="gx-seg" role="tablist">
            <button type="button" role="tab" aria-selected={tab === "current"} onClick={() => setTab("current")}>{c("current")}</button>
            <button type="button" role="tab" aria-selected={tab === "past"} onClick={() => setTab("past")}>{c("past")}</button>
          </div>
          {!list.length && <p className="gx-box gx-hint">{tab === "current" ? c("noCurrent") : c("noOrdersSub")}</p>}
          {list.map((o) => {
            const ready = ["PLACED", "IN_PROGRESS"].includes(o.status) ? eta(o, prepByName) : null;
            const mins = ready ? Math.round((ready.getTime() - Date.now()) / 60000) : 0;
            const live = ACTIVE.includes(o.status);
            return (
              <div key={o.id} className="gx-order">
                {live ? (
                  <section className="gx-feature gx-ostatus">
                    <div className="gx-ostatus-top">
                      <span className="gx-feature-eyebrow">{c("orderNo", { no: o.public_no.slice(-4) })}</span>
                      <span className="gx-statuspill">{c(`ost_${o.status}`)}</span>
                    </div>
                    <div className="gx-ostatus-eta">
                      <Ico k="clock" s={30} w={1.5} />
                      <div>
                        <p className="gx-ostatus-time">{ready ? c("readyAround", { time: clock(ready, lang) }) : c(`ost_${o.status}`)}</p>
                        <p className="gx-ostatus-hint">{ready ? `${mins > 0 ? c("aboutMin", { n: mins }) : c("anyMinute")} · ` : ""}{c("placedAt", { time: clock(new Date(o.created_at), lang) })}</p>
                      </div>
                    </div>
                    <Steps status={o.status} c={c} />
                  </section>
                ) : null}
                <section className="gx-box">
                  <div className="gx-box-head">
                    <h2 className="gx-box-title">{live ? c("onTableSoon") : c("orderNo", { no: o.public_no.slice(-4) })}</h2>
                    <span className="gx-box-meta">{live ? (n(o) === 1 ? c("item") : c("items", { n: n(o) })) : <span className={`gx-pill ${o.status === "CANCELLED" ? "err" : "ok"}`}>{c(`ost_${o.status}`)}</span>}</span>
                  </div>
                  {!live && <p className="gx-box-sub">{c("placedAt", { time: clock(new Date(o.created_at), lang) })}</p>}
                  <Lines o={o} lang={lang} c={c} itemsByName={itemsByName} />
                </section>
              </div>
            );
          })}
          {bill && (
            <section className="gx-box">
              <dl className="gx-sum">
                <div><dt>{c("subtotal")}</dt><dd>{tk(bill.subtotal)}</dd></div>
                {bill.discount > 0 && <div><dt>{c("discount")}</dt><dd>−{tk(bill.discount)}</dd></div>}
                {bill.service_charge > 0 && <div><dt>{c("serviceCharge")}</dt><dd>{tk(bill.service_charge)}</dd></div>}
                <div><dt>{c("vat")}</dt><dd>{tk(bill.vat)}</dd></div>
                <div className="is-total"><dt>{c("billSoFar")}</dt><dd>{tk(bill.total)}</dd></div>
              </dl>
            </section>
          )}
          {canOrder && (
            <>
              <button type="button" className="gx-box gx-assist" onClick={onAssist}>
                <Ico k="bell" s={23} />
                <span className="gx-assist-copy"><b>{c("needAnything")}</b><small>{c("callServer")}</small></span>
                <Ico k="arrow" s={18} />
              </button>
              <button type="button" className="gx-box gx-assist" onClick={() => onService("BILL_REQUEST")}>
                <Ico k="bill" s={23} />
                <span className="gx-assist-copy"><b>{c("requestBill")}</b><small>{c("requestBillSub")}</small></span>
                <Ico k="arrow" s={18} />
              </button>
            </>
          )}
        </>
      )}
    </>
  );
}
