import { useState } from "react";
import { tk } from "../lib/format";

export const hasOptions = (m) => m.variants.length > 1 || m.groups.length > 0;

export function initialSel(m) {
  const sel = {};
  m.groups.forEach((g) => (sel[g.id] = g.selection === "single" && g.is_required && g.options[0] ? [g.options[0].id] : []));
  return { variantId: m.variants[0]?.id || null, sel, qty: 1, note: "" };
}

export function unitPrice(m, st) {
  const v = m.variants.find((x) => x.id === st.variantId);
  // final_* = price after a running item discount (server-calculated); falls back to the list price
  let p = v ? (v.final_price_paisa ?? v.price_paisa) : (m.final_price_paisa ?? m.base_price_paisa);
  m.groups.forEach((g) => g.options.forEach((o) => { if ((st.sel[g.id] || []).includes(o.id)) p += o.price_delta_paisa; }));
  return p;
}

export function summary(m, st) {
  const parts = [];
  if (m.variants.length > 1) parts.push(m.variants.find((v) => v.id === st.variantId)?.name);
  m.groups.forEach((g) => {
    const names = g.options.filter((o) => (st.sel[g.id] || []).includes(o.id)).map((o) => o.name);
    if (names.length) parts.push(g.selection === "single" ? `${g.name_en}: ${names[0]}` : `+ ${names.join(", ")}`);
  });
  return parts.filter(Boolean).join(" · ");
}

export const missingRequired = (m, st) => m.groups.filter((g) => g.is_required && !(st.sel[g.id] || []).length).length;

export function toLine(m, st) {
  return { key: Math.random().toString(36).slice(2), menu_item_id: m.id, variant_id: st.variantId,
    option_ids: Object.values(st.sel).flat(), qty: st.qty, note: st.note || null,
    name: m.name_en, name_bn: m.name_bn, detail: summary(m, st), unit: unitPrice(m, st), _st: st };
}

/** Sizes + add-on groups + note. `lang` switches group names to Bangla for guests. */
export function OptionsBody({ m, st, setSt, lang = "en", t = (k) => k }) {
  const toggle = (g, o) => {
    const cur = st.sel[g.id] || [];
    let next;
    if (g.selection === "single") next = cur.includes(o.id) && !g.is_required ? [] : [o.id];
    else if (cur.includes(o.id)) next = cur.filter((x) => x !== o.id);
    else if (cur.length >= (g.max_select || g.options.length)) return;
    else next = [...cur, o.id];
    setSt({ ...st, sel: { ...st.sel, [g.id]: next } });
  };
  return (
    <>
      {m.variants.length > 1 && (
        <div className="cz-g">
          <div className="gh"><b style={{ fontSize: 15 }}>{lang === "bn" ? "সাইজ" : "Size"}</b><span className="small muted">Choose 1</span><span style={{ flex: 1 }} /><span className="req ok">✓</span></div>
          {m.variants.map((v) => (
            <button key={v.id} className={`cz-o ${st.variantId === v.id ? "on" : ""}`} onClick={() => setSt({ ...st, variantId: v.id })}>
              <span className="bx r">{st.variantId === v.id ? "✓" : ""}</span><span>{v.name}</span><span className="pr num">{v.final_price_paisa != null && v.final_price_paisa < v.price_paisa && <s className="was">{tk(v.price_paisa)}</s>}{tk(v.final_price_paisa ?? v.price_paisa)}</span>
            </button>
          ))}
        </div>
      )}
      {m.groups.map((g) => {
        const sel = st.sel[g.id] || [];
        const max = g.selection === "single" ? 1 : g.max_select || g.options.length;
        const ok = !g.is_required || sel.length > 0;
        return (
          <div className="cz-g" key={g.id}>
            <div className="gh"><b style={{ fontSize: 15 }}>{lang === "bn" && g.name_bn ? g.name_bn : g.name_en}</b>
              <span className="small muted">{g.selection === "single" ? "Choose 1" : `Up to ${max}`}</span><span style={{ flex: 1 }} />
              {g.is_required ? <span className={`req ${ok ? "ok" : "r"}`}>{ok ? "✓" : t("required")}</span> : <span className="req o">{t("optional")}</span>}
            </div>
            {g.options.map((o) => {
              const on = sel.includes(o.id);
              const dis = !on && g.selection === "multi" && sel.length >= max;
              return (
                <button key={o.id} className={`cz-o ${on ? "on" : ""} ${dis ? "dis" : ""}`} onClick={() => toggle(g, o)}>
                  <span className={`bx ${g.selection === "single" ? "r" : "c"}`}>{on ? "✓" : ""}</span><span>{o.name}</span>
                  <span className="pr num">{o.price_delta_paisa ? `+${tk(o.price_delta_paisa)}` : ""}</span>
                </button>
              );
            })}
          </div>
        );
      })}
      <div className="cz-g">
        <b style={{ fontSize: 15 }}>{t("note")}</b>
        <textarea value={st.note} maxLength={200} onChange={(e) => setSt({ ...st, note: e.target.value })} placeholder="e.g. less oil, no onion"
          style={{ display: "block", width: "100%", marginTop: 8, height: 60, border: "1px solid var(--n300)", borderRadius: 10, padding: "8px 10px" }} />
      </div>
    </>
  );
}

export function QtyAdd({ m, st, setSt, onAdd, t = (k) => k, editing }) {
  const miss = missingRequired(m, st);
  return (
    <>
      <div className="qty" style={{ height: 44 }}>
        <button style={{ height: 42, width: 38 }} onClick={() => setSt({ ...st, qty: Math.max(1, st.qty - 1) })}>−</button>
        <span style={{ minWidth: 30 }}>{st.qty}</span>
        <button style={{ height: 42, width: 38 }} onClick={() => setSt({ ...st, qty: Math.min(99, st.qty + 1) })}>+</button>
      </div>
      <button className="btn pri lg" style={{ flex: 1 }} disabled={!!miss || !m.is_available} onClick={onAdd}>
        {!m.is_available ? t("sold_out") : miss ? `Choose ${miss} required` : `${editing ? "Update" : t("add")} · ${tk(unitPrice(m, st) * st.qty)}`}
      </button>
    </>
  );
}

export function useOptionsState(m) {
  return useState(() => (m ? initialSel(m) : null));
}
