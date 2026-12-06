import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { api, newKey } from "../../lib/api";
import { useLang } from "../../lib/i18n";
import { tk } from "../../lib/format";
import { Status, Thumb, useToast } from "../../components/ui";
import { hasOptions, initialSel, OptionsBody, QtyAdd, toLine } from "../../components/ItemOptions";

/* ---------- copy (EN / BN) ---------- */
const X = {
  en: { menu: "Menu", seating: "Seating", myOrder: "My order", orders: "Orders", rewards: "Rewards", table: "Table", dining: "You're dining at Table",
    checkedIn: "Checked in", notOpen: "Not checked in", seatTable: "-seat table", yourOrder: "Your order", live: "Live", items: "items", billSoFar: "Table bill so far",
    track: "Track order", seatsNow: "seats available now", seatsSub: "View floor plan or reserve a table", rewardsSub: "Earn points on every order",
    findTable: "Find your table", liveStatus: "Live status", updated: "Updated", justNow: "just now", total: "Total", available: "Available", occupied: "Occupied",
    reserved: "Reserved", you: "You", seats: "seats", tables: "tables", selectTable: "Select an available table to reserve it", planning: "Planning your next visit?",
    reserveCta: "Reserve a table", reserveTitle: "Reserve a table", reserveSub: "Choose your visit details below.", date: "Date", time: "Time", guests: "Guests",
    guest: "guest", guestsW: "guests", preferred: "Preferred table", subject: "Subject to confirmation", noTables: "No table is free for this party size at this time. Try another time.",
    contact: "Contact details", yourName: "Your name", phone: "Phone number", request: "Request reservation", confirmedNote: "Availability is confirmed when you submit.",
    sent: "Reservation requested", sentSub: "The restaurant will confirm shortly. Keep this reference:", myRes: "Your reservations", back: "Back",
    liveAvail: "Live availability", book: "Book a table", noOrders: "No orders yet", noOrdersSub: "Add dishes from the menu and they'll appear here with live status.",
    closedMenu: "Ordering opens when staff check you in. You can browse the menu and reserve a table meanwhile.", search: "Search dishes…",
    REQUESTED: "Awaiting confirmation", CONFIRMED: "Confirmed", SEATED: "Seated", CANCELLED: "Cancelled", NO_SHOW: "Missed" },
  bn: { menu: "মেনু", seating: "বসার জায়গা", myOrder: "আমার অর্ডার", orders: "অর্ডার", rewards: "রিওয়ার্ড", table: "টেবিল", dining: "আপনি বসেছেন টেবিল",
    checkedIn: "চেক-ইন হয়েছে", notOpen: "চেক-ইন হয়নি", seatTable: " আসনের টেবিল", yourOrder: "আপনার অর্ডার", live: "লাইভ", items: "আইটেম", billSoFar: "এখন পর্যন্ত বিল",
    track: "অর্ডার দেখুন", seatsNow: "টি আসন এখন খালি", seatsSub: "ফ্লোর প্ল্যান দেখুন বা টেবিল বুক করুন", rewardsSub: "প্রতিটি অর্ডারে পয়েন্ট পান",
    findTable: "আপনার টেবিল খুঁজুন", liveStatus: "লাইভ অবস্থা", updated: "আপডেট", justNow: "এইমাত্র", total: "মোট", available: "খালি", occupied: "ভরা",
    reserved: "রিজার্ভড", you: "আপনি", seats: "আসন", tables: "টেবিল", selectTable: "রিজার্ভ করতে খালি টেবিল বেছে নিন", planning: "পরের বার আসার পরিকল্পনা?",
    reserveCta: "টেবিল রিজার্ভ করুন", reserveTitle: "টেবিল রিজার্ভ করুন", reserveSub: "আপনার আসার তথ্য দিন।", date: "তারিখ", time: "সময়", guests: "অতিথি",
    guest: "জন", guestsW: "জন", preferred: "পছন্দের টেবিল", subject: "নিশ্চিতকরণ সাপেক্ষে", noTables: "এই সময়ে এত জনের টেবিল খালি নেই। অন্য সময় বেছে নিন।",
    contact: "যোগাযোগ", yourName: "আপনার নাম", phone: "মোবাইল নম্বর", request: "রিজার্ভেশনের অনুরোধ পাঠান", confirmedNote: "পাঠানোর পর রেস্টুরেন্ট নিশ্চিত করবে।",
    sent: "রিজার্ভেশনের অনুরোধ পাঠানো হয়েছে", sentSub: "রেস্টুরেন্ট শীঘ্রই নিশ্চিত করবে। এই কোডটি রাখুন:", myRes: "আপনার রিজার্ভেশন", back: "ফিরে যান",
    liveAvail: "লাইভ অবস্থা", book: "টেবিল বুকিং", noOrders: "এখনো কোনো অর্ডার নেই", noOrdersSub: "মেনু থেকে খাবার যোগ করুন, এখানে লাইভ অবস্থা দেখা যাবে।",
    closedMenu: "স্টাফ চেক-ইন করালে অর্ডার করা যাবে। এর মধ্যে মেনু দেখুন বা টেবিল রিজার্ভ করুন।", search: "খাবার খুঁজুন…",
    REQUESTED: "নিশ্চিতকরণের অপেক্ষায়", CONFIRMED: "নিশ্চিত", SEATED: "বসেছেন", CANCELLED: "বাতিল", NO_SHOW: "আসেননি" },
};

