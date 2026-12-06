import { useEffect, useRef, useState } from "react";
import { del, get, patch, post, put, upload } from "../lib/api";
import { useAuth } from "../lib/auth";
import { dateTime, tk } from "../lib/format";
import { Badge, Empty, ErrorBox, Loading, Modal, PageHead, PageSkeleton, Switch, TakaInput, Thumb, useData, useDialog, useToast } from "../components/ui";
import { useLang } from "../lib/i18n";

/** Click the price, type, Enter → saved. Esc cancels. */
function InlinePrice({ value, onSave, disabled, label }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(value);
  const ref = useRef();
  useEffect(() => { setV(value); }, [value]);
  useEffect(() => { if (edit) ref.current?.querySelector("input")?.select(); }, [edit]);
  if (disabled) return <span className="num" style={{ fontWeight: 600 }}>{tk(value)}</span>;
  if (!edit) return <button className="price-btn num" title={`Change price${label ? " · " + label : ""}`} aria-label={`Change price${label ? " for " + label : ""}, ${tk(value)}`} onClick={() => setEdit(true)}>{tk(value)}<span className="pen">Edit</span></button>;
  const save = async () => { setEdit(false); if (v !== value && v > 0) await onSave(v); else setV(value); };
  return (
    <span ref={ref} className="row" style={{ gap: 4 }}>
      <span className="muted">৳</span><TakaInput className="price-inp" value={v} onChange={setV} autoFocus onBlur={save}
        onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { setV(value); setEdit(false); } }} />
    </span>
  );
}

// Same rounding as the server (services/pricing.py): whole paisa, half-up; never below ৳0.
export const afterDiscount = (p, kind, value) => (kind === "PERCENT" ? Math.max(0, p - Math.floor((p * value * 100 + 5000) / 10000)) : Math.max(0, p - value));
const discountText = (d) => (d.kind === "PERCENT" ? `${d.value}%` : tk(d.value));

