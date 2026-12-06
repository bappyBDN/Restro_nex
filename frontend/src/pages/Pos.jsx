import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { get, newKey, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useLang } from "../lib/i18n";
import { hhmm, tk, tk0 } from "../lib/format";
import { Empty, ErrorBox, Icon, Kpi, Loading, Modal, PageHead, PageSkeleton, Tabs, TakaInput, Thumb, useApproval, useData, useToast } from "../components/ui";
import { hasOptions, initialSel, OptionsBody, QtyAdd, toLine, unitPrice } from "../components/ItemOptions";
import PayModal from "../components/PayModal";
import ZReport from "../components/ZReport";

const TYPES = [["POS", "dine_in"], ["TAKEAWAY", "takeaway"], ["DELIVERY", "delivery_app"]];
const TBL_KIND = { free: "n", seated: "in", dining: "p", billing: "wa", cleaning: "ok" };

export default function Pos() {
  const { me, can } = useAuth();
  const { t, lang } = useLang();
  const toast = useToast();
  const [params] = useSearchParams();
  const menu = useData(() => get("/menu"), []);
  const floor = useData(() => get("/floor"), [], { poll: 15000 });
  const [cat, setCat] = useState(null);
  const [q, setQ] = useState("");
  const [type, setType] = useState("POS");
  const [tableId, setTableId] = useState(params.get("table") || "");
  const [ref, setRef] = useState("");
  const [label, setLabel] = useState("");
  const [lines, setLines] = useState([]);
  const [notes, setNotes] = useState({}); // which cart lines show their note field
  const [opt, setOpt] = useState(null);
  const [sending, setSending] = useState(false);
  const [key, setKey] = useState(newKey());
  const [pay, setPay] = useState(null);
  const [shift, setShift] = useState(false);
  const [pickTable, setPickTable] = useState(false);
  const [side, setSide] = useState("order");
  const [cartOpen, setCartOpen] = useState(false); // phones/small tablets: cart as a sheet
  const search = useRef(null);

  const nm = (x) => (lang === "bn" && x?.name_bn ? x.name_bn : x?.name_en);
  const cats = menu.data?.categories || [];
  useEffect(() => { if (!cat && cats.length) setCat(cats[0].id); }, [cats, cat]);
  useEffect(() => {
    // unchanged rule: first table that is free, seated or dining (or ?table=)
    if (!tableId && floor.data?.tables?.length) setTableId((floor.data.tables.find((x) => ["free", "seated", "dining"].includes(x.status)) || floor.data.tables[0]).id);
  }, [floor.data, tableId]);

  const items = useMemo(() => (menu.data?.items || []).filter((m) => q ? (m.name_en + (m.name_bn || "")).toLowerCase().includes(q.toLowerCase()) : m.category_id === cat), [menu.data, cat, q]);
  const sub = lines.reduce((a, l) => a + l.unit * l.qty, 0);
  const vat = Math.round(sub * me.branch.vat_rate_bp / 10000);
  const count = lines.reduce((a, l) => a + l.qty, 0);
  const table = floor.data?.tables.find((x) => x.id === tableId);

  const add = (m) => {
    if (!m.is_available) return toast(t("is_sold_out", { name: nm(m) }), "err");
    if (hasOptions(m)) return setOpt({ m, st: initialSel(m) });
    const ex = lines.find((l) => l.menu_item_id === m.id && !l.option_ids.length && !l.note);
    if (ex) setLines(lines.map((l) => (l === ex ? { ...l, qty: l.qty + 1 } : l)));
    else setLines([...lines, toLine(m, initialSel(m))]);
  };
  const setQty = (i, d) => setLines(lines.flatMap((l, j) => (j !== i ? [l] : l.qty + d <= 0 ? [] : [{ ...l, qty: l.qty + d }])));

  const send = async () => {
    if (type === "DELIVERY" && !ref.trim()) return toast(t("need_ref"), "err");
    setSending(true);
    try {
      const r = await post("/orders", { channel: type, table_id: type === "POS" ? tableId : null, external_ref: ref || null, guest_label: label || null,
        lines: lines.map(({ menu_item_id, variant_id, option_ids, qty, note }) => ({ menu_item_id, variant_id, option_ids, qty, note })) },
        { headers: { "Idempotency-Key": key } });
      toast(`${t("sent_kitchen", { no: r.order.public_no })}${r.order.table ? " · " + r.order.table : ""}`);
      setLines([]); setNotes({}); setKey(newKey()); setRef(""); setLabel(""); setCartOpen(false);
      floor.reload();
      if (type !== "POS" && can("billing.collect")) setPay({ target: { order_ids: [r.order.id] }, title: `${type === "TAKEAWAY" ? t("takeaway") : t("delivery_app")} · ${r.order.public_no}` });
    } catch (e) {
      toast(e.message, "err");
    } finally {
      setSending(false);
    }
  };

  if (menu.loading) return <PageSkeleton />;
  if (menu.error) return <ErrorBox error={menu.error} onRetry={menu.reload} />;
  const openTables = (floor.data?.tables || []).filter((x) => x.session && x.session.bill_total_paisa > 0 && !x.session.all_paid);
  const billsCount = openTables.length;
  const showBills = can("billing.collect");
  const scBp = me.branch.service_charge_bp || 0;

  const orderPane = (
    <>
      <div className="cart-ctx">
        {type === "POS" && (
          <button type="button" className="table-pick" onClick={() => setPickTable(true)} aria-haspopup="dialog">
            <span className="tp-l">{t("table")}</span>
            <b>{table ? table.code : t("choose_table")}</b>
            {table && <span className={`badge b-${TBL_KIND[table.status] || "n"}`}>{t(`tbl_${table.status}`)}</span>}
            <span className="tp-s small muted">{table ? (table.session ? t("open_orders_n", { n: table.session.orders }) : t("opens_on_send")) : ""}</span>
            <Icon k="chev" s={16} />
          </button>
        )}
        {type === "TAKEAWAY" && <label className="field compact">{t("takeaway")}<input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t("guest_name_opt")} /></label>}
        {type === "DELIVERY" && <label className="field compact">{t("app_ref")}<input value={ref} onChange={(e) => setRef(e.target.value)} placeholder={t("app_ref_ph")} /></label>}
      </div>
      <div className="lines">
        {lines.map((l, i) => {
          const noteOn = notes[l.key] || !!l.note;
          return (
            <div className="cl" key={l.key}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="cl-name">{l.name} <span className="muted small num">@ {tk(l.unit)}</span></div>
                {l.detail && <div className="small muted">{l.detail}</div>}
                {noteOn
                  ? <input className="cl-note" value={l.note || ""} maxLength={200} placeholder={t("kitchen_note")} aria-label={`${t("kitchen_note")}: ${l.name}`}
                      autoFocus={!l.note} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
                  : <button type="button" className="linkbtn small" onClick={() => setNotes({ ...notes, [l.key]: true })}>{t("add_note")}</button>}
              </div>
              <div style={{ textAlign: "right" }}>
                <div className="qty"><button type="button" aria-label={`− ${l.name}`} onClick={() => setQty(i, -1)}>−</button><span>{l.qty}</span><button type="button" aria-label={`+ ${l.name}`} onClick={() => setQty(i, 1)}>+</button></div>
                <div className="num" style={{ marginTop: 6, fontWeight: 600 }}>{tk(l.unit * l.qty)}</div>
              </div>
            </div>
          );
        })}
        {!lines.length && <Empty title={t("cart_empty")}>{t("cart_empty_sub")}</Empty>}
      </div>
      <div className="tot num">
        <div className="r"><span>{t("subtotal")}</span><span>{tk(sub)}</span></div>
        <div className="r g"><span>{t("estimate")}</span><span>{tk0(sub + vat)}</span></div>
        <div className="small muted est-hint">{t("est_hint", { v: me.branch.vat_rate_bp / 100, extra: scBp ? t("sc_word", { s: scBp / 100 }) : "" })}</div>
        <div className="row cart-actions">
          <button type="button" className="btn ghost" disabled={!lines.length} onClick={() => { setLines([]); setNotes({}); }}>{t("clear")}</button>
          <button type="button" className="btn pri lg" disabled={!lines.length || sending || (type === "POS" && !tableId)} onClick={send}>
            {sending ? t("sending") : type === "POS" ? t("send_kitchen") : t("send_pay")}</button>
        </div>
      </div>
    </>
  );

  const billsPane = openTables.length ? (
    <ul className="bill-list">
      {openTables.map((x) => (
        <li key={x.id}>
          <div className="bl-main">
            <b>{x.code}</b>
            {x.status === "billing" ? <span className="badge b-wa">{t("bill_req")}</span> : <span className="badge b-n">{t("dining")}</span>}
            <div className="small muted">{t("orders_n", { n: x.session.orders })}{x.session.pending_items ? ` · ${t("pending_items", { n: x.session.pending_items })}` : ""}</div>
          </div>
          <span className="num strong">{tk(x.session.bill_total_paisa)}</span>
          <button type="button" className="btn sm pri" onClick={() => setPay({ target: { table_session_id: x.session.id }, title: `Bill · ${x.code}` })}>{t("bill_pay")}</button>
        </li>
      ))}
    </ul>
  ) : <Empty title={t("no_open_bills")}>{t("no_open_bills_sub")}</Empty>;

  return (
    <>
      <PageHead title={t("pos_title")} sub={`VAT ${me.branch.vat_rate_bp / 100}%${scBp ? ` · service charge ${scBp / 100}%` : ""} · menu v${menu.data.menu_version}`}>
        <div className="seg" role="group" aria-label="Order type">{TYPES.map(([k, l]) => <button key={k} type="button" aria-pressed={type === k} className={type === k ? "on" : ""} onClick={() => { setType(k); setSide("order"); }}>{t(l)}</button>)}</div>
        {can("shift.manage") && <button type="button" className="btn" onClick={() => setShift(true)}>{t("cash_shift")}</button>}
      </PageHead>
      <div className={`pos ${cartOpen ? "cart-open" : ""}`}>
        <section className="card pos-menu" aria-label="Menu">
          <div className="pos-tools">
            <div className="chips scroll-x" role="group" aria-label="Categories">{cats.filter((c) => c.is_active).map((c) => (
              <button key={c.id} type="button" aria-pressed={!q && cat === c.id} className={`chip ${!q && cat === c.id ? "on" : ""}`} onClick={() => { setCat(c.id); setQ(""); }}>{nm(c)}</button>))}</div>
            <input ref={search} className="inp search" type="search" placeholder={t("search_dishes")} aria-label={t("search_dishes")} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="pos-grid-wrap">
            <div className="menu-grid">{items.map((m) => {
              const inCart = lines.filter((l) => l.menu_item_id === m.id).reduce((a, l) => a + l.qty, 0);
              return (
                <button key={m.id} type="button" className={`mi ${m.is_available ? "" : "out"}`} onClick={() => add(m)} aria-label={`${nm(m)}, ${m.is_available ? tk(m.price_from_final_paisa ?? m.price_from_paisa) : t("sold_out")}`}>
                  <Thumb src={m.image_url} w={320} alt="" />
                  {inCart > 0 && <span className="mi-n num" aria-hidden="true">{inCart}</span>}
                  <span className="mi-b">
                    <b>{nm(m)}</b>
                    <span className="st">{hasOptions(m) ? t("has_options") : m.station_name || t("counter_item")}</span>
                    <span className="pr num">{m.is_available ? <>{m.discount && <s className="was">{tk(m.price_from_paisa)}</s>}{m.variants.length > 1 ? t("from_price", { p: tk(m.price_from_final_paisa ?? m.price_from_paisa) }) : tk(m.price_from_final_paisa ?? m.price_from_paisa)}</> : t("sold_out")}</span>
                    {m.discount && m.is_available && <span className="mi-off">{t("off_n", { v: m.discount.kind === "PERCENT" ? `${m.discount.value}%` : tk(m.discount.value) })}</span>}
                  </span>
                </button>
              );
            })}
              {!items.length && <Empty title={t("no_items")}>{t("no_items_sub")}</Empty>}
            </div>
          </div>
        </section>

        <aside className="card cart" aria-label={t("view_cart")}>
          <div className="cart-hd">
            {showBills
              ? <Tabs value={side} onChange={setSide} tabs={[["order", `${t("tab_order")}${count ? ` · ${count}` : ""}`], ["bills", t("tab_bills"), billsCount]]} />
              : <h3>{t("tab_order")}</h3>}
            <button type="button" className="cart-close" aria-label={t("close")} onClick={() => setCartOpen(false)}>×</button>
          </div>
          {side === "bills" && showBills ? <div className="lines">{billsPane}</div> : orderPane}
        </aside>
      </div>

      <button type="button" className={`cart-fab ${count ? "has" : ""}`} onClick={() => setCartOpen(true)} aria-label={t("view_cart")}>
        <Icon k="cart" s={20} />
        <span className="cf-l">{count ? `${t("view_cart")} · ${count}` : t("view_cart")}{showBills && billsCount ? ` · ${t("tab_bills")} ${billsCount}` : ""}</span>
        {count > 0 && <b className="num">{tk0(sub + vat)}</b>}
      </button>

      {pickTable && (
        <Modal wide title={t("choose_table")} onClose={() => setPickTable(false)}>
          <div className="tbl-pick-grid">
            {(floor.data?.tables || []).map((x) => (
              <button key={x.id} type="button" className={`tp-tile s-${x.status} ${x.id === tableId ? "on" : ""}`} aria-pressed={x.id === tableId}
                onClick={() => { setTableId(x.id); setPickTable(false); }}>
                <b>{x.code}</b>
                <span className={`badge b-${TBL_KIND[x.status] || "n"}`}>{t(`tbl_${x.status}`)}</span>
                <span className="small muted">{t("seats_n", { n: x.capacity })}{x.session ? ` · ${tk0(x.session.bill_total_paisa)}` : ""}</span>
              </button>
            ))}
          </div>
        </Modal>
      )}
      {opt && (
        <Modal title={nm(opt.m)} onClose={() => setOpt(null)} footer={<div className="row" style={{ width: "100%" }}>
          <QtyAdd m={opt.m} st={opt.st} setSt={(st) => setOpt({ ...opt, st })} onAdd={() => { setLines([...lines, toLine(opt.m, opt.st)]); setOpt(null); }} t={(k) => ({ add: t("add_item"), required: t("required"), optional: t("optional"), sold_out: t("sold_out") }[k] || k)} />
        </div>}>
          <div className="small muted">{lang === "bn" ? opt.m.name_en : opt.m.name_bn} · {tk(unitPrice(opt.m, opt.st))}</div>
          <OptionsBody m={opt.m} st={opt.st} setSt={(st) => setOpt({ ...opt, st })} t={(k) => ({ required: t("required"), optional: t("optional"), note: t("kitchen_note") }[k] || k)} />
        </Modal>
      )}
      {pay && <PayModal target={pay.target} title={pay.title} onClose={() => setPay(null)} onDone={() => floor.reload()} />}
      {shift && <ShiftModal onClose={() => setShift(false)} />}
    </>
  );
}

