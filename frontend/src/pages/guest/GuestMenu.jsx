import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { api, newKey } from "../../lib/api";
import { useLang } from "../../lib/i18n";
import { tk } from "../../lib/format";
import { Status, Thumb, useToast } from "../../components/ui";
import { hasOptions, initialSel, OptionsBody, QtyAdd, toLine } from "../../components/ItemOptions";


export default function GuestMenu() {
  const { qr } = useParams();
  const { t, lang, setLang } = useLang();
  const toast = useToast();
  const [info, setInfo] = useState(null);
  const [fatal, setFatal] = useState(null);
  const [guest, setGuest] = useState(localStorage.getItem(`rnx_guest_${qr}`));
  const [closed, setClosed] = useState(null);
  const [sess, setSess] = useState(null);
  const [cat, setCat] = useState("popular");
  const [q, setQ] = useState("");
  const [cart, setCart] = useState(() => JSON.parse(localStorage.getItem(`rnx_cart_${qr}`) || "[]"));
  const [screen, setScreen] = useState("menu");
  const [sheet, setSheet] = useState(null);
  const [placed, setPlaced] = useState(null);
  const [orderNote, setOrderNote] = useState("");
  const [idem, setIdem] = useState(newKey());
  const [busy, setBusy] = useState(false);
  const [join, setJoin] = useState(false);

  const custKey = info ? `rnx_cust_${info.restaurant.name}` : null;
  const custToken = custKey ? localStorage.getItem(custKey) : null;
  const H = useCallback((extra = {}) => ({ ...(guest && { "X-Guest-Token": guest }), ...(custToken && { "X-Customer-Token": custToken }), ...extra }), [guest, custToken]);
  const call = useCallback((path, opts = {}) => api(`/public${path}`, { auth: false, ...opts, headers: { ...H(), ...(opts.headers || {}) } }), [H]);

  useEffect(() => { localStorage.setItem(`rnx_cart_${qr}`, JSON.stringify(cart)); }, [cart, qr]);

  // 1) scan → menu  2) guest capability (restored if possible)
  useEffect(() => {
    api(`/public/qr/${qr}`, { auth: false }).then(setInfo).catch((e) => setFatal(e.message));
  }, [qr]);
  const startSession = useCallback(async () => {
    if (!info) return;
    try {
      const ck = localStorage.getItem(`rnx_cust_${info.restaurant.name}`);
      const r = await api(`/public/qr/${qr}/session`, { method: "POST", auth: false, body: { restore_token: localStorage.getItem(`rnx_guest_${qr}`) },
        headers: ck ? { "X-Customer-Token": ck } : {} });
      localStorage.setItem(`rnx_guest_${qr}`, r.guest_token);
      setGuest(r.guest_token);
      setClosed(null);
    } catch (e) {
      setClosed(e.message);
    }
  }, [info, qr]);
  useEffect(() => { startSession(); }, [startSession]);

  const loadSession = useCallback(async () => {
    if (!guest) return;
    try {
      const s = await call("/session");
      setSess(s);
    } catch (e) {
      if (e.status === 401) { localStorage.removeItem(`rnx_guest_${qr}`); setGuest(null); startSession(); }
    }
  }, [guest, call, qr, startSession]);
  useEffect(() => {
    loadSession();
    const iv = setInterval(() => document.visibilityState === "visible" && loadSession(), 8000);
    return () => clearInterval(iv);
  }, [loadSession]);

  // returning card holder: link this visit automatically; new guest: offer the rewards card once
  useEffect(() => {
    if (!guest || !info || !sess) return;
    if (custToken && !sess.customer) call("/me/link", { method: "POST", body: {} }).then(loadSession).catch(() => localStorage.removeItem(custKey));
    if (!custToken && !sess.customer && !sessionStorage.getItem(`rnx_join_seen_${qr}`)) {
      const tm = setTimeout(() => { setJoin(true); sessionStorage.setItem(`rnx_join_seen_${qr}`, "1"); }, 2500);
      return () => clearTimeout(tm);
    }
    return undefined;
  }, [guest, info, sess?.customer, custToken]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = info?.menu.items || [];
  const list = useMemo(() => items.filter((m) => q ? `${m.name_en} ${m.name_bn || ""} ${m.description_en || ""}`.toLowerCase().includes(q.toLowerCase())
    : cat === "popular" ? m.tags.includes("popular") : m.category_id === cat), [items, cat, q]);
  const name = (m) => (lang === "bn" && m.name_bn ? m.name_bn : m.name_en);
  const desc = (m) => (lang === "bn" && m.description_bn ? m.description_bn : m.description_en);
  const cartN = cart.reduce((a, l) => a + l.qty, 0);
  const sub = cart.reduce((a, l) => a + l.unit * l.qty, 0);
  const vat = info ? Math.round((sub + Math.round(sub * info.policy.service_charge_bp / 10000)) * info.policy.vat_rate_bp / 10000) : 0;
  const sc = info ? Math.round(sub * info.policy.service_charge_bp / 10000) : 0;

  const quickAdd = (m) => {
    if (!m.is_available) return;
    if (hasOptions(m)) return setSheet({ m, st: initialSel(m) });
    const ex = cart.find((l) => l.menu_item_id === m.id && !l.option_ids.length && !l.note);
    setCart(ex ? cart.map((l) => (l === ex ? { ...l, qty: l.qty + 1 } : l)) : [...cart, toLine(m, initialSel(m))]);
    toast(`${name(m)} added`);
  };
  const place = async () => {
    setBusy(true);
    try {
      const r = await call("/orders", { method: "POST", headers: { "Idempotency-Key": idem }, body: {
        note: orderNote || null, lines: cart.map(({ menu_item_id, variant_id, option_ids, qty, note }) => ({ menu_item_id, variant_id, option_ids, qty, note })) } });
      setPlaced(r.order);
      setCart([]); setOrderNote(""); setIdem(newKey()); setScreen("menu");
      loadSession();
    } catch (e) {
      toast(e.message, "err");
      if (e.code === "ITEM_SOLD_OUT") api(`/public/qr/${qr}`, { auth: false }).then(setInfo);
    } finally { setBusy(false); }
  };
  const request = async (type, msg) => {
    try { const r = await call("/requests", { method: "POST", body: { type } }); toast(r.repeat_count > 1 ? `${msg} (reminded staff ×${r.repeat_count})` : msg); loadSession(); } catch (e) { toast(e.message, "err"); }
  };

  if (fatal) return <Shell><div className="empty" style={{ paddingTop: 80 }}><b>{fatal}</b>Please ask a member of staff for help.</div></Shell>;
  if (!info) return <Shell><div className="page-loading"><span className="spin" /></div></Shell>;

  const head = (
    <div className="g-head">
      <div className="top-row">
        <div className="logo" style={{ width: 36, height: 36, fontSize: 15 }}>{info.restaurant.name.charAt(0)}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="rname">{info.restaurant.name}</div>
          <div className="small muted">{lang === "bn" ? "টেবিল" : "Table"} {info.table.code} · {info.restaurant.branch}</div>
        </div>
        <button className="lang-btn" onClick={() => setLang(lang === "bn" ? "en" : "bn")}>{lang === "bn" ? "English" : "বাংলা"}</button>
      </div>
    </div>
  );

  if (closed) {
    return <Shell>{head}
      <div style={{ padding: "24px 16px" }}>
        <div className="note"><b style={{ display: "block", color: "var(--ink-900)", marginBottom: 4 }}>{t("table_closed")}</b>{closed}</div>
        <button className="btn pri lg block" style={{ marginTop: 12 }} onClick={startSession}>{lang === "bn" ? "আবার চেষ্টা করুন" : "Try again"}</button>
      </div>
      <div className="gm-sec">{lang === "bn" ? "মেনু" : "Menu"}</div>
      {items.map((m) => <Row key={m.id} m={m} name={name} desc={desc} t={t} readOnly />)}
    </Shell>;
  }

  const myCard = sess?.customer;
  const total = Math.round((sub + sc + vat) / 100) * 100;
  return (
    <Shell>
      {screen === "card" ? <CardScreen call={call} t={t} lang={lang} onBack={() => setScreen("menu")} onLogout={() => { localStorage.removeItem(custKey); setScreen("menu"); loadSession(); }} />
      : screen === "cart" ? (
        <>
          <div className="g-head"><div className="top-row"><button className="btn ghost sm" onClick={() => setScreen("menu")}>← {lang === "bn" ? "মেনু" : "Menu"}</button><div className="rname" style={{ fontSize: 16 }}>{t("cart")}</div></div></div>
          {cart.map((l, i) => (
            <div key={l.key} className="gm-row" style={{ cursor: "default" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 500 }}>{lang === "bn" && l.name_bn ? l.name_bn : l.name}</div>
                {l.detail && <div className="small muted">{l.detail}</div>}
                {l.note && <div className="small" style={{ color: "var(--warn)" }}>Note: {l.note}</div>}
                <div className="row" style={{ marginTop: 8 }}>
                  <div className="qty"><button aria-label="Less" onClick={() => setCart(cart.flatMap((x, j) => (j !== i ? [x] : x.qty <= 1 ? [] : [{ ...x, qty: x.qty - 1 }])))}>−</button><span>{l.qty}</span><button aria-label="More" onClick={() => setCart(cart.map((x, j) => (j === i ? { ...x, qty: x.qty + 1 } : x)))}>+</button></div>
                  <span className="sp" /><span className="num" style={{ fontWeight: 500 }}>{tk(l.unit * l.qty)}</span>
                </div>
              </div>
            </div>))}
          {!cart.length && <div className="empty"><b>{lang === "bn" ? "কার্ট খালি" : "Your cart is empty"}</b></div>}
          <div style={{ padding: "12px 16px" }}><button className="btn sm" onClick={() => setScreen("menu")}>{t("add_more")}</button></div>
          {cart.length > 0 && <div style={{ padding: "0 16px" }}>
            <div className="tot num" style={{ border: "1px solid var(--line)", borderRadius: "var(--r)" }}>
              <div className="r"><span>{t("subtotal")}</span><span>{tk(sub)}</span></div>
              {sc > 0 && <div className="r"><span>{t("service")}</span><span>{tk(sc)}</span></div>}
              <div className="r"><span>{t("vat")} {info.policy.vat_rate_bp / 100}%</span><span>{tk(vat)}</span></div>
              <div className="r g"><span>{t("total")}</span><span>{tk(total)}</span></div>
            </div>
            <label className="field" style={{ marginTop: 16 }}>{t("order_note")}<input value={orderNote} maxLength={500} onChange={(e) => setOrderNote(e.target.value)} placeholder={lang === "bn" ? "যেমন: ডেজার্ট শেষে দিন" : "e.g. bring dessert at the end"} /></label>
            {myCard ? <div className="okbox small">{lang === "bn" ? "এই অর্ডারে আপনার কার্ডে পয়েন্ট জমা হবে" : `This order earns points on card ${myCard.card_number}`}</div>
              : <button className="btn sm ghost" style={{ paddingLeft: 0 }} onClick={() => setJoin(true)}>{t("earn_points")} →</button>}
          </div>}
          {cart.length > 0 && <button className="gm-bar" disabled={busy} onClick={place}><span style={{ flex: 1, textAlign: "left" }}>{busy ? (lang === "bn" ? "পাঠানো হচ্ছে…" : "Sending…") : t("place")}</span><span className="num">{tk(total)}</span></button>}
        </>
      ) : (
        <>
          {head}
          <div style={{ padding: "12px 16px 0" }}>
            <button className={`offer ${myCard ? "ok" : ""}`} style={{ width: "100%", textAlign: "left", cursor: "pointer" }} onClick={() => (myCard ? setScreen("card") : setJoin(true))}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 500 }}>{myCard ? `${myCard.name ? myCard.name + " · " : ""}${myCard.tier?.name || ""} ${lang === "bn" ? "কার্ড" : "member"}` : t("rewards")}</div>
                <div className="small muted">{myCard ? `${myCard.balance} ${t("points")} · ${t("worth")} ${tk(myCard.value_paisa)}` : t("earn_points")}</div>
              </div><span className="muted">›</span>
            </button>
          </div>
          {sess?.orders?.length > 0 && (
            <div style={{ padding: "12px 16px 0" }}><div className="card">
              <div className="hd" style={{ minHeight: 40 }}><h3>{t("your_order")}</h3><span className="sp" /><span className="small muted">{lang === "bn" ? "লাইভ" : "Live"}</span></div>
              <div className="bd" style={{ padding: "8px 16px" }}>
                {sess.orders.map((o) => o.items.map((i, k) => (
                  <div key={o.id + k} className="list-row" style={{ minHeight: 36, padding: "6px 0" }}>
                    <span className="sp">{i.qty}× {lang === "bn" && i.name_bn ? i.name_bn : i.name}</span><Status s={i.status} />
                  </div>)))}
                {sess.bill && <div className="list-row" style={{ minHeight: 36, padding: "6px 0" }}><span className="sp muted">{lang === "bn" ? "টেবিলের বিল" : "Table bill so far"}</span><span className="num" style={{ fontWeight: 600 }}>{tk(sess.bill.total)}</span></div>}
              </div>
              <div className="ft row" style={{ gap: 6, flexWrap: "wrap" }}>
                <button className="btn sm" onClick={() => request("CALL_WAITER", lang === "bn" ? "ওয়েটার আসছে" : "A waiter is on the way")}>{t("call_waiter")}</button>
                <button className="btn sm" onClick={() => request("WATER", lang === "bn" ? "পানি আসছে" : "Water is on the way")}>{t("water")}</button>
                <button className="btn sm" onClick={() => request("BILL_REQUEST", lang === "bn" ? "বিল আসছে" : "Your bill is on the way")}>{t("request_bill")}</button>
              </div>
            </div></div>
          )}
          <div className="gm-search"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label="Search menu" /></div>
          <div className="gm-cats" style={{ marginTop: 8 }}>
            <button className={`chip ${cat === "popular" && !q ? "on" : ""}`} onClick={() => { setCat("popular"); setQ(""); }}>{t("popular")}</button>
            {info.menu.categories.map((c) => <button key={c.id} className={`chip ${cat === c.id && !q ? "on" : ""}`} onClick={() => { setCat(c.id); setQ(""); }}>{lang === "bn" && c.name_bn ? c.name_bn : c.name_en}</button>)}
          </div>
          <div style={{ paddingBottom: 24 }}>
            {list.map((m) => <Row key={m.id} m={m} name={name} desc={desc} t={t} inCart={cart.filter((l) => l.menu_item_id === m.id).reduce((a, l) => a + l.qty, 0)}
              onOpen={() => setSheet({ m, st: initialSel(m) })} onQuick={() => quickAdd(m)} />)}
            {!list.length && <div className="empty"><b>{q ? `No dishes match “${q}”` : "Nothing here yet"}</b></div>}
          </div>
          {cartN > 0 && !sheet && <button className="gm-bar" onClick={() => setScreen("cart")}><span className="q">{cartN}</span><span style={{ flex: 1, textAlign: "left" }}>{t("view_cart")}</span><span className="num">{tk(sub)}</span></button>}
        </>
      )}

      {sheet && (
        <>
          <div className="sheet-bg" onClick={() => setSheet(null)} />
          <div className="sheet anim">
            <button className="x" aria-label="Close" onClick={() => setSheet(null)}>×</button>
            <div className="sb">
              <Thumb src={sheet.m.image_url} w={960} className="hero" alt={sheet.m.name_en} />
              <div style={{ padding: "16px" }}>
                <div style={{ fontSize: 18, fontWeight: 600, lineHeight: "24px" }}>{name(sheet.m)}</div>
                <div className="row" style={{ marginTop: 4 }}><span className="num" style={{ fontWeight: 600 }}>{sheet.m.variants.length > 1 ? `${t("from")} ` : ""}{tk(sheet.m.price_from_paisa)}</span><Tags m={sheet.m} /></div>
                <p style={{ color: "var(--ink-600)", margin: "10px 0 0" }}>{desc(sheet.m)}</p>
                {sheet.m.allergens && <div className="small" style={{ marginTop: 8, color: "var(--warn)" }}>{t("allergens")}: {sheet.m.allergens} — {t("tell_staff")}</div>}
                {sheet.m.image_credit && <div className="credit" style={{ marginTop: 8 }}>{sheet.m.image_credit}</div>}
              </div>
              <OptionsBody m={sheet.m} st={sheet.st} setSt={(st) => setSheet({ ...sheet, st })} lang={lang} t={t} />
            </div>
            <div className="sf"><QtyAdd m={sheet.m} st={sheet.st} setSt={(st) => setSheet({ ...sheet, st })} t={t}
              onAdd={() => { setCart([...cart, toLine(sheet.m, sheet.st)]); toast(`${name(sheet.m)} added`); setSheet(null); }} /></div>
          </div>
        </>
      )}

      {placed && (
        <>
          <div className="sheet-bg" />
          <div className="sheet short" style={{ padding: 24 }}>
            <h2>{t("order_sent")}</h2>
            <p className="muted" style={{ margin: "6px 0 16px" }}>Order #{placed.public_no.slice(-4)} · {lang === "bn" ? "টেবিল" : "Table"} {info.table.code}. {lang === "bn" ? "প্রতিটি খাবারের অবস্থা এই পেজে দেখা যাবে।" : "You can follow each dish on this page; your waiter brings it to the table."}</p>
            {!myCard && <button className="btn lg block" style={{ marginBottom: 8 }} onClick={() => { setPlaced(null); setJoin(true); }}>{t("earn_points")}</button>}
            <button className="btn pri lg block" onClick={() => setPlaced(null)}>{t("track")}</button>
          </div>
        </>
      )}

      {join && <JoinSheet call={call} t={t} lang={lang} onClose={() => setJoin(false)}
        onJoined={(r) => { localStorage.setItem(custKey, r.customer_token); setJoin(false); setSess((x) => ({ ...(x || {}), customer: r.card })); toast(r.created ? `Card ${r.card.card_number} created · ${r.card.balance} welcome points` : `Welcome back · ${r.card.balance} points`); loadSession(); }} />}
    </Shell>
  );
}