export default function Menu() {
  const { can, me } = useAuth();
  const { t } = useLang();
  const toast = useToast();
  const dlg = useDialog();
  const { data, error, loading, reload } = useData(() => get("/menu?include_archived=true"), []);
  const [cat, setCat] = useState("all");
  const [q, setQ] = useState("");
  const [avail, setAvail] = useState("all");
  const [editor, setEditor] = useState(null);
  const [bulk, setBulk] = useState(false);
  const [hist, setHist] = useState(null);
  const [priceFor, setPriceFor] = useState(null);
  const [discFor, setDiscFor] = useState(null);
  const canPrice = can("menu.price");
  const canDiscount = canPrice && ["owner", "manager"].includes(me.role.key); // server enforces the same rule
  const canEdit = can("menu.edit");

  if (loading) return <PageSkeleton />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const live = data.items.filter((m) => !m.is_archived);
  const archived = cat === "archived";
  const items = (archived ? data.items.filter((m) => m.is_archived) : live)
    .filter((m) => (archived || cat === "all" || m.category_id === cat)
      && (avail === "all" || (avail === "on" ? m.is_available : !m.is_available))
      && (!q || `${m.name_en} ${m.name_bn || ""}`.toLowerCase().includes(q.toLowerCase())));
  const catName = (id) => data.categories.find((c) => c.id === id)?.name_en;
  const missingPhotos = live.filter((m) => !m.image_url).length;

  const savePrice = async (m, price, variantId) => {
    try { await patch(`/menu/items/${m.id}/price`, { price_paisa: price, variant_id: variantId || null }); toast(`${m.name_en} is now ${tk(price)} on the QR menu and POS`); reload(); }
    catch (e) { toast(e.message, "err"); }
  };
  const toggle = async (m, v) => {
    try { await patch(`/menu/items/${m.id}/availability`, { is_available: v }); toast(`${m.name_en} ${v ? "is available" : "marked sold out"}`, v ? "ok" : "warn"); reload(); }
    catch (e) { toast(e.message, "err"); }
  };
  const catForm = (title, c) => dlg.form({ title, okLabel: t("save"), fields: [
    { k: "en", label: t("cat_name_en"), value: c?.name_en || "", required: true },
    { k: "bn", label: t("cat_name_bn"), value: c?.name_bn || "", placeholder: "যেমন বিরিয়ানি" }] });
  const addCat = async () => {
    const f = await catForm(t("new_category"));
    if (!f) return;
    try { await post("/menu/categories", { name_en: f.en, name_bn: f.bn || null }); reload(); } catch (e) { toast(e.message, "err"); }
  };
  const renameCat = async (c) => {
    const f = await catForm(t("rename"), c);
    if (!f) return;
    try { await patch(`/menu/categories/${c.id}`, { name_en: f.en, name_bn: f.bn || null, is_active: c.is_active }); reload(); } catch (e) { toast(e.message, "err"); }
  };
  const deleteCat = async (c) => {
    if (!(await dlg.confirm({ title: t("delete"), body: t("delete_cat_q", { name: c.name_en }), okLabel: t("delete"), danger: true }))) return;
    try { await del(`/menu/categories/${c.id}`); setCat("all"); reload(); } catch (e) { toast(e.message, "err"); }
  };
  const importPhotos = async () => {
    try { const r = await post("/menu/images/import-sample"); toast(r.imported ? `${r.imported} photos added` : "No matching sample photos to add"); reload(); } catch (e) { toast(e.message, "err"); }
  };
  const currentCat = data.categories.find((c) => c.id === cat);

  return (
    <>
      <PageHead title={t("menu")} sub={t("menu_sub", { n: live.length, v: data.menu_version })}>
        {canPrice && <button className="btn" onClick={() => setBulk(true)}>{t("adjust_prices")}</button>}
        {canEdit && <button className="btn pri" onClick={() => setEditor({ isNew: true })}>{t("add_dish")}</button>}
      </PageHead>
      {canEdit && missingPhotos > 0 && (
        <div className="note row" style={{ marginBottom: 16 }}><span className="sp">{missingPhotos} dish{missingPhotos > 1 ? "es have" : " has"} no photo. Dishes with photos sell better on the QR menu.</span>
          <button className="btn sm" onClick={importPhotos}>Add sample photos</button></div>
      )}
      <div className="mm">
        <nav className="cat-nav" aria-label="Categories">
          <div className="label-sm" style={{ padding: "0 10px 8px" }}>Categories</div>
          <button type="button" aria-pressed={cat === "all"} className={`mm-cat ${cat === "all" ? "on" : ""}`} onClick={() => setCat("all")}>All dishes<span className="n">{live.length}</span></button>
          {data.categories.map((c) => (
            <button type="button" key={c.id} aria-pressed={cat === c.id} className={`mm-cat ${cat === c.id ? "on" : ""}`} onClick={() => setCat(c.id)}>
              {c.name_en}<span className="n">{live.filter((m) => m.category_id === c.id).length}</span>
            </button>))}
          <button type="button" aria-pressed={archived} className={`mm-cat ${archived ? "on" : ""}`} onClick={() => setCat("archived")} style={{ marginTop: 8, color: "var(--ink-500)" }}>Archived<span className="n">{data.items.length - live.length}</span></button>
          {canEdit && <div style={{ padding: "12px 4px 0" }} className="col">
            <button className="btn sm ghost" style={{ justifyContent: "flex-start" }} onClick={addCat}>+ {t("new_category")}</button>
            {currentCat && <div className="row" style={{ gap: 4 }}><button className="btn sm ghost" onClick={() => renameCat(currentCat)}>{t("rename")}</button><button className="btn sm ghost" style={{ color: "var(--err)" }} onClick={() => deleteCat(currentCat)}>{t("delete")}</button></div>}
          </div>}
        </nav>
        <div>
          <div className="row w" style={{ marginBottom: 16 }}>
            <input className="inp search" type="search" placeholder={t("search_dishes")} aria-label={t("search_dishes")} value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 280, maxWidth: "100%" }} />
            {!archived && <div className="seg">{[["all", "All"], ["on", "Available"], ["off", "Sold out"]].map(([k, l]) => <button key={k} className={avail === k ? "on" : ""} onClick={() => setAvail(k)}>{l}</button>)}</div>}
            <span className="sp" /><span className="small muted">{items.length} shown</span>
          </div>
          <div className="mm-grid">
            {items.map((m) => {
              const fc = m.price_from_paisa && m.cost_paisa ? Math.round((100 * m.cost_paisa) / m.price_from_paisa) : null;
              return (
                <div key={m.id} className={`mm-card ${m.is_available ? "" : "off"}`}>
                  <div style={{ position: "relative" }}>
                    <Thumb src={m.image_url} w={480} alt={m.name_en} />
                    {!m.is_archived && <span className="status-chip">{m.is_available ? <Badge kind="ok">Available</Badge> : <Badge kind="da">Sold out</Badge>}</span>}
                    {m.discount_setting && <span className={`disc-chip ${m.discount_setting.active ? "on" : ""}`}>
                      {m.discount_setting.active ? t("off_n", { v: discountText(m.discount_setting) }) : t("disc_scheduled")}</span>}
                  </div>
                  <div className="b">
                    <div className="title">
                      <b>{m.name_en}</b>
                      {m.variants.length <= 1 && <InlinePrice value={m.base_price_paisa} disabled={!canPrice || m.is_archived} onSave={(p) => savePrice(m, p, m.variants[0]?.id)} />}
                    </div>
                    {m.discount_setting?.active && <div className="disc-price small">
                      <span className="strong num">{t("now_price", { p: tk(m.price_from_final_paisa) })}</span>
                      <s className="muted num">{tk(m.price_from_paisa)}</s>
                      {m.discount_setting.ends_at && <span className="muted"> · {t("until_d", { d: dateTime(m.discount_setting.ends_at) })}</span>}</div>}
                    <div className="cat">{catName(m.category_id)}{m.name_bn ? ` · ${m.name_bn}` : ""}</div>
                    {m.variants.length > 1 && <div style={{ marginTop: 2 }}>{m.variants.map((v) => (
                      <div key={v.id} className="row small" style={{ gap: 6, minHeight: 26 }}><span className="sp muted" style={{ fontSize: 13 }}>{v.name}</span>
                        <InlinePrice value={v.price_paisa} label={v.name} disabled={!canPrice || m.is_archived} onSave={(p) => savePrice(m, p, v.id)} /></div>))}</div>}
                    <div className="desc">{m.description_en || <span className="muted">No description</span>}</div>
                    {!m.is_archived && (canPrice || canDiscount) && <div className="mm-actions">
                      {canPrice && <button type="button" className="btn sm" onClick={() => setPriceFor(m)}>{t("change_price")}</button>}
                      {canDiscount && <button type="button" className={`btn sm ${m.discount_setting ? "disc-on" : ""}`} onClick={() => setDiscFor(m)}>
                        {m.discount_setting ? t("edit_discount") : t("add_discount")}</button>}
                    </div>}
                    <div className="meta">{m.station_name || "Counter item"}{m.groups.length ? ` · ${m.groups.length} option group${m.groups.length > 1 ? "s" : ""}` : ""}
                      {fc !== null && <> · food cost <span className={fc > 38 ? "down" : ""}>{fc}%</span></>}</div>
                  </div>
                  <div className="f">
                    {m.is_archived ? (
                      <button className="btn sm" onClick={async () => { try { await post(`/menu/items/${m.id}/restore`); reload(); } catch (e) { toast(e.message, "err"); } }}>Restore to menu</button>
                    ) : <>
                      <Switch on={m.is_available} onChange={(v) => toggle(m, v)} title={m.is_available ? "Mark sold out" : "Mark available"} />
                      <span className="small muted sp">{m.is_available ? "Available" : "Sold out"}</span>
                      <button className="btn sm ghost" onClick={() => setHist(m)}>{t("history")}</button>
                      {canEdit && <button className="btn sm" onClick={() => setEditor(m)}>Edit</button>}
                    </>}
                  </div>
                </div>
              );
            })}
          </div>
          {!items.length && <div className="card"><Empty title={q ? `No dishes match “${q}”` : "No dishes here yet"}>{canEdit && !q ? "Use “Add dish” to create one." : "Try a different filter."}</Empty></div>}
        </div>
      </div>
      {editor && <ItemEditor menu={data} item={editor.isNew ? null : editor} defaultCat={data.categories.some((c) => c.id === cat) ? cat : null} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); reload(); }} />}
      {bulk && <BulkPrice menu={data} onClose={() => setBulk(false)} onDone={() => { setBulk(false); reload(); }} />}
      {hist && <PriceHistory item={hist} onClose={() => setHist(null)} />}
      {priceFor && <PriceModal item={priceFor} onClose={() => setPriceFor(null)} onSave={savePrice} />}
      {discFor && <DiscountModal item={discFor} onClose={() => setDiscFor(null)} onDone={() => { setDiscFor(null); reload(); }} />}
    </>
  );
}