/* ---------- icons ---------- */
const P = {
  menu: <><path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v18" /><path d="M17 21V3c-2 0-4 2-4 6v5h4" /></>,
  seat: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
  bag: <><path d="M5 8h14l-1 13H6z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></>,
  gift: <path d="M12 3l9 9-9 9-9-9z" />,
  check: <path d="m5 12 5 5L20 7" />,
  chev: <path d="m9 6 6 6-6 6" />,
  chevDown: <path d="m6 9 6 6 6-6" />,
  arrow: <><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  back: <path d="m15 18-6-6 6-6" />,
};
const Ico = ({ k, s = 20, w = 1.9 }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{P[k]}</svg>;

/* ---------- helpers ---------- */
const pad = (n) => String(n).padStart(2, "0");
const dhakaNow = () => new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Dhaka" }));
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function dayOptions(lang) {
  const base = dhakaNow();
  return Array.from({ length: 14 }, (_, i) => {
    const d = new Date(base); d.setDate(base.getDate() + i);
    return { v: isoDay(d), l: d.toLocaleDateString(lang === "bn" ? "bn-BD" : "en-GB", { weekday: "short", day: "numeric", month: "short", year: i === 0 ? "numeric" : undefined }) };
  });
}
function timeOptions(day) {
  const now = dhakaNow(); const today = isoDay(now) === day; const out = [];
  for (let m = 11 * 60; m <= 22 * 60 + 30; m += 30) {
    if (today && m < now.getHours() * 60 + now.getMinutes() + 30) continue;
    const h = Math.floor(m / 60), mm = m % 60;
    out.push({ v: `${pad(h)}:${pad(mm)}`, l: `${((h + 11) % 12) + 1}:${pad(mm)} ${h < 12 ? "AM" : "PM"}` });
  }
  return out;
}
const fmtWhen = (iso, lang) => new Date(iso).toLocaleString(lang === "bn" ? "bn-BD" : "en-GB", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Dhaka" });
const ago = (iso, x) => { const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000)); return s < 45 ? x.justNow : `${Math.round(s / 60)} min`; };

