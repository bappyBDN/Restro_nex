import { tk } from "../../lib/format";
import { hasOptions } from "../../components/ItemOptions";
import { Stepper } from "./kit";
import { GuestImg, ScreenHead, lineName } from "./parts";
import { Ico } from "./icons";

export default function CartScreen({ cart, setCart, lang, c, sub, sc, vat, total, info, orderNote, setOrderNote, myCard, onJoin, onBack, onEdit, itemsById }) {
  const n = cart.reduce((a, l) => a + l.qty, 0);
  const setQty = (i, q) => setCart(q <= 0 ? cart.filter((_, j) => j !== i) : cart.map((y, j) => (j === i ? { ...y, qty: q } : y)));
  return (
    <>
      <ScreenHead title={c("cart")} sub={`${c("table")} ${info.table.code}${n ? ` · ${n === 1 ? c("item") : c("items", { n })}` : ""}`}
        onBack={onBack} backLabel={c("backToMenu")} />
      {!cart.length ? (
        <div className="gx-empty tall">
          <p className="gx-empty-h">{c("cartEmpty")}</p>
          <p>{c("cartEmptySub")}</p>
          <button type="button" className="gx-btn quiet" onClick={onBack}>{c("backToMenu")}</button>
        </div>
      ) : (
        <>
          <ul className="gx-lines">
            {cart.map((l, i) => {
              const m = itemsById[l.menu_item_id];
              const name = lineName(l, lang);
              return (
                <li key={l.key} className="gx-line">
                  {m?.image_url ? <GuestImg src={m.image_url} w={160} ratio="1 / 1" alt="" className="gx-line-img" /> : <span className="gx-line-img gx-img" />}
                  <div className="gx-line-main">
                    <div className="gx-line-top">
                      <h3>{name}</h3>
                      <span className="gx-line-price">{tk(l.unit * l.qty)}</span>
                    </div>
                    {l.detail && <p className="gx-line-detail">{l.detail}</p>}
                    {l.note && <p className="gx-line-note">{c("noteShort")}: {l.note}</p>}
                    <div className="gx-line-ctl">
                      <Stepper value={l.qty} min={0} max={20} size="sm" label={name} onDec={() => setQty(i, l.qty - 1)} onInc={() => setQty(i, l.qty + 1)}
                        decLabel={`${c("less")}: ${name}`} incLabel={`${c("more")}: ${name}`} />
                      <span className="gx-line-links">
                        {m && hasOptions(m) && <button type="button" className="gx-textbtn" onClick={() => onEdit(i)}>{c("edit")}</button>}
                        <button type="button" className="gx-textbtn muted" onClick={() => setQty(i, 0)}>{c("remove")}</button>
                      </span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          <label className="gx-field">
            <span>{c("orderNote")}</span>
            <textarea className="gx-input" rows={2} value={orderNote} maxLength={500} placeholder={c("orderNotePh")} onChange={(e) => setOrderNote(e.target.value)} />
          </label>

          <dl className="gx-sum">
            <div><dt>{c("subtotal")}</dt><dd>{tk(sub)}</dd></div>
            {sc > 0 && <div><dt>{c("serviceCharge")}</dt><dd>{tk(sc)}</dd></div>}
            <div><dt>{c("vat")} {info.policy.vat_rate_bp / 100}%</dt><dd>{tk(vat)}</dd></div>
            <div className="is-total"><dt>{c("total")}</dt><dd>{tk(total)}</dd></div>
          </dl>

          {myCard ? <p className="gx-notice ok">{c("earnsOn", { card: myCard.card_number })}</p>
            : <button type="button" className="gx-rowlink" onClick={onJoin}><span>{c("earnPoints")}</span><Ico k="chev" s={16} w={1.8} /></button>}
        </>
      )}
    </>
  );
}