function PriceHistory({ item, onClose }) {
  const { data } = useData(() => get(`/menu/items/${item.id}/history`), [item.id]);
  return (
    <Modal title={`Price history · ${item.name_en}`} onClose={onClose}>
      {!data ? <Loading /> : data.length ? (
        <table className="t"><thead><tr><th>When</th><th>Item</th><th className="r">Was</th><th className="r">Now</th><th>By</th></tr></thead>
          <tbody>{data.map((h, i) => <tr key={i}><td className="small">{dateTime(h.changed_at)}</td><td>{h.label}</td><td className="r num muted">{tk(h.old_price_paisa)}</td><td className="r num strong">{tk(h.new_price_paisa)}</td><td className="small">{h.changed_by}</td></tr>)}</tbody></table>
      ) : <Empty title="No price changes yet">Changes made here are listed with who made them.</Empty>}
    </Modal>
  );
}

/** Change the price of one dish (each size separately when it has sizes). */
function PriceModal({ item, onClose, onSave }) {
  const { t } = useLang();
  const rows = item.variants.length > 1 ? item.variants.map((v) => ({ id: v.id, label: v.name, old: v.price_paisa }))
    : [{ id: item.variants[0]?.id || null, label: item.name_en, old: item.base_price_paisa }];
  const [vals, setVals] = useState(() => Object.fromEntries(rows.map((r) => [r.id || "base", r.old])));
  const [busy, setBusy] = useState(false);
  const changed = rows.filter((r) => vals[r.id || "base"] > 0 && vals[r.id || "base"] !== r.old);
  const save = async () => {
    setBusy(true);
    for (const r of changed) await onSave(item, vals[r.id || "base"], r.id);
    setBusy(false); onClose();
  };
  return (
    <Modal title={t("change_price_t", { n: item.name_en })} onClose={onClose}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>{t("cancel")}</button>
        <button type="button" className="btn pri" disabled={busy || !changed.length} onClick={save}>{busy ? t("saving") : t("save")}</button></>}>
      <p className="muted" style={{ marginTop: 0 }}>{t("price_hint")}</p>
      {rows.map((r) => (
        <label key={r.id || "base"} className="field">{r.label} <span className="muted small">· {t("now_label")} {tk(r.old)}</span>
          <TakaInput value={vals[r.id || "base"]} onChange={(v) => setVals({ ...vals, [r.id || "base"]: v })} aria-label={r.label} />
        </label>))}
    </Modal>
  );
}