const Shell = ({ children }) => <div className="guest-shell"><div className="guest-app">{children}</div></div>;
const TAG_TEXT = { popular: "Popular", veg: "Vegetarian", spicy: "Spicy", new: "New", halal: "Halal" };

function Tags({ m }) {
  return <span>{m.tags.map((k) => TAG_TEXT[k] ? <span key={k} className="gm-tag">{TAG_TEXT[k]}</span> : null)}</span>;
}

function Row({ m, name, desc, t, onOpen, onQuick, inCart, readOnly }) {
  return (
    <div className="gm-row" onClick={readOnly ? undefined : onOpen} style={{ opacity: m.is_available ? 1 : 0.55, cursor: readOnly ? "default" : "pointer" }}>
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        <div style={{ fontWeight: 500, fontSize: 15, lineHeight: "20px" }}>{name(m)}</div>
        <div className="d">{desc(m)}</div>
        <div style={{ marginTop: 6 }}><Tags m={m} /></div>
        <div className="num" style={{ marginTop: "auto", paddingTop: 6, fontWeight: 600 }}>
          {m.variants.length > 1 && <span className="small muted" style={{ fontWeight: 400 }}>{t("from")} </span>}{tk(m.price_from_paisa)}
          {inCart > 0 && <span className="badge b-p plain" style={{ marginLeft: 8 }}>{inCart} in cart</span>}
          {!m.is_available && <span className="badge b-da plain" style={{ marginLeft: 8 }}>{t("sold_out")}</span>}
        </div>
      </div>
      <div style={{ position: "relative", flex: "none" }}>
        <Thumb src={m.image_url} w={320} alt={m.name_en} />
        {!readOnly && m.is_available && <button className="gm-add" onClick={(e) => { e.stopPropagation(); onQuick(); }} aria-label={`Add ${m.name_en}`}>+</button>}
      </div>
    </div>
  );
}

