import { tk } from "../../lib/format";
import { missingRequired, unitPrice } from "../../components/ItemOptions";
import { Stepper } from "./kit";
import { GuestImg, dishName, dishDesc } from "./parts";
import { Marks, PriceLine } from "./MenuScreen";

/* Same selection rules as components/ItemOptions.jsx OptionsBody (shared with POS) — presentation only differs. */
function toggle(st, g, o) {
  const cur = st.sel[g.id] || [];
  let next;
  if (g.selection === "single") next = cur.includes(o.id) && !g.is_required ? [] : [o.id];
  else if (cur.includes(o.id)) next = cur.filter((x) => x !== o.id);
  else if (cur.length >= (g.max_select || g.options.length)) return st;
  else next = [...cur, o.id];
  return { ...st, sel: { ...st.sel, [g.id]: next } };
}

/** The dish's spice-level group (single choice named "Spice"/"ঝাল"), if it has one. */
export const spiceGroup = (m) => m.groups.find((g) => g.selection === "single" && /spice|spicy|heat|ঝাল/i.test(`${g.name_en} ${g.name_bn || ""}`)) || null;

function OptionGroup({ g, st, setSt, lang, c, attempted, children }) {
  const sel = st.sel[g.id] || [];
  const single = g.selection === "single";
  const max = single ? 1 : g.max_select || g.options.length;
  const missing = g.is_required && !sel.length;
  return (
    <fieldset className={`gx-opt ${missing && attempted ? "is-missing" : ""} ${children ? "gx-opt-spice" : ""}`}>
      <legend>
        <span className="gx-opt-name">{lang === "bn" && g.name_bn ? g.name_bn : g.name_en}</span>
        <span className="gx-opt-rule">{single ? c("chooseOne") : c("upTo", { n: max })}
          {" · "}<span className={g.is_required ? "req" : undefined}>{g.is_required ? c("required") : c("optional")}</span></span>
      </legend>
      {g.options.map((o) => {
        const on = sel.includes(o.id);
        const dis = !on && !single && sel.length >= max;
        return (
          <label key={o.id} className={`gx-opt-row ${dis ? "is-dis" : ""}`}>
            <input type={single ? "radio" : "checkbox"} name={`g-${g.id}`} checked={on} disabled={dis}
              onChange={() => setSt(toggle(st, g, o))}
              onClick={(e) => { if (single && on && !g.is_required) { e.preventDefault(); setSt(toggle(st, g, o)); } }} />
            <span className={`gx-opt-mark ${single ? "r" : "c"}`} aria-hidden="true" />
            <span className="gx-opt-label">{o.name}</span>
            <span className="gx-opt-price">{o.price_delta_paisa ? `+${tk(o.price_delta_paisa)}` : ""}</span>
          </label>
        );
      })}
      {children}
    </fieldset>
  );
}

/** Special instructions: a standalone, full-width field (not nested in an option card). */
function NoteField({ st, setSt, c, id }) {
  const left = 200 - (st.note || "").length;
  return (
    <div className="gx-note-field">
      <label htmlFor={id} className="gx-opt-name">{c("note")}</label>
      <textarea id={id} value={st.note} maxLength={200} rows={3} onChange={(e) => setSt({ ...st, note: e.target.value })} placeholder={c("notePh")} />
      <span className="gx-note-count" aria-live="polite">{left < 40 ? left : ""}</span>
    </div>
  );
}

function GuestOptions({ m, st, setSt, lang, c, attempted, add }) {
  const spice = spiceGroup(m);
  const others = m.groups.filter((g) => g !== spice);
  return (
    <>
      {m.variants.length > 1 && (
        <fieldset className="gx-opt">
          <legend><span className="gx-opt-name">{c("size")}</span><span className="gx-opt-rule">{c("chooseOne")}</span></legend>
          {m.variants.map((v) => (
            <label key={v.id} className="gx-opt-row">
              <input type="radio" name={`v-${m.id}`} checked={st.variantId === v.id} onChange={() => setSt({ ...st, variantId: v.id })} />
              <span className="gx-opt-mark r" aria-hidden="true" />
              <span className="gx-opt-label">{v.name}</span>
              <span className="gx-opt-price">{v.final_price_paisa != null && v.final_price_paisa < v.price_paisa && <s className="gx-was">{tk(v.price_paisa)}</s>}{tk(v.final_price_paisa ?? v.price_paisa)}</span>
            </label>
          ))}
        </fieldset>
      )}
      {others.map((g) => <OptionGroup key={g.id} g={g} st={st} setSt={setSt} lang={lang} c={c} attempted={attempted} />)}
      <NoteField st={st} setSt={setSt} c={c} id={`note-${m.id}`} />
      {spice && (
        <OptionGroup g={spice} st={st} setSt={setSt} lang={lang} c={c} attempted={attempted}>
          {add && <div className="gx-spice-add"><ItemFoot m={m} st={st} setSt={setSt} c={c} {...add} /></div>}
        </OptionGroup>
      )}
    </>
  );
}

/** `add` = {editing, onAdd, onAttempt}: when the dish has a spice level, Add sits right under it (no sticky footer). */
export function ItemBody({ m, st, setSt, lang, c, canOrder, closedMsg, attempted, add }) {
  return (
    <>
      <div data-grab>
        {m.image_url ? <GuestImg src={m.image_url} w={960} ratio="4 / 3" alt="" eager className="gx-item-hero" /> : <div className="gx-item-nohero" />}
      </div>
      <div className="gx-item-text">
        <h2 className="gx-item-name">{dishName(m, lang)}</h2>
        <div className="gx-item-meta"><PriceLine m={m} c={c} /><Marks m={m} c={c} /></div>
        {dishDesc(m, lang) && <p className="gx-item-desc">{dishDesc(m, lang)}</p>}
        {m.allergens && <p className="gx-item-allergen"><b>{c("allergens")}:</b> {m.allergens} — {c("tellStaff")}</p>}
        {m.image_credit && <p className="gx-credit">{m.image_credit}</p>}
        {!canOrder && <p className="gx-notice inset">{closedMsg || c("closedMenu")}</p>}
      </div>
      {canOrder && m.is_available && <GuestOptions m={m} st={st} setSt={setSt} lang={lang} c={c} attempted={attempted} add={add} />}
    </>
  );
}

export function ItemFoot({ m, st, setSt, c, editing, onAdd, onAttempt }) {
  const miss = missingRequired(m, st);
  const total = tk(unitPrice(m, st) * st.qty);
  const label = !m.is_available ? c("soldOut") : miss ? c("chooseRequired", { n: miss }) : editing ? c("update", { price: total }) : c("addToOrder", { price: total });
  return (
    <>
      <Stepper value={st.qty} min={1} max={20} onDec={() => setSt({ ...st, qty: Math.max(1, st.qty - 1) })}
        onInc={() => setSt({ ...st, qty: Math.min(20, st.qty + 1) })} decLabel={c("less")} incLabel={c("more")} label={c("qty")} />
      <button type="button" className="gx-btn primary grow" data-testid="sheet-add" aria-disabled={!!miss || !m.is_available}
        disabled={!m.is_available}
        onClick={() => { if (miss) { onAttempt(); return; } onAdd(); }}>{label}</button>
    </>
  );
}