const toLocalInput = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

/** Owner/manager: a running or scheduled discount on one dish. Applies to the dish/size price, not add-ons. */
function DiscountModal({ item, onClose, onDone }) {
  const { t } = useLang();
  const toast = useToast();
  const dlg = useDialog();
  const cur = item.discount_setting;
  const [kind, setKind] = useState(cur?.kind || "PERCENT");
  const [value, setValue] = useState(cur ? cur.value : 0); // percent number, or paisa for FLAT
  const [starts, setStarts] = useState(toLocalInput(cur?.starts_at));
  const [ends, setEnds] = useState(toLocalInput(cur?.ends_at));
  const [busy, setBusy] = useState(false);
  const prices = item.variants.length > 1 ? item.variants.map((v) => [v.name, v.price_paisa]) : [[item.name_en, item.base_price_paisa]];
  const lowest = Math.min(...prices.map(([, p]) => p));
  const err = !(value > 0) ? t("disc_need_value")
    : kind === "PERCENT" && (value < 1 || value > 90) ? t("disc_pct_range")
    : kind === "FLAT" && value >= lowest ? t("disc_flat_range", { p: tk(lowest) })
    : starts && ends && new Date(ends) <= new Date(starts) ? t("disc_dates") : null;
  const save = async () => {
    setBusy(true);
    try {
      await put(`/menu/items/${item.id}/discount`, { kind, value: Number(value), starts_at: starts ? new Date(starts).toISOString() : null, ends_at: ends ? new Date(ends).toISOString() : null });
      toast(t("disc_saved", { n: item.name_en })); onDone();
    } catch (e) { toast(e.message, "err"); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!(await dlg.confirm({ title: t("remove_discount"), body: t("remove_disc_q", { n: item.name_en }), okLabel: t("remove_discount"), danger: true }))) return;
    try { await del(`/menu/items/${item.id}/discount`); toast(t("disc_removed", { n: item.name_en })); onDone(); } catch (e) { toast(e.message, "err"); }
  };
  return (
    <Modal title={t("discount_t", { n: item.name_en })} onClose={onClose}
      footer={<>{cur && <button type="button" className="btn ghost danger-t" onClick={remove}>{t("remove_discount")}</button>}<span className="sp" />
        <button type="button" className="btn ghost" onClick={onClose}>{t("cancel")}</button>
        <button type="button" className="btn pri" disabled={busy || !!err} onClick={save}>{busy ? t("saving") : t("save")}</button></>}>
      <div className="seg" role="group" aria-label={t("disc_type")} style={{ marginBottom: 12 }}>
        <button type="button" aria-pressed={kind === "PERCENT"} className={kind === "PERCENT" ? "on" : ""} onClick={() => { setKind("PERCENT"); setValue(0); }}>{t("disc_pct")}</button>
        <button type="button" aria-pressed={kind === "FLAT"} className={kind === "FLAT" ? "on" : ""} onClick={() => { setKind("FLAT"); setValue(0); }}>{t("disc_flat")}</button>
      </div>
      <label className="field">{kind === "PERCENT" ? t("disc_pct_l") : t("disc_flat_l")}
        {kind === "PERCENT"
          ? <input type="number" min={1} max={90} inputMode="numeric" value={value || ""} onChange={(e) => setValue(Math.round(+e.target.value) || 0)} />
          : <TakaInput value={value} onChange={setValue} aria-label={t("disc_flat_l")} />}
      </label>
      <div className="form-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0,1fr))" }}>
        <label className="field">{t("disc_start")}<input type="datetime-local" value={starts} onChange={(e) => setStarts(e.target.value)} /><span className="hint">{t("disc_start_h")}</span></label>
        <label className="field">{t("disc_end")}<input type="datetime-local" value={ends} onChange={(e) => setEnds(e.target.value)} /><span className="hint">{t("disc_end_h")}</span></label>
      </div>
      {err && value > 0 && <p className="small err-t" role="alert">{err}</p>}
      <div className="card disc-preview">
        <div className="small muted" style={{ marginBottom: 6 }}>{t("disc_preview")}</div>
        {prices.map(([l, p]) => (
          <div key={l} className="row small"><span className="sp">{l}</span>{value > 0 && !err && <s className="muted num">{tk(p)}</s>}
            <b className="num">{tk(value > 0 && !err ? afterDiscount(p, kind, Number(value)) : p)}</b></div>))}
        <p className="small muted" style={{ margin: "8px 0 0" }}>{t("disc_note")}</p>
      </div>
    </Modal>
  );
}