export default function GuestMenu() {
  const { qr } = useParams();
  const { t, lang, setLang } = useLang();
  const x = X[lang] || X.en;
  const toast = useToast();
  const [info, setInfo] = useState(null);
  const [fatal, setFatal] = useState(null);
  const [guest, setGuest] = useState(localStorage.getItem(`rnx_guest_${qr}`));
  const [closed, setClosed] = useState(null);
  const [sess, setSess] = useState(null);
  const [cat, setCat] = useState("popular");
  const [q, setQ] = useState("");
  const [cart, setCart] = useState(() => JSON.parse(localStorage.getItem(`rnx_cart_${qr}`) || "[]"));
  const [tab, setTab] = useState("menu");          // menu | seating | reserve | order | rewards | cart
  const [sheet, setSheet] = useState(null);
  const [placed, setPlaced] = useState(null);
  const [orderNote, setOrderNote] = useState("");
  const [idem, setIdem] = useState(newKey());
  const [busy, setBusy] = useState(false);
  const [join, setJoin] = useState(false);
  const [seating, setSeating] = useState(null);
  const [prefTable, setPrefTable] = useState(null);

  const custKey = info ? `rnx_cust_${info.restaurant.name}` : null;
  const custToken = custKey ? localStorage.getItem(custKey) : null;
  const H = useCallback((extra = {}) => ({ ...(guest && { "X-Guest-Token": guest }), ...(custToken && { "X-Customer-Token": custToken }), ...extra }), [guest, custToken]);
  const call = useCallback((path, opts = {}) => api(`/public${path}`, { auth: false, ...opts, headers: { ...H(), ...(opts.headers || {}) } }), [H]);

  useEffect(() => { localStorage.setItem(`rnx_cart_${qr}`, JSON.stringify(cart)); }, [cart, qr]);
  useEffect(() => { window.scrollTo(0, 0); }, [tab]);

  useEffect(() => { api(`/public/qr/${qr}`, { auth: false }).then(setInfo).catch((e) => setFatal(e.message)); }, [qr]);
  const startSession = useCallback(async () => {
    if (!info) return;
    try {
      const ck = localStorage.getItem(`rnx_cust_${info.restaurant.name}`);
      const r = await api(`/public/qr/${qr}/session`, { method: "POST", auth: false, body: { restore_token: localStorage.getItem(`rnx_guest_${qr}`) },
        headers: ck ? { "X-Customer-Token": ck } : {} });
      localStorage.setItem(`rnx_guest_${qr}`, r.guest_token);
      setGuest(r.guest_token); setClosed(null);
    } catch (e) { setClosed(e.message); }
  }, [info, qr]);
  useEffect(() => { startSession(); }, [startSession]);

  const loadSession = useCallback(async () => {
    if (!guest) return;
    try { setSess(await call("/session")); }
    catch (e) { if (e.status === 401) { localStorage.removeItem(`rnx_guest_${qr}`); setGuest(null); startSession(); } }
  }, [guest, call, qr, startSession]);
  const loadSeating = useCallback(() => api(`/public/qr/${qr}/seating`, { auth: false }).then(setSeating).catch(() => {}), [qr]);
  useEffect(() => {
    loadSession(); loadSeating();
    const iv = setInterval(() => { if (document.visibilityState === "visible") { loadSession(); loadSeating(); } }, 10000);
    return () => clearInterval(iv);
  }, [loadSession, loadSeating]);

  useEffect(() => {
    if (!guest || !info || !sess) return undefined;
    if (custToken && !sess.customer) call("/me/link", { method: "POST", body: {} }).then(loadSession).catch(() => localStorage.removeItem(custKey));
    if (!custToken && !sess.customer && !sessionStorage.getItem(`rnx_join_seen_${qr}`)) {
      const tm = setTimeout(() => { setJoin(true); sessionStorage.setItem(`rnx_join_seen_${qr}`, "1"); }, 4000);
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
  const sc = info ? Math.round(sub * info.policy.service_charge_bp / 10000) : 0;
  const vat = info ? Math.round((sub + sc) * info.policy.vat_rate_bp / 10000) : 0;
  const canOrder = !closed && !!guest && sess && sess.table_state !== "CLOSED";

  const quickAdd = (m) => {
    if (!m.is_available || !canOrder) return;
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
      setPlaced(r.order); setCart([]); setOrderNote(""); setIdem(newKey()); setTab("order"); loadSession(); loadSeating();
    } catch (e) {
      toast(e.message, "err");
      if (e.code === "ITEM_SOLD_OUT") api(`/public/qr/${qr}`, { auth: false }).then(setInfo);
    } finally { setBusy(false); }
  };
  const request = async (type, msg) => {
    try { const r = await call("/requests", { method: "POST", body: { type } }); toast(r.repeat_count > 1 ? `${msg} (reminded ×${r.repeat_count})` : msg); loadSession(); } catch (e) { toast(e.message, "err"); }
  };

  if (fatal) return <div className="gx"><div className="gx-app"><div className="empty" style={{ paddingTop: 96 }}><b>{fatal}</b>Please ask a member of staff for help.</div></div></div>;
  if (!info) return <div className="gx"><div className="gx-app"><div className="page-loading"><span className="spin" /></div></div></div>;

  const myCard = sess?.customer;
  const orders = sess?.orders || [];
  const itemCount = orders.reduce((a, o) => a + o.items.filter((i) => i.status !== "CANCELLED").reduce((b, i) => b + i.qty, 0), 0);
  const total = Math.round((sub + sc + vat) / 100) * 100;
  const topTab = tab === "reserve" ? "seating" : tab === "rewards" || tab === "cart" ? "" : tab;
  const subline = tab === "seating" ? x.liveAvail : tab === "reserve" ? x.book : `${x.table} ${info.table.code}`;
  const goReserve = (tableId = null) => { setPrefTable(tableId); setTab("reserve"); };

  return (
    <div className="gx">
      <div className="gx-app">
        <header className="gx-head">
          <div className="gx-logo">{info.restaurant.name.charAt(0)}</div>
          <div className="gx-head-txt">
            <h1>{info.restaurant.name}</h1>
            <div className="gx-subline"><span>{(info.restaurant.branch || "").split("·").pop().trim()}</span><i /><span>{subline}</span></div>
          </div>
          <button className="gx-lang" onClick={() => setLang(lang === "bn" ? "en" : "bn")} aria-label="Switch language">BN / EN</button>
        </header>

        {tab !== "rewards" && tab !== "cart" && (
          <nav className="gx-tabs" role="tablist">
            {[["menu", x.menu], ["seating", x.seating], ["order", x.myOrder]].map(([k, l]) => (
              <button key={k} role="tab" aria-selected={topTab === k} className={topTab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>))}
          </nav>
        )}

        <main className="gx-body">
          {tab === "menu" && <>
            <section className="gx-card gx-dining">
              <div>
                <h2>{x.dining} {info.table.code}</h2>
                <div className="gx-row">
                  {canOrder ? <span className="gx-pill ok"><i />{x.checkedIn}</span> : <span className="gx-pill warn"><i />{x.notOpen}</span>}
                  <span className="gx-muted">{info.table.capacity}{x.seatTable}</span>
                </div>
              </div>
              {canOrder && <span className="gx-check"><Ico k="check" s={26} w={2.4} /></span>}
            </section>
            {!canOrder && <div className="gx-note">{closed || x.closedMenu}</div>}

            {orders.length > 0 && (
              <section className="gx-card">
                <div className="gx-row between"><h2>{x.yourOrder}</h2><span className="gx-pill ok"><i />{x.live}</span></div>
                <div className="gx-muted gx-dotline"><span>{itemCount} {itemCount === 1 && lang !== "bn" ? "item" : x.items}</span><i /><span>{x.billSoFar}</span></div>
                <div className="gx-row between" style={{ marginTop: 10 }}>
                  <span className="gx-amount">{tk(sess.bill?.total || 0)}</span>
                  <button className="gx-link" onClick={() => setTab("order")}>{x.track} <Ico k="chev" s={16} w={2.2} /></button>
                </div>
              </section>
            )}

            {canOrder && (
              <div className="gx-actions">
                <button onClick={() => request("CALL_WAITER", lang === "bn" ? "ওয়েটার আসছে" : "A waiter is on the way")}>{t("call_waiter")}</button>
                <button onClick={() => request("WATER", lang === "bn" ? "পানি আসছে" : "Water is on the way")}>{t("water")}</button>
                <button onClick={() => request("BILL_REQUEST", lang === "bn" ? "বিল আসছে" : "Your bill is on the way")}>{t("request_bill")}</button>
              </div>
            )}

            {seating && (
              <button className="gx-card gx-nav-card" onClick={() => setTab("seating")}>
                <div><h2 className="gx-green">{seating.seats_available} {x.seatsNow}</h2><div className="gx-muted">{x.seatsSub}</div></div>
                <Ico k="chev" s={22} w={2.2} />
              </button>
            )}

            <label className="gx-search"><Ico k="search" s={18} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={x.search} aria-label="Search menu" /></label>
            <div className="gx-chips">
              <button className={cat === "popular" && !q ? "on" : ""} onClick={() => { setCat("popular"); setQ(""); }}>{t("popular")}</button>
              {info.menu.categories.map((c) => <button key={c.id} className={cat === c.id && !q ? "on" : ""} onClick={() => { setCat(c.id); setQ(""); }}>{lang === "bn" && c.name_bn ? c.name_bn : c.name_en}</button>)}
            </div>
            <div className="gx-list">
              {list.map((m) => <Dish key={m.id} m={m} name={name} desc={desc} t={t} canAdd={canOrder} inCart={cart.filter((l) => l.menu_item_id === m.id).reduce((a, l) => a + l.qty, 0)}
                onOpen={() => setSheet({ m, st: initialSel(m) })} onQuick={() => quickAdd(m)} />)}
              {!list.length && <div className="empty"><b>{q ? `No dishes match “${q}”` : "Nothing here yet"}</b></div>}
            </div>

            <button className="gx-card gx-nav-card" onClick={() => setTab("rewards")}>
              <div><h2>{myCard ? `${myCard.balance} ${t("points")}` : t("rewards")}</h2><div className="gx-muted">{myCard ? `${myCard.tier?.name || ""} · ${myCard.card_number}` : x.rewardsSub}</div></div>
              <Ico k="chev" s={22} w={2.2} />
            </button>
          </>}

          {tab === "seating" && <Seating data={seating} x={x} onPick={(tb) => goReserve(tb.id)} onReserve={() => goReserve()} />}
          {tab === "reserve" && <Reserve qr={qr} x={x} lang={lang} custToken={custToken} prefTable={prefTable} onBack={() => setTab("seating")} onDone={loadSeating} />}
          {tab === "order" && <MyOrder orders={orders} bill={sess?.bill} x={x} t={t} lang={lang} canOrder={canOrder} request={request} onMenu={() => setTab("menu")} />}
          {tab === "rewards" && (myCard
            ? <CardScreen call={call} t={t} lang={lang} onBack={() => setTab("menu")} onLogout={() => { localStorage.removeItem(custKey); setTab("menu"); loadSession(); }} />
            : <JoinPanel call={call} t={t} disabled={!guest} onJoined={(r) => { localStorage.setItem(custKey, r.customer_token); setSess((s) => ({ ...(s || {}), customer: r.card })); toast(r.created ? `Card ${r.card.card_number} · ${r.card.balance} welcome points` : `Welcome back · ${r.card.balance} points`); loadSession(); }} />)}
          {tab === "cart" && (
            <CartView cart={cart} setCart={setCart} lang={lang} t={t} sub={sub} sc={sc} vat={vat} total={total} info={info} orderNote={orderNote} setOrderNote={setOrderNote}
              myCard={myCard} onJoin={() => setJoin(true)} onBack={() => setTab("menu")} />
          )}
        </main>

        {tab === "cart" && cart.length > 0 && <button className="gx-cartbar" disabled={busy} onClick={place}><span style={{ flex: 1, textAlign: "left" }}>{busy ? "…" : t("place")}</span><span className="num">{tk(total)}</span></button>}
        {tab !== "cart" && cartN > 0 && !sheet && <button className="gx-cartbar" onClick={() => setTab("cart")}><span className="q">{cartN}</span><span style={{ flex: 1, textAlign: "left" }}>{t("view_cart")}</span><span className="num">{tk(sub)}</span></button>}

        <nav className="gx-bottom">
          {[["menu", "menu", x.menu], ["seating", "seat", x.seating], ["order", "bag", x.orders], ["rewards", "gift", x.rewards]].map(([k, ic, l]) => {
            const on = (k === "seating" && tab === "reserve") || tab === k || (k === "order" && tab === "cart");
            return <button key={k} className={on ? "on" : ""} onClick={() => setTab(k)}><Ico k={ic} s={22} /><span>{l}</span></button>;
          })}
        </nav>

        {sheet && (
          <>
            <div className="sheet-bg" onClick={() => setSheet(null)} />
            <div className="sheet anim">
              <button className="x" aria-label="Close" onClick={() => setSheet(null)}>×</button>
              <div className="sb">
                <Thumb src={sheet.m.image_url} w={960} className="hero" alt={sheet.m.name_en} />
                <div style={{ padding: 16 }}>
                  <div style={{ fontSize: 19, fontWeight: 600 }}>{name(sheet.m)}</div>
                  <div className="row" style={{ marginTop: 4 }}><span className="num" style={{ fontWeight: 600 }}>{sheet.m.variants.length > 1 ? `${t("from")} ` : ""}{tk(sheet.m.price_from_paisa)}</span><Tags m={sheet.m} /></div>
                  <p style={{ color: "var(--ink-600)", margin: "10px 0 0" }}>{desc(sheet.m)}</p>
                  {sheet.m.allergens && <div className="small" style={{ marginTop: 8, color: "var(--warn)" }}>{t("allergens")}: {sheet.m.allergens} — {t("tell_staff")}</div>}
                  {sheet.m.image_credit && <div className="credit" style={{ marginTop: 8 }}>{sheet.m.image_credit}</div>}
                  {!canOrder && <div className="gx-note" style={{ marginTop: 12 }}>{x.closedMenu}</div>}
                </div>
                {canOrder && <OptionsBody m={sheet.m} st={sheet.st} setSt={(st) => setSheet({ ...sheet, st })} lang={lang} t={t} />}
              </div>
              {canOrder && <div className="sf"><QtyAdd m={sheet.m} st={sheet.st} setSt={(st) => setSheet({ ...sheet, st })} t={t}
                onAdd={() => { setCart([...cart, toLine(sheet.m, sheet.st)]); toast(`${name(sheet.m)} added`); setSheet(null); }} /></div>}
            </div>
          </>
        )}

        {placed && (
          <>
            <div className="sheet-bg" />
            <div className="sheet short" style={{ padding: 24 }}>
              <h2>{t("order_sent")}</h2>
              <p className="muted" style={{ margin: "6px 0 16px" }}>#{placed.public_no.slice(-4)} · {x.table} {info.table.code}</p>
              {!myCard && <button className="gx-btn ghost" style={{ marginBottom: 8 }} onClick={() => { setPlaced(null); setTab("rewards"); }}>{t("earn_points")}</button>}
              <button className="gx-btn" onClick={() => setPlaced(null)}>{t("track")}</button>
            </div>
          </>
        )}

        {join && !myCard && (
          <>
            <div className="sheet-bg" onClick={() => setJoin(false)} />
            <div className="sheet short anim" style={{ padding: "24px 16px 16px" }}>
              <button className="x" aria-label="Close" onClick={() => setJoin(false)}>×</button>
              <JoinPanel call={call} t={t} compact onSkip={() => setJoin(false)} disabled={!guest}
                onJoined={(r) => { localStorage.setItem(custKey, r.customer_token); setJoin(false); setSess((s) => ({ ...(s || {}), customer: r.card })); toast(r.created ? `Card ${r.card.card_number} · ${r.card.balance} welcome points` : `Welcome back · ${r.card.balance} points`); loadSession(); }} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const TAG_TEXT = { popular: "Popular", veg: "Vegetarian", spicy: "Spicy", new: "New", halal: "Halal" };
function Tags({ m }) {
  const tags = m.tags.filter((k) => TAG_TEXT[k]);
  return tags.length ? <span className="gx-tags">{tags.map((k) => TAG_TEXT[k]).join(" · ")}</span> : null;
}

function Dish({ m, name, desc, t, onOpen, onQuick, inCart, canAdd }) {
  return (
    <article className="gx-card gx-dish" onClick={onOpen} style={{ opacity: m.is_available ? 1 : 0.55 }}>
      <div className="gx-dish-txt">
        <h3>{name(m)}</h3>
        <p>{desc(m)}</p>
        <Tags m={m} />
        <div className="gx-price">
          {m.variants.length > 1 && <small>{t("from")} </small>}{tk(m.price_from_paisa)}
          {inCart > 0 && <span className="gx-incart">{inCart} in cart</span>}
          {!m.is_available && <span className="gx-incart sold">{t("sold_out")}</span>}
        </div>
      </div>
      <div className="gx-dish-img">
        <Thumb src={m.image_url} w={320} alt={m.name_en} />
        {canAdd && m.is_available && <button className="gx-add" onClick={(e) => { e.stopPropagation(); onQuick(); }} aria-label={`Add ${m.name_en}`}>+</button>}
      </div>
    </article>
  );
}

function SeatGlyph({ n, filled }) {
  const cells = Math.min(Math.max(n, 2), 8);
  return <span className={`gx-seats ${filled ? "filled" : ""} c${cells > 4 ? 3 : 2}`}>{Array.from({ length: cells }, (_, i) => <i key={i} />)}</span>;
}

function Seating({ data, x, onPick, onReserve }) {
  if (!data) return <div className="page-loading"><span className="spin" /></div>;
  const c = data.counts;
  return (
    <>
      <h2 className="gx-title">{x.findTable}</h2>
      <div className="gx-live"><i />{x.liveStatus} · {x.updated} {ago(data.updated_at, x)}</div>
      <div className="gx-stats">
        <div><b>{c.total}</b><span>{x.total}</span></div>
        <div className="ok"><b>{c.available}</b><span>{x.available}</span></div>
        <div className="err"><b>{c.occupied}</b><span>{x.occupied}</span></div>
        <div className="warn"><b>{c.reserved}</b><span>{x.reserved}</span></div>
      </div>
      {data.areas.map((a) => (
        <section key={a.name} className="gx-card">
          <div className="gx-row between"><h2>{a.name}</h2><span className="gx-muted">{a.tables.length} {x.tables}</span></div>
          <div className="gx-muted" style={{ marginTop: 2 }}>{x.selectTable}</div>
          <div className="gx-floor">
            {a.tables.map((tb) => (
              <button key={tb.id} className={`gx-tile ${tb.status} ${tb.you ? "you" : ""}`} disabled={tb.status !== "available"} onClick={() => onPick(tb)}
                aria-label={`${tb.code}, ${x[tb.status]}, ${tb.capacity} ${x.seats}`}>
                <div><b>{tb.code}{tb.you ? ` · ${x.you}` : ""}</b><span>{x[tb.status]}</span></div>
                <div className="gx-tile-r"><SeatGlyph n={tb.capacity} filled={tb.status === "occupied"} /><small>{tb.capacity} {x.seats}</small></div>
              </button>
            ))}
          </div>
        </section>
      ))}
      <section className="gx-card">
        <h2>{x.planning}</h2>
        <button className="gx-btn" style={{ marginTop: 14 }} onClick={onReserve}>{x.reserveCta} <Ico k="arrow" s={18} w={2.2} /></button>
      </section>
    </>
  );
}

function Select({ label, value, onChange, options }) {
  return (
    <label className="gx-field"><span>{label}</span>
      <div className="gx-select"><select value={value} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</select><Ico k="chevDown" s={18} w={2.2} /></div>
    </label>
  );
}

function Reserve({ qr, x, lang, custToken, prefTable, onBack, onDone }) {
  const toast = useToast();
  const days = useMemo(() => dayOptions(lang), [lang]);
  const firstDay = timeOptions(days[0].v).length ? days[0].v : days[1].v;
  const [day, setDay] = useState(firstDay);
  const times = useMemo(() => timeOptions(day), [day]);
  const [at, setAt] = useState(() => (timeOptions(firstDay).find((o) => o.v === "20:00") || timeOptions(firstDay)[0])?.v);
  const [guests, setGuests] = useState("2");
  const [avail, setAvail] = useState(null);
  const [tableId, setTableId] = useState(prefTable);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [mine, setMine] = useState(() => JSON.parse(localStorage.getItem(`rnx_res_${qr}`) || "[]"));

  useEffect(() => { if (!times.some((o) => o.v === at)) setAt(times[0]?.v); }, [times]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    api(`/public/qr/${qr}/reservation-contact`, { auth: false, headers: custToken ? { "X-Customer-Token": custToken } : {} })
      .then((r) => { if (r.name) setName((v) => v || r.name); if (r.phone) setPhone((v) => v || r.phone); }).catch(() => {});
  }, [qr, custToken]);
  useEffect(() => {
    if (!at) return;
    setAvail(null);
    api(`/public/qr/${qr}/availability?day=${day}&at=${at}&guests=${guests}`, { auth: false })
      .then((r) => { setAvail(r.tables); setTableId((cur) => (r.tables.some((tb) => tb.id === cur) ? cur : r.tables[0]?.id || null)); })
      .catch((e) => { setAvail([]); toast(e.message, "err"); });
  }, [qr, day, at, guests]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // refresh the status of saved reservations
    mine.forEach((m) => api(`/public/qr/${qr}/reservations/${m.code}`, { auth: false })
      .then((r) => setMine((list) => { const nl = list.map((i) => (i.code === r.code ? r : i)); localStorage.setItem(`rnx_res_${qr}`, JSON.stringify(nl)); return nl; })).catch(() => {}));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    if (name.trim().length < 2) return toast(lang === "bn" ? "আপনার নাম লিখুন" : "Enter your name", "err");
    if (!/^(\+?880|0)?1\d{9}$/.test(phone.replace(/[\s-]/g, ""))) return toast(lang === "bn" ? "সঠিক মোবাইল নম্বর দিন (01XXXXXXXXX)" : "Enter a valid mobile number (01XXXXXXXXX)", "err");
    setBusy(true);
    try {
      const r = await api(`/public/qr/${qr}/reservations`, { method: "POST", auth: false, headers: custToken ? { "X-Customer-Token": custToken } : {},
        body: { day, at, guests: Number(guests), table_id: tableId, name: name.trim(), phone } });
      const nl = [r, ...mine].slice(0, 5);
      setMine(nl); localStorage.setItem(`rnx_res_${qr}`, JSON.stringify(nl)); setDone(r); onDone();
    } catch (e) { toast(e.message, "err"); } finally { setBusy(false); }
  };

  if (done) return (
    <>
      <button className="gx-back" onClick={onBack}><Ico k="back" s={18} w={2.2} />{x.back}</button>
      <section className="gx-card gx-done">
        <span className="gx-done-ic"><Ico k="check" s={28} w={2.4} /></span>
        <h2>{x.sent}</h2>
        <p className="gx-muted">{x.sentSub}</p>
        <div className="gx-code">{done.code}</div>
        <div className="gx-summary">
          <div><span>{x.date}</span><b>{fmtWhen(done.reserved_for, lang)}</b></div>
          <div><span>{x.guests}</span><b>{done.guests}</b></div>
          {done.table && <div><span>{x.preferred}</span><b>{done.table.code}{done.table.area ? ` · ${done.table.area}` : ""}</b></div>}
          <div><span>Status</span><b>{x[done.status]}</b></div>
        </div>
      </section>
      <button className="gx-btn ghost" onClick={() => setDone(null)}>{x.reserveCta}</button>
    </>
  );

  const selected = avail?.find((tb) => tb.id === tableId);
  return (
    <>
      <h2 className="gx-title">{x.reserveTitle}</h2>
      <p className="gx-muted" style={{ margin: "2px 0 16px" }}>{x.reserveSub}</p>
      <section className="gx-card">
        <Select label={x.date} value={day} onChange={setDay} options={days.filter((d) => timeOptions(d.v).length)} />
        <Select label={x.time} value={at || ""} onChange={setAt} options={times} />
        <Select label={x.guests} value={guests} onChange={setGuests} options={Array.from({ length: 12 }, (_, i) => ({ v: String(i + 1), l: `${i + 1} ${i ? x.guestsW : x.guest}` }))} />
      </section>
      <section className="gx-card">
        <div className="gx-label">{x.preferred}</div>
        {avail === null ? <div className="page-loading" style={{ minHeight: 80 }}><span className="spin" /></div>
          : !avail.length ? <div className="gx-note">{x.noTables}</div> : <>
            {selected && <div className="gx-pick on"><div><b>{selected.code}{selected.area ? ` · ${selected.area}` : ""}</b><span>{selected.capacity} {x.seats} · {x.subject}</span></div><Ico k="check" s={22} w={2.4} /></div>}
            <div className="gx-pick-list">{avail.filter((tb) => tb.id !== tableId).slice(0, 8).map((tb) => (
              <button key={tb.id} className="gx-pick-chip" onClick={() => setTableId(tb.id)}>{tb.code}<small>{tb.capacity} {x.seats}</small></button>))}</div>
          </>}
      </section>
      <section className="gx-card">
        <h2 style={{ marginBottom: 12 }}>{x.contact}</h2>
        <input className="gx-input" placeholder={x.yourName} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        <div className="gx-input gx-phone"><span>+880</span><input inputMode="tel" placeholder={x.phone} value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" /></div>
      </section>
      <button className="gx-btn" disabled={busy || !avail?.length} onClick={submit}>{busy ? "…" : x.request} <Ico k="arrow" s={18} w={2.2} /></button>
      <p className="gx-muted gx-small" style={{ margin: "8px 4px 20px" }}>{x.confirmedNote}</p>
      {mine.length > 0 && (
        <section className="gx-card">
          <h2>{x.myRes}</h2>
          {mine.map((r) => (
            <div key={r.code} className="gx-res"><div><b>{fmtWhen(r.reserved_for, lang)}</b><span>{r.guests} {x.guestsW}{r.table ? ` · ${r.table.code}` : ""} · {r.code}</span></div>
              <span className={`gx-pill ${r.status === "CONFIRMED" || r.status === "SEATED" ? "ok" : r.status === "REQUESTED" ? "warn" : "err"}`}><i />{x[r.status]}</span></div>
          ))}
        </section>
      )}
    </>
  );
}

function MyOrder({ orders, bill, x, t, lang, canOrder, request, onMenu }) {
  if (!orders.length) return (
    <section className="gx-card" style={{ textAlign: "center", padding: "32px 20px" }}>
      <h2>{x.noOrders}</h2><p className="gx-muted">{x.noOrdersSub}</p>
      <button className="gx-btn" style={{ marginTop: 14 }} onClick={onMenu}>{x.menu}</button>
    </section>
  );
  return (
    <>
      {orders.map((o) => (
        <section key={o.id} className="gx-card">
          <div className="gx-row between"><h2>#{o.public_no.slice(-4)}</h2><Status s={o.status} /></div>
          <div className="gx-lines">{o.items.map((i, k) => (
            <div key={k} className="gx-line"><span>{i.qty}× {lang === "bn" && i.name_bn ? i.name_bn : i.name}{i.detail && <small>{i.detail}</small>}</span><Status s={i.status} /></div>))}</div>
        </section>
      ))}
      {bill && (
        <section className="gx-card">
          <div className="gx-summary">
            <div><span>{t("subtotal")}</span><b>{tk(bill.subtotal)}</b></div>
            {bill.service_charge > 0 && <div><span>{t("service")}</span><b>{tk(bill.service_charge)}</b></div>}
            <div><span>{t("vat")}</span><b>{tk(bill.vat)}</b></div>
            <div className="big"><span>{x.billSoFar}</span><b>{tk(bill.total)}</b></div>
          </div>
        </section>
      )}
      {canOrder && <div className="gx-actions">
        <button onClick={() => request("CALL_WAITER", lang === "bn" ? "ওয়েটার আসছে" : "A waiter is on the way")}>{t("call_waiter")}</button>
        <button onClick={() => request("WATER", lang === "bn" ? "পানি আসছে" : "Water is on the way")}>{t("water")}</button>
        <button onClick={() => request("BILL_REQUEST", lang === "bn" ? "বিল আসছে" : "Your bill is on the way")}>{t("request_bill")}</button>
      </div>}
    </>
  );
}

function CartView({ cart, setCart, lang, t, sub, sc, vat, total, info, orderNote, setOrderNote, myCard, onJoin, onBack }) {
  return (
    <>
      <button className="gx-back" onClick={onBack}><Ico k="back" s={18} w={2.2} />{t("cart")}</button>
      {cart.map((l, i) => (
        <section key={l.key} className="gx-card">
          <div style={{ fontWeight: 600 }}>{lang === "bn" && l.name_bn ? l.name_bn : l.name}</div>
          {l.detail && <div className="gx-muted gx-small">{l.detail}</div>}
          {l.note && <div className="gx-small" style={{ color: "var(--warn)" }}>Note: {l.note}</div>}
          <div className="gx-row between" style={{ marginTop: 10 }}>
            <div className="qty"><button aria-label="Less" onClick={() => setCart(cart.flatMap((y, j) => (j !== i ? [y] : y.qty <= 1 ? [] : [{ ...y, qty: y.qty - 1 }])))}>−</button><span>{l.qty}</span><button aria-label="More" onClick={() => setCart(cart.map((y, j) => (j === i ? { ...y, qty: y.qty + 1 } : y)))}>+</button></div>
            <b className="num">{tk(l.unit * l.qty)}</b>
          </div>
        </section>
      ))}
      {!cart.length && <div className="empty"><b>{lang === "bn" ? "কার্ট খালি" : "Your cart is empty"}</b></div>}
      {cart.length > 0 && <>
        <section className="gx-card"><div className="gx-summary">
          <div><span>{t("subtotal")}</span><b>{tk(sub)}</b></div>
          {sc > 0 && <div><span>{t("service")}</span><b>{tk(sc)}</b></div>}
          <div><span>{t("vat")} {info.policy.vat_rate_bp / 100}%</span><b>{tk(vat)}</b></div>
          <div className="big"><span>{t("total")}</span><b>{tk(total)}</b></div>
        </div></section>
        <label className="gx-field"><span>{t("order_note")}</span><input className="gx-input" value={orderNote} maxLength={500} onChange={(e) => setOrderNote(e.target.value)} /></label>
        {myCard ? <div className="gx-note ok">{lang === "bn" ? "এই অর্ডারে পয়েন্ট জমা হবে" : `This order earns points on card ${myCard.card_number}`}</div>
          : <button className="gx-link" onClick={onJoin}>{t("earn_points")} <Ico k="chev" s={16} w={2.2} /></button>}
      </>}
    </>
  );
}

function JoinPanel({ call, t, onJoined, onSkip, compact, disabled }) {
  const toast = useToast();
  const [kind, setKind] = useState("WHATSAPP");
  const [value, setValue] = useState("");
  const [name, setName] = useState("");
  const [mkt, setMkt] = useState(true);
  const [sent, setSent] = useState(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => { setBusy(true); try { setSent(await call("/otp/start", { method: "POST", body: { kind, value } })); } catch (e) { toast(e.message, "err"); } finally { setBusy(false); } };
  const verify = async () => { setBusy(true); try { onJoined(await call("/otp/verify", { method: "POST", body: { kind, value, code, name: name || null, marketing_opt_in: mkt } })); } catch (e) { toast(e.message, "err"); } finally { setBusy(false); } };
  const body = (
    <>
      <h2 className="gx-title" style={{ fontSize: compact ? 20 : 24 }}>{t("join_title")}</h2>
      <p className="gx-muted" style={{ margin: "6px 0 16px" }}>{t("join_sub")}</p>
      {disabled ? <div className="gx-note">{t("table_closed")}. {t("ask_staff")}</div> : !sent ? (
        <>
          <div className="gx-seg">{[["WHATSAPP", t("whatsapp")], ["EMAIL", t("email")]].map(([k, l]) => <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{l}</button>)}</div>
          <input className="gx-input" type={kind === "EMAIL" ? "email" : "tel"} inputMode={kind === "EMAIL" ? "email" : "tel"} value={value} onChange={(e) => setValue(e.target.value)}
            placeholder={kind === "EMAIL" ? "you@gmail.com" : "01XXXXXXXXX"} aria-label={kind === "EMAIL" ? t("email") : t("whatsapp")} />
          <button className="gx-btn" disabled={busy || value.length < 5} onClick={send}>{busy ? "…" : t("send_code")}</button>
          {onSkip && <button className="gx-btn ghost" style={{ marginTop: 8 }} onClick={onSkip}>{t("skip")}</button>}
        </>
      ) : (
        <>
          <p className="gx-small" style={{ marginTop: 0 }}>{t("code_sent")} <b>{sent.to}</b></p>
          {sent.dev_code && <div className="gx-note" style={{ marginBottom: 12 }}>Demo mode: your code is <b className="otp-demo">{sent.dev_code}</b>.</div>}
          <input className="gx-input otp-inp" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="000000" aria-label="Verification code" />
          <input className="gx-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("your_name")} />
          <label className="gx-row gx-small" style={{ margin: "4px 0 14px", alignItems: "flex-start" }}><input type="checkbox" checked={mkt} onChange={(e) => setMkt(e.target.checked)} /> {t("marketing")}</label>
          <button className="gx-btn" disabled={busy || code.length !== 6} onClick={verify}>{busy ? "…" : t("verify")}</button>
          <button className="gx-btn ghost" style={{ marginTop: 8 }} onClick={() => { setSent(null); setCode(""); }}>{t("send_code")}</button>
        </>
      )}
    </>
  );
  return compact ? body : <section className="gx-card">{body}</section>;
}

function CardScreen({ call, t, lang, onBack, onLogout }) {
  const toast = useToast();
  const [c, setC] = useState(null);
  const load = useCallback(() => call("/me").then(setC).catch((e) => { toast(e.message, "err"); onLogout(); }), [call]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  if (!c) return <div className="page-loading"><span className="spin" /></div>;
  return (
    <>
      <button className="gx-back" onClick={onBack}><Ico k="back" s={18} w={2.2} />{t("rewards")}</button>
      <div className="gx-loyal">
        <div className="gx-row between"><span style={{ fontWeight: 600 }}>{c.name || "Member"}</span><span className="gx-tier"><i style={{ background: c.tier?.color }} />{c.tier?.name}</span></div>
        <div className="gx-pts"><b className="num">{c.balance}</b><span>{t("points")} · {t("worth")} {tk(c.value_paisa)}</span></div>
        <div className="gx-cardno">{c.card_number}</div>
      </div>
      {c.next_tier && <section className="gx-card"><div className="gx-row between gx-small"><span className="gx-muted">{c.next_tier.needs} {t("next_tier")} {c.next_tier.name}</span><span className="num gx-muted">{c.next_tier.progress_pct}%</span></div>
        <div className="gx-progress"><i style={{ width: `${c.next_tier.progress_pct}%` }} /></div></section>}
      <section className="gx-card">
        <h2>{t("offers_for_you")}</h2>
        {c.offers.map((o) => (
          <div key={o.id} className={`gx-offer ${o.eligible ? "ok" : ""}`}><b>{o.title}</b><span>{o.description}</span>
            <small>{o.eligible ? (lang === "bn" ? "বিল দেওয়ার সময় ক্যাশিয়ারকে বলুন" : "Ask the cashier to apply it when you pay") : o.reason}</small></div>))}
        {!c.offers.length && <p className="gx-muted">No offers right now.</p>}
      </section>
      <section className="gx-card">
        <h2>{lang === "bn" ? "পয়েন্টের ইতিহাস" : "Points history"}</h2>
        {c.history.map((h, i) => <div key={i} className="gx-line"><span>{h.note || h.kind}</span><b className={`num ${h.points > 0 ? "up" : "down"}`}>{h.points > 0 ? "+" : ""}{h.points}</b></div>)}
        <p className="gx-muted gx-small" style={{ marginBottom: 0 }}>{t("show_staff")}</p>
      </section>
      <label className="gx-row gx-small" style={{ margin: "4px 4px 12px", alignItems: "flex-start" }}><input type="checkbox" checked={c.marketing_opt_in} onChange={async (e) => { await call("/me", { method: "PATCH", body: { marketing_opt_in: e.target.checked } }); load(); }} /> {t("marketing")}</label>
      <div className="gx-muted gx-small" style={{ margin: "0 4px" }}>{c.contact} · {c.visits} visit{c.visits === 1 ? "" : "s"}</div>
      <button className="gx-link" style={{ margin: "12px 4px" }} onClick={onLogout}>{lang === "bn" ? "এই ফোন থেকে কার্ড সরান" : "Remove card from this phone"}</button>
    </>
  );
}
