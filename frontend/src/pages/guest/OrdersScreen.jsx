import { tk } from "../../lib/format";
import { ScreenHead } from "./parts";
import { Ico } from "./icons";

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
        <li key={l} className={i < at ? "is-done" : i === at ? "is-now" : undefined} aria-current={i === at ? "step" : undefined}>
          <span className="gx-steps-dot" aria-hidden="true">{i < at && <Ico k="check" s={11} w={2.4} />}</span>
          <span className="gx-steps-l">{l}</span>
        </li>
      ))}
    </ol>
  );
}

export default function OrdersScreen({ orders, bill, lang, c, info, canOrder, onService, onMenu, prepByName }) {
  return (
    <>
      <ScreenHead title={c("nav_orders")} sub={`${c("table")} ${info.table.code}`} />
      {!orders.length ? (
        <div className="gx-empty tall">
          <p className="gx-empty-h">{c("noOrders")}</p>
          <p>{c("noOrdersSub")}</p>
          <button type="button" className="gx-btn quiet" onClick={onMenu}>{c("backToMenu")}</button>
        </div>
      ) : (
        <>
          {orders.slice().reverse().map((o) => {
            const ready = ["PLACED", "IN_PROGRESS"].includes(o.status) ? eta(o, prepByName) : null;
            return (
              <section key={o.id} className="gx-order">
                <div className="gx-order-head">
                  <h2>{c("orderNo", { no: o.public_no.slice(-4) })}</h2>
                  <span className="gx-order-when">{c("placedAt", { time: clock(new Date(o.created_at), lang) })}</span>
                </div>
                <p className={`gx-order-status ${o.status === "CANCELLED" ? "is-void" : ""}`}>
                  {c(`ost_${o.status}`)}{ready && <span> · {c("readyAround", { time: clock(ready, lang) })}</span>}
                </p>
                {o.status !== "CANCELLED" && <Steps status={o.status} c={c} />}
                <ul className="gx-order-items">
                  {o.items.map((i, k) => (
                    <li key={k} className={ITEM_TONE[i.status] || ""}>
                      <span className="gx-order-qty">{i.qty}×</span>
                      <span className="gx-order-name">{lang === "bn" && i.name_bn ? i.name_bn : i.name}{i.detail && <small>{i.detail}</small>}</span>
                      <span className="gx-order-ist">{c(`st_${i.status}`)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          {bill && (
            <dl className="gx-sum">
              <div><dt>{c("subtotal")}</dt><dd>{tk(bill.subtotal)}</dd></div>
              {bill.service_charge > 0 && <div><dt>{c("serviceCharge")}</dt><dd>{tk(bill.service_charge)}</dd></div>}
              <div><dt>{c("vat")}</dt><dd>{tk(bill.vat)}</dd></div>
              <div className="is-total"><dt>{c("billSoFar")}</dt><dd>{tk(bill.total)}</dd></div>
            </dl>
          )}
          {canOrder && (
            <div className="gx-quick">
              <button type="button" className="gx-btn quiet" onClick={() => onService("CALL_WAITER")}><Ico k="waiter" s={18} />{c("callWaiter")}</button>
              <button type="button" className="gx-btn quiet" onClick={() => onService("BILL_REQUEST")}><Ico k="bill" s={18} />{c("requestBill")}</button>
            </div>
          )}
        </>
      )}
    </>
  );
}
