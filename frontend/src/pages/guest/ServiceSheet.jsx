import { useEffect, useState } from "react";
import { Ico } from "./icons";
import { useNow } from "../../components/ui";

const ROWS = [["TAKE_ORDER", "menu", "takeOrder", "takeOrderSub"], ["CALL_WAITER", "waiter", "callWaiter", "callWaiterSub"],
  ["WATER", "water", "water", "waterSub"], ["CLEAN_TABLE", "clean", "cleanTable", "cleanTableSub"],
  ["BILL_REQUEST", "bill", "requestBill", "requestBillSub"]];

export function agoText(ts, now, c) {
  const m = Math.floor((now - ts) / 60000);
  return m < 1 ? c("justNow") : c("minAgo", { n: m });
}

/** Body of the Service sheet. `confirmBill` opens straight on the bill confirmation. */
export default function ServiceBody({ c, table, requested, onRequest, confirmBill = false, onDone }) {
  const [confirm, setConfirm] = useState(confirmBill);
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState("");
  const now = useNow(15000);
  useEffect(() => { setConfirm(confirmBill); }, [confirmBill]);
  const go = async (type) => {
    setBusy(type);
    try { await onRequest(type, note.trim() || null); setNote(""); onDone?.(); } finally { setBusy(null); setConfirm(false); }
  };
  if (confirm) {
    return (
      <div className="gx-svc">
        <h2 className="gx-svc-h">{c("billConfirm", { table })}</h2>
        <p className="gx-svc-sub">{c("billConfirmSub")}</p>
        <div className="gx-svc-actions">
          <button type="button" className="gx-btn primary" data-autofocus disabled={!!busy} onClick={() => go("BILL_REQUEST")}>
            {busy ? "…" : c("yesRequest")}</button>
          <button type="button" className="gx-btn quiet" onClick={() => (confirmBill ? onDone?.() : setConfirm(false))}>{c("notYet")}</button>
        </div>
      </div>
    );
  }
  return (
    <div className="gx-svc">
      <h2 className="gx-svc-h">{c("serviceTitle")}</h2>
      <p className="gx-svc-sub">{c("serviceSub")}</p>
      <label className="gx-svc-note">
        <span>{c("waiterMsg")}</span>
        <textarea rows={2} maxLength={160} value={note} placeholder={c("waiterMsgPh")} onChange={(e) => setNote(e.target.value)} />
      </label>
      <ul className="gx-svc-list">
        {ROWS.map(([type, ic, title, sub]) => {
          const at = requested[type];
          return (
            <li key={type}>
              <button type="button" className="gx-svc-row" disabled={busy === type}
                onClick={() => (type === "BILL_REQUEST" ? setConfirm(true) : go(type))}>
                <span className="gx-svc-ic"><Ico k={ic} s={22} /></span>
                <span className="gx-svc-txt"><b>{c(title)}</b><small>{at ? c("requestedAgo", { ago: agoText(at, now, c) }) : c(sub)}</small></span>
                <span className="gx-svc-go">{at ? c("remindAgain") : <Ico k="chev" s={18} w={1.8} />}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