function JoinSheet({ call, t, onClose, onJoined }) {
  const toast = useToast();
  const [kind, setKind] = useState("WHATSAPP");
  const [value, setValue] = useState("");
  const [name, setName] = useState("");
  const [mkt, setMkt] = useState(true);
  const [sent, setSent] = useState(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try { setSent(await call("/otp/start", { method: "POST", body: { kind, value } })); } catch (e) { toast(e.message, "err"); } finally { setBusy(false); }
  };
  const verify = async () => {
    setBusy(true);
    try { onJoined(await call("/otp/verify", { method: "POST", body: { kind, value, code, name: name || null, marketing_opt_in: mkt } })); } catch (e) { toast(e.message, "err"); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="sheet-bg" onClick={onClose} />
      <div className="sheet short anim" style={{ padding: "24px 16px 16px" }}>
        <button className="x" aria-label="Close" onClick={onClose}>×</button>
        <h2>{t("join_title")}</h2>
        <p className="muted" style={{ margin: "6px 0 16px" }}>{t("join_sub")}</p>
        {!sent ? (
          <>
            <div className="seg" style={{ display: "flex", marginBottom: 12 }}>
              {[["WHATSAPP", t("whatsapp")], ["EMAIL", t("email")]].map(([k, l]) => <button key={k} style={{ flex: 1 }} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{l}</button>)}
            </div>
            <label className="field">{kind === "EMAIL" ? t("email") : t("whatsapp")}
              <input type={kind === "EMAIL" ? "email" : "tel"} inputMode={kind === "EMAIL" ? "email" : "tel"} value={value} onChange={(e) => setValue(e.target.value)} placeholder={kind === "EMAIL" ? "you@gmail.com" : "01XXXXXXXXX"} autoFocus /></label>
            <button className="btn pri lg block" disabled={busy || value.length < 5} onClick={send}>{busy ? "…" : t("send_code")}</button>
            <button className="btn ghost block" style={{ marginTop: 8 }} onClick={onClose}>{t("skip")}</button>
          </>
        ) : (
          <>
            <p className="small" style={{ marginTop: 0 }}>{t("code_sent")} <b>{sent.to}</b></p>
            {sent.dev_code && <div className="note small" style={{ marginBottom: 12 }}>Demo mode: your code is <b className="otp-demo">{sent.dev_code}</b>. {sent.dev_note}</div>}
            <input className="inp otp-inp" style={{ width: "100%", marginBottom: 12 }} inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="000000" autoFocus aria-label="Verification code" />
            <label className="field">{t("your_name")}<input value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className="row small" style={{ marginBottom: 16, alignItems: "flex-start" }}><input type="checkbox" checked={mkt} onChange={(e) => setMkt(e.target.checked)} /> {t("marketing")}</label>
            <button className="btn pri lg block" disabled={busy || code.length !== 6} onClick={verify}>{busy ? "…" : t("verify")}</button>
            <button className="btn ghost block" style={{ marginTop: 8 }} onClick={() => { setSent(null); setCode(""); }}>← {t("send_code")}</button>
          </>
        )}
      </div>
    </>
  );
}

function CardScreen({ call, t, lang, onBack, onLogout }) {
  const toast = useToast();
  const [c, setC] = useState(null);
  const load = useCallback(() => call("/me").then(setC).catch((e) => { toast(e.message, "err"); onLogout(); }), [call]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  if (!c) return <div className="page-loading"><span className="spin" /></div>;
  return (
    <div style={{ padding: 16 }}>
      <div className="row" style={{ marginBottom: 16 }}><button className="btn ghost sm" onClick={onBack}>← {lang === "bn" ? "মেনু" : "Menu"}</button><h2>{t("rewards")}</h2></div>
      <div className="loyal-card">
        <div className="row"><span style={{ fontWeight: 500 }}>{c.name || "Member"}</span><span className="sp" /><span className="small" style={{ color: "#cfcac2" }}><i className="tier-dot" style={{ background: c.tier?.color }} />{c.tier?.name}</span></div>
        <div style={{ marginTop: 10 }}><span className="pts num">{c.balance}</span> <span style={{ color: "#cfcac2" }}>{t("points")} · {t("worth")} {tk(c.value_paisa)}</span></div>
        <div className="cn">{c.card_number}</div>
      </div>
      {c.next_tier && <div style={{ margin: "16px 0" }}><div className="row small"><span className="muted sp">{c.next_tier.needs} {t("next_tier")} {c.next_tier.name}</span><span className="num muted">{c.next_tier.progress_pct}%</span></div><div className="bar" style={{ marginTop: 6 }}><i className="brand" style={{ width: `${c.next_tier.progress_pct}%` }} /></div></div>}
      <p className="small muted">{t("show_staff")} {lang === "bn" ? "" : `1 point for every ${tk(c.rule.earn_spend_paisa)} spent; 1 point = ${tk(c.rule.point_value_paisa)}.`}</p>
      <h3 style={{ margin: "20px 0 10px" }}>{t("offers_for_you")}</h3>
      <div className="col" style={{ gap: 8 }}>
        {c.offers.map((o) => (
          <div key={o.id} className={`offer ${o.eligible ? "ok" : ""}`}>
            <div style={{ flex: 1 }}><div style={{ fontWeight: 500 }}>{o.title}</div><div className="small muted">{o.description}</div>
              <div className="small" style={{ marginTop: 4, color: o.eligible ? "var(--ok)" : "var(--ink-500)" }}>{o.eligible ? (lang === "bn" ? "বিল দেওয়ার সময় ব্যবহার করুন" : "Ask the cashier to apply it when you pay") : o.reason}</div></div>
          </div>))}
        {!c.offers.length && <div className="small muted">No offers right now.</div>}
      </div>
      <h3 style={{ margin: "20px 0 4px" }}>{lang === "bn" ? "পয়েন্টের ইতিহাস" : "Points history"}</h3>
      {c.history.map((h, i) => <div key={i} className="list-row small"><span className="sp" style={{ fontSize: 13 }}>{h.note || h.kind}</span><span className={`num ${h.points > 0 ? "up" : "down"}`} style={{ fontWeight: 500 }}>{h.points > 0 ? "+" : ""}{h.points}</span></div>)}
      <label className="row small" style={{ marginTop: 20, alignItems: "flex-start" }}><input type="checkbox" checked={c.marketing_opt_in} onChange={async (e) => { await call("/me", { method: "PATCH", body: { marketing_opt_in: e.target.checked } }); load(); }} /> {t("marketing")}</label>
      <div className="small muted" style={{ marginTop: 8 }}>{c.contact} · {c.visits} visit{c.visits === 1 ? "" : "s"}</div>
      <button className="btn sm ghost" style={{ marginTop: 12, paddingLeft: 0 }} onClick={onLogout}>{lang === "bn" ? "এই ফোন থেকে কার্ড সরান" : "Remove card from this phone"}</button>
    </div>
  );
}