function BulkPrice({ menu, onClose, onDone }) {
  const toast = useToast();
  const { t } = useLang();
  const [f, setF] = useState({ category_id: "", mode: "percent", value: 5, round_to: 5 });
  const [picked, setPicked] = useState([]);
  const [pq, setPq] = useState("");
  const [preview, setPreview] = useState(null);
  const choosing = f.category_id === "__pick";
  const body = { ...f, category_id: choosing ? null : f.category_id || null, item_ids: choosing ? picked : null, value: Number(f.value) };
  useEffect(() => {
    const t = setTimeout(() => post("/menu/bulk-price", { ...body, apply: false }).then((r) => setPreview(r.changes)).catch(() => {}), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f, picked]);
  const changed = (preview || []).filter((c) => c.new_price_paisa !== c.old_price_paisa).length;
  const apply = async () => {
    try { await post("/menu/bulk-price", { ...body, apply: true }); toast(`${changed} prices updated`); onDone(); } catch (e) { toast(e.message, "err"); }
  };
  return (
    <Modal wide title="Adjust prices" onClose={onClose} footer={<><span className="sp small muted">Review the new prices below before applying.</span><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn pri" onClick={apply} disabled={!changed}>Apply to {changed} prices</button></>}>
      <div className="form-grid" style={{ gridTemplateColumns: "repeat(4, minmax(0,1fr))" }}>
        <label className="field">Dishes<select value={f.category_id} onChange={(e) => setF({ ...f, category_id: e.target.value })}><option value="">Whole menu</option><option value="__pick">{t("choose_dishes")}</option>{menu.categories.map((c) => <option key={c.id} value={c.id}>{c.name_en}</option>)}</select></label>
        <label className="field">Change by<select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}><option value="percent">Percent</option><option value="flat">Taka</option></select></label>
        <label className="field">Amount<input type="number" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /><div className="hint">Negative to reduce</div></label>
        <label className="field">Round to<select value={f.round_to} onChange={(e) => setF({ ...f, round_to: +e.target.value })}>{[1, 5, 10, 20, 50].map((v) => <option key={v} value={v}>Nearest ৳{v}</option>)}</select></label>
      </div>
      {choosing && <div className="pick-dishes">
        <input className="inp search" type="search" placeholder={t("search_dishes")} aria-label={t("search_dishes")} value={pq} onChange={(e) => setPq(e.target.value)} />
        <div className="pick-list">{menu.items.filter((m) => !m.is_archived && (!pq || `${m.name_en} ${m.name_bn || ""}`.toLowerCase().includes(pq.toLowerCase()))).map((m) => (
          <label key={m.id} className="pick-row"><input type="checkbox" checked={picked.includes(m.id)}
            onChange={(e) => setPicked(e.target.checked ? [...picked, m.id] : picked.filter((x) => x !== m.id))} /><span className="sp">{m.name_en}</span><span className="muted num small">{tk(m.price_from_paisa)}</span></label>))}</div>
        <div className="small muted">{t("n_picked", { n: picked.length })}</div>
      </div>}
      <div className="card" style={{ maxHeight: 340, overflow: "auto" }}>
        <table className="t"><thead><tr><th>Dish</th><th className="r">Current</th><th className="r">New</th><th className="r">Difference</th></tr></thead>
          <tbody>{(preview || []).map((c, i) => <tr key={i}><td>{c.label}</td><td className="r num muted">{tk(c.old_price_paisa)}</td><td className="r num strong">{tk(c.new_price_paisa)}</td>
            <td className="r num">{c.new_price_paisa === c.old_price_paisa ? "—" : `${c.new_price_paisa > c.old_price_paisa ? "+" : ""}${tk(c.new_price_paisa - c.old_price_paisa)}`}</td></tr>)}</tbody></table>
      </div>
    </Modal>
  );
}

function ItemEditor({ menu, item, defaultCat, onClose, onSaved }) {
  const toast = useToast();
  const { can } = useAuth();
  const [tab, setTab] = useState("basics");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [e, setE] = useState(() => item ? {
    category_id: item.category_id, station_id: item.station_id || "", name_en: item.name_en, name_bn: item.name_bn || "",
    description_en: item.description_en || "", description_bn: item.description_bn || "", emoji: item.emoji || null,
    image_url: item.image_url || "", image_credit: item.image_credit, allergens: item.allergens || "", base_price_paisa: item.base_price_paisa, prep_minutes: item.prep_minutes,
    is_available: item.is_available, tags: [...item.tags], variants: item.variants.length > 1 ? item.variants.map(({ name, price_paisa }) => ({ name, price_paisa })) : [],
    groups: item.groups.map((g) => ({ name_en: g.name_en, name_bn: g.name_bn || "", selection: g.selection, is_required: g.is_required, max_select: g.max_select,
      options: g.options.map(({ name, price_delta_paisa }) => ({ name, price_delta_paisa })) })), announce: false,
  } : { category_id: defaultCat || menu.categories[0]?.id, station_id: menu.stations[0]?.id || "", name_en: "", name_bn: "", description_en: "", description_bn: "",
    emoji: null, image_url: "", allergens: "", base_price_paisa: 0, prep_minutes: 10, is_available: true, tags: [], variants: [], groups: [], announce: true });
  const set = (k, v) => setE({ ...e, [k]: v });
  const setGroup = (i, patchG) => set("groups", e.groups.map((g, j) => (j === i ? { ...g, ...patchG } : g)));

  const onImage = async (file) => {
    if (!file) return;
    setUploading(true);
    try { const r = await upload("/menu/images", file); setE((x) => ({ ...x, image_url: r.url, image_credit: null })); toast("Photo uploaded"); }
    catch (x) { toast(x.message, "err"); } finally { setUploading(false); }
  };

  const save = async () => {
    if (!e.name_en.trim()) return toast("Enter the dish name", "err");
    const price = e.variants.length ? e.variants[0].price_paisa : e.base_price_paisa;
    if (!(price > 0)) return toast("Enter a price", "err");
    setBusy(true);
    try {
      const { image_credit, ...rest } = e;
      const body = { ...rest, station_id: e.station_id || null, base_price_paisa: price, image_url: e.image_url || null };
      if (item) await put(`/menu/items/${item.id}`, body);
      else {
        const r = await post("/menu/items", body);
        if (r.announced_to) toast(`Announced to ${r.announced_to} customers`);
      }
      toast(`${e.name_en} saved`);
      onSaved();
    } catch (x) { toast(x.message, "err"); } finally { setBusy(false); }
  };

  return (
    <Modal wide title={item ? `Edit ${item.name_en}` : "Add dish"} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn pri" disabled={busy || uploading} onClick={save}>{busy ? "Saving…" : "Save"}</button></>}>
      <div className="tabs">{[["basics", "Details"], ["options", `Sizes & options${e.variants.length + e.groups.length ? ` (${e.variants.length + e.groups.length})` : ""}`], ...(item ? [["recipe", "Recipe & cost"]] : [])].map(([k, l]) =>
        <a key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</a>)}</div>
      {tab === "basics" && (
        <>
          <div className="drop" style={{ marginBottom: 20 }}>
            <Thumb src={e.image_url} w={320} className="r" style={{ width: 160, height: 120 }} />
            <div className="col" style={{ gap: 6 }}>
              <div style={{ fontWeight: 500 }}>Dish photo</div>
              <div className="small muted">JPG, PNG or WebP up to 8 MB. Landscape photos crop best (4:3).</div>
              <div className="row" style={{ gap: 8 }}>
                <label className="btn sm" style={{ cursor: "pointer" }}>{uploading ? "Uploading…" : e.image_url ? "Replace photo" : "Upload photo"}
                  <input type="file" accept="image/*" hidden onChange={(x) => onImage(x.target.files[0])} /></label>
                {e.image_url && <button className="btn sm ghost" onClick={() => setE({ ...e, image_url: "", image_credit: null })}>Remove</button>}
              </div>
              {e.image_credit && <div className="credit">{e.image_credit}</div>}
            </div>
          </div>
          <div className="form-grid">
            <label className="field">Name<input value={e.name_en} onChange={(x) => set("name_en", x.target.value)} placeholder="e.g. Kacchi Biryani" /></label>
            <label className="field">Name in Bangla<input value={e.name_bn} onChange={(x) => set("name_bn", x.target.value)} placeholder="যেমন কাচ্চি বিরিয়ানি" /></label>
            <label className="field">Category<select value={e.category_id} onChange={(x) => set("category_id", x.target.value)}>{menu.categories.map((c) => <option key={c.id} value={c.id}>{c.name_en}</option>)}</select></label>
            <label className="field">Price (৳){e.variants.length ? <input disabled value="Set per size in “Sizes & options”" /> : <TakaInput value={e.base_price_paisa} onChange={(v) => set("base_price_paisa", v)} />}</label>
            <label className="field">Kitchen station<select value={e.station_id} onChange={(x) => set("station_id", x.target.value)}><option value="">None — served from the counter</option>{menu.stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <label className="field">Preparation time (minutes)<input type="number" min={0} value={e.prep_minutes} onChange={(x) => set("prep_minutes", +x.target.value)} /></label>
          </div>
          <label className="field">Description<textarea value={e.description_en} onChange={(x) => set("description_en", x.target.value)} placeholder="One or two sentences guests will see on the menu" /></label>
          <label className="field">Description in Bangla<textarea value={e.description_bn} onChange={(x) => set("description_bn", x.target.value)} /></label>
          <div className="form-grid">
            <label className="field">Allergens<input value={e.allergens} onChange={(x) => set("allergens", x.target.value)} placeholder="e.g. Dairy, nuts" /></label>
            <div className="field">Labels<div className="tag-pick" style={{ marginTop: 8 }}>{menu.tags.map((t) => <button key={t.key} type="button" className={e.tags.includes(t.key) ? "on" : ""} onClick={() => set("tags", e.tags.includes(t.key) ? e.tags.filter((x) => x !== t.key) : [...e.tags, t.key])}>{t.label.replace(/^[^\w]+/u, "")}</button>)}</div></div>
          </div>
          <label className="row" style={{ marginBottom: 8 }}><Switch on={e.is_available} onChange={(v) => set("is_available", v)} /> Available to order</label>
          {!item && can("mailbox.send") && <label className="row small"><input type="checkbox" checked={e.announce} onChange={(x) => set("announce", x.target.checked)} /> Email/WhatsApp this new dish to customers who opted in</label>}
        </>
      )}
      {tab === "options" && (
        <div className="grid g2">
          <div className="ed-sec">
            <h3>Sizes</h3>
            <p className="small muted" style={{ marginTop: -6 }}>For example Regular, Large, Family. Each size has its own price.</p>
            {e.variants.map((v, i) => (
              <div key={i} className="ed-row">
                <input style={{ flex: 1 }} value={v.name} placeholder="Size name" onChange={(x) => set("variants", e.variants.map((y, j) => (j === i ? { ...y, name: x.target.value } : y)))} />
                <span className="muted">৳</span><TakaInput style={{ width: 90 }} value={v.price_paisa} onChange={(p) => set("variants", e.variants.map((y, j) => (j === i ? { ...y, price_paisa: p } : y)))} />
                <button className="ib" title="Remove" onClick={() => set("variants", e.variants.filter((_, j) => j !== i))}>×</button>
              </div>))}
            <button className="btn sm" onClick={() => set("variants", [...e.variants, ...(e.variants.length ? [] : [{ name: "Regular", price_paisa: e.base_price_paisa }]), { name: "", price_paisa: 0 }])}>Add size</button>
            {e.variants.length === 1 && <div className="small muted" style={{ marginTop: 8 }}>Add a second size, or remove this one.</div>}
          </div>
          <div>
            {e.groups.map((g, i) => (
              <div key={i} className="ed-grp">
                <div className="ed-row">
                  <input style={{ flex: 1 }} value={g.name_en} placeholder="Group name, e.g. Spice level" onChange={(x) => setGroup(i, { name_en: x.target.value })} />
                  <input style={{ width: 110 }} value={g.name_bn} placeholder="বাংলা" onChange={(x) => setGroup(i, { name_bn: x.target.value })} />
                  <button className="ib" title="Remove group" onClick={() => set("groups", e.groups.filter((_, j) => j !== i))}>×</button>
                </div>
                <div className="ed-row small">
                  <select value={g.selection} onChange={(x) => setGroup(i, { selection: x.target.value })}><option value="single">Guest picks one</option><option value="multi">Guest picks several</option></select>
                  <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={g.is_required} onChange={(x) => setGroup(i, { is_required: x.target.checked })} /> Required</label>
                  {g.selection === "multi" && <label className="row small" style={{ gap: 6 }}>Max <input type="number" min={1} style={{ width: 56 }} value={g.max_select} onChange={(x) => setGroup(i, { max_select: +x.target.value })} /></label>}
                </div>
                {g.options.map((o, k) => (
                  <div key={k} className="ed-row">
                    <input style={{ flex: 1 }} value={o.name} placeholder="Option" onChange={(x) => setGroup(i, { options: g.options.map((y, j) => (j === k ? { ...y, name: x.target.value } : y)) })} />
                    <span className="muted small">+৳</span><TakaInput style={{ width: 80 }} value={o.price_delta_paisa} onChange={(p) => setGroup(i, { options: g.options.map((y, j) => (j === k ? { ...y, price_delta_paisa: p } : y)) })} />
                    <button className="ib" title="Remove option" onClick={() => setGroup(i, { options: g.options.filter((_, j) => j !== k) })}>×</button>
                  </div>))}
                <button className="btn sm ghost" onClick={() => setGroup(i, { options: [...g.options, { name: "", price_delta_paisa: 0 }] })}>Add option</button>
              </div>))}
            <div className="row" style={{ gap: 8 }}>
              <button className="btn sm" onClick={() => set("groups", [...e.groups, { name_en: "", name_bn: "", selection: "multi", is_required: false, max_select: 3, options: [{ name: "", price_delta_paisa: 0 }] }])}>Add option group</button>
              <button className="btn sm ghost" onClick={() => set("groups", [...e.groups, { name_en: "Spice level", name_bn: "ঝাল", selection: "single", is_required: true, max_select: 1, options: ["Regular", "Hot", "Extra hot"].map((n) => ({ name: n, price_delta_paisa: 0 })) }])}>Add spice level</button>
            </div>
          </div>
        </div>
      )}
      {tab === "recipe" && item && <RecipeEditor item={item} />}
    </Modal>
  );
}

function RecipeEditor({ item }) {
  const toast = useToast();
  const ings = useData(() => get("/inventory/ingredients"), []);
  const rec = useData(() => get(`/inventory/recipes/${item.id}`), [item.id]);
  const [lines, setLines] = useState(null);
  useEffect(() => { if (rec.data && !lines) setLines(rec.data.lines.map((l) => ({ ingredient_id: l.ingredient_id, qty: l.qty }))); }, [rec.data, lines]);
  if (!lines || !ings.data) return <Loading />;
  const save = async () => {
    try { const r = await put(`/inventory/recipes/${item.id}`, { lines: lines.filter((l) => l.ingredient_id && l.qty > 0) }); rec.setData(r); toast("Recipe saved"); } catch (e) { toast(e.message, "err"); }
  };
  const byId = Object.fromEntries(ings.data.map((i) => [i.id, i]));
  const cost = lines.reduce((a, l) => { const i = byId[l.ingredient_id]; return a + (i ? Math.round(l.qty * i.unit_cost_paisa / (i.unit === "pcs" ? 1 : 1000)) : 0); }, 0);
  const pctCost = item.base_price_paisa ? Math.round((100 * cost) / item.base_price_paisa) : 0;
  return (
    <div>
      <p className="muted" style={{ marginTop: 0 }}>Ingredients for one portion. Stock is deducted when the kitchen marks the dish ready.</p>
      {lines.map((l, i) => (
        <div key={i} className="ed-row">
          <select style={{ flex: 1 }} value={l.ingredient_id} onChange={(x) => setLines(lines.map((y, j) => (j === i ? { ...y, ingredient_id: x.target.value } : y)))}>
            <option value="">Choose ingredient</option>{ings.data.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
          <input type="number" min={0} style={{ width: 90 }} value={l.qty} onChange={(x) => setLines(lines.map((y, j) => (j === i ? { ...y, qty: +x.target.value } : y)))} />
          <span className="small muted" style={{ width: 30 }}>{byId[l.ingredient_id]?.unit}</span>
          <button className="ib" onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</button>
        </div>))}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn sm" onClick={() => setLines([...lines, { ingredient_id: "", qty: 0 }])}>Add ingredient</button><span className="sp" />
        <span className="small">Cost per plate <b className="num">{tk(cost)}</b> · food cost <Badge kind={pctCost > 38 ? "da" : "ok"}>{pctCost}%</Badge></span>
        <button className="btn pri sm" onClick={save}>Save recipe</button>
      </div>
    </div>
  );
}