export function ShiftModal({ onClose }) {
  const toast = useToast();
  const approve = useApproval();
  const { t } = useLang();
  const { data, reload, setData } = useData(() => get("/billing/shift"), []);
  const [floatAmt, setFloat] = useState(500000);
  const [counted, setCounted] = useState(0);
  const [note, setNote] = useState("");
  const [payout, setPayout] = useState({ amount: 0, reason: "" });
  const [z, setZ] = useState(null);
  const sh = data?.shift;
  const act = async (fn) => { try { await fn(); } catch (e) { if (e.code !== "CANCELLED") toast(e.message, "err"); } };
  const zBtn = <button type="button" className="btn" onClick={() => act(async () => setZ(await get("/reports/z")))}>{t("z_report")}</button>;
  if (z) return <ZReport z={z} onClose={() => setZ(null)} />;
  return (
    <Modal title={t("shift_title")} onClose={onClose} wide footer={zBtn}>
      {!data ? <Loading /> : !sh ? (
        <div>
          <p>{t("no_shift")}</p>
          <label className="field">{t("opening_float")}<TakaInput value={floatAmt} onChange={setFloat} /></label>
          <button type="button" className="btn pri" onClick={() => act(async () => { setData(await post("/billing/shift/open", { opening_float_paisa: floatAmt })); toast(t("shift_opened")); })}>{t("open_shift")}</button>
        </div>
      ) : (
        <div className="grid g2">
          <div>
            <div className="small muted">{t("opened_by", { t: hhmm(sh.opened_at), who: sh.opened_by })}</div>
            {[["Opening float", sh.opening_float_paisa], ["+ Cash payments", sh.cash_in_paisa], ["− Payouts", -sh.payouts_paisa], ["= Expected in drawer", sh.expected_cash_paisa]].map(([l, v], i) => (
              <div key={l} className="list-row" style={{ fontWeight: i === 3 ? 700 : 400 }}><span className="sp">{l}</span><span className="num">{tk0(v)}</span></div>))}
            <div className="grid g2" style={{ margin: "10px 0" }}>{Object.entries(sh.by_method).map(([k, v]) => <Kpi key={k} small l={k} v={tk0(v)} />)}</div>
            <h3 style={{ margin: "12px 0 8px" }}>{t("close_shift")}</h3>
            <label className="field">{t("cash_counted")}<TakaInput value={counted} onChange={setCounted} /></label>
            <label className="field">{t("close_note")}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
            <button type="button" className="btn pri" onClick={() => act(async () => {
              const r = await approve((pin) => post("/billing/shift/close", { counted_cash_paisa: counted, note: note || null, approver_pin: pin }));
              toast(`Shift closed · difference ${tk(r.variance_paisa)}`); onClose();
            })}>{t("count_close")}</button>
          </div>
          <div>
            <h3 style={{ marginBottom: 8 }}>{t("payouts")}</h3>
            {sh.payouts.map((p, i) => <div key={i} className="list-row small"><span className="num muted">{hhmm(p.at)}</span><span className="sp">{p.reason} · {p.by}</span><b className="num">{tk0(p.amount_paisa)}</b></div>)}
            {!sh.payouts.length && <div className="small muted">{t("no_payouts")}</div>}
            <div className="row w" style={{ marginTop: 10 }}>
              <TakaInput className="inp" style={{ width: 100 }} value={payout.amount} onChange={(v) => setPayout({ ...payout, amount: v })} placeholder="৳" aria-label="Payout amount" />
              <input className="inp" style={{ flex: 1, minWidth: 160 }} placeholder={t("payout_reason")} value={payout.reason} onChange={(e) => setPayout({ ...payout, reason: e.target.value })} />
              <button type="button" className="btn" onClick={() => act(async () => { setData(await post("/billing/shift/payouts", { amount_paisa: payout.amount, reason: payout.reason })); setPayout({ amount: 0, reason: "" }); reload(); })}>{t("add")}</button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
