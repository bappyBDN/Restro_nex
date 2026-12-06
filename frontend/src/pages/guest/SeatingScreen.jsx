/* Seating + reservations. Request logic, validation and storage are unchanged from the original GuestMenu. */
import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { Ico } from "./icons";
import { useGuestToast } from "./kit";
import { Intro } from "./parts";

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
const ago = (iso, c) => { const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000)); return s < 45 ? c("justNow") : c("minAgo", { n: Math.round(s / 60) }); };

export function Seating({ data, c, table, onPick, onReserve }) {
  const intro = <Intro eyebrow={c("seatEyebrow")} title={c("seatTitle")} sub={c("seatSub")} />;
  if (!data) return <>{intro}<div className="gx-loading"><span className="gx-spin" /></div></>;
  const k = data.counts;
  const mine = data.areas.flatMap((a) => a.tables.map((tb) => ({ ...tb, area: a.name }))).find((tb) => tb.you);
  return (
    <>
      {intro}
      <section className="gx-feature gx-curtable">
        <span className="gx-curtable-no">{table.code}</span>
        <span className="gx-curtable-info">
          <span className="gx-feature-eyebrow">{c("seatedAt")}</span>
          <span className="gx-curtable-name">{c("tableN", { t: table.code })}</span>
          <span className="gx-curtable-meta">{[table.capacity && `${table.capacity} ${c("seats")}`, mine?.area].filter(Boolean).join(" · ")}</span>
        </span>
      </section>
      {data.areas.map((a) => (
        <section key={a.name} className="gx-box gx-room">
          <div className="gx-box-head">
            <h2 className="gx-box-title">{a.name}</h2>
            <span className="gx-box-meta"><span className="gx-live-dot" aria-hidden="true" /> {c("liveStatus")} · {ago(data.updated_at, c)}</span>
          </div>
          <ul className="gx-legend">
            <li><i className="available" aria-hidden="true" />{c("available")} {a.tables.filter((t) => t.status === "available").length}</li>
            <li><i className="occupied" aria-hidden="true" />{c("occupied")} {a.tables.filter((t) => t.status === "occupied").length}</li>
            {a.tables.some((t) => t.status === "reserved") && <li><i className="reserved" aria-hidden="true" />{c("reserved")} {a.tables.filter((t) => t.status === "reserved").length}</li>}
            <li><i className="you" aria-hidden="true" />{c("yourTable")}</li>
          </ul>
          <div className="gx-floor">
            {a.tables.map((tb) => (
              <button key={tb.id} type="button" className={`gx-tbl ${tb.status} ${tb.you ? "is-you" : ""}`} disabled={tb.you || tb.status !== "available"} onClick={() => onPick(tb)}
                aria-label={`${tb.code}, ${tb.you ? c("yourTable") : c(tb.status)}, ${tb.capacity} ${c("seats")}`}>
                <Ico k="seating" s={21} w={1.7} />
                <b>{tb.code}</b>
                <span className="gx-tbl-st">{tb.capacity} {c("seats")}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
      <p className="gx-onwood-hint">{c("selectTable")} · {c("total_")} {k.total} · {c("available")} {k.available}</p>
      <section className="gx-box gx-plan">
        <h2 className="gx-box-title">{c("planning")}</h2>
        <p className="gx-box-sub">{c("confirmedNote")}</p>
        <button type="button" className="gx-btn primary" onClick={onReserve}>{c("reserveCta")}<Ico k="arrow" s={18} /></button>
      </section>
    </>
  );
}

function Select({ label, value, onChange, options }) {
  return (
    <label className="gx-field"><span>{label}</span>
      <span className="gx-select"><select value={value} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</select><Ico k="chevDown" s={18} /></span>
    </label>
  );
}

export function Reserve({ qr, c, lang, custToken, prefTable, onBack, onDone }) {
  const toast = useGuestToast();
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
    if (name.trim().length < 2) return toast(c("enterName"), "err");
    if (!/^(\+?880|0)?1\d{9}$/.test(phone.replace(/[\s-]/g, ""))) return toast(c("enterPhone"), "err");
    setBusy(true);
    try {
      const r = await api(`/public/qr/${qr}/reservations`, { method: "POST", auth: false, headers: custToken ? { "X-Customer-Token": custToken } : {},
        body: { day, at, guests: Number(guests), table_id: tableId, name: name.trim(), phone } });
      const nl = [r, ...mine].slice(0, 5);
      setMine(nl); localStorage.setItem(`rnx_res_${qr}`, JSON.stringify(nl)); setDone(r); onDone();
    } catch (e) { toast(e.message, "err"); } finally { setBusy(false); }
  };

  const tone = (s) => (s === "CONFIRMED" || s === "SEATED" ? "ok" : s === "REQUESTED" ? "warn" : "err");
  if (done) return (
    <>
      <Intro eyebrow={c("reserveEyebrow")} title={c("sentRes")} onBack={onBack} backLabel={c("back")} />
      <section className="gx-box gx-done">
        <span className="gx-done-mark"><Ico k="check" s={26} w={2} /></span>
        <p>{c("sentResSub")}</p>
        <p className="gx-code">{done.code}</p>
        <dl className="gx-sum plain">
          <div><dt>{c("date")}</dt><dd>{fmtWhen(done.reserved_for, lang)}</dd></div>
          <div><dt>{c("guests")}</dt><dd>{done.guests}</dd></div>
          {done.table && <div><dt>{c("preferred")}</dt><dd>{done.table.code}{done.table.area ? ` · ${done.table.area}` : ""}</dd></div>}
          <div><dt>{c("status")}</dt><dd>{c(done.status)}</dd></div>
        </dl>
      </section>
      <button type="button" className="gx-btn onwood" onClick={() => setDone(null)}>{c("reserveCta")}</button>
    </>
  );

  const selected = avail?.find((tb) => tb.id === tableId);
  return (
    <>
      <Intro eyebrow={c("reserveEyebrow")} title={c("reserveTitle")} sub={c("reserveSub")} onBack={onBack} backLabel={c("back")} />
      <div className="gx-box gx-form">
        <Select label={c("date")} value={day} onChange={setDay} options={days.filter((d) => timeOptions(d.v).length)} />
        <div className="gx-form-2">
          <Select label={c("time")} value={at || ""} onChange={setAt} options={times} />
          <Select label={c("guests")} value={guests} onChange={setGuests} options={Array.from({ length: 12 }, (_, i) => ({ v: String(i + 1), l: `${i + 1} ${i ? c("guestMany") : c("guestOne")}` }))} />
        </div>
        <div className="gx-field"><span>{c("preferred")}</span>
          {avail === null ? <div className="gx-loading sm"><span className="gx-spin" /></div>
            : !avail.length ? <p className="gx-notice">{c("noTables")}</p> : (
              <div className="gx-picks" role="radiogroup" aria-label={c("preferred")}>
                {avail.slice(0, 9).map((tb) => (
                  <button key={tb.id} type="button" role="radio" aria-checked={tb.id === tableId} className="gx-pick" onClick={() => setTableId(tb.id)}>
                    <b>{tb.code}</b><small>{tb.capacity} {c("seats")}{tb.area ? ` · ${tb.area}` : ""}</small>
                  </button>))}
              </div>)}
          {selected && <small className="gx-field-hint">{selected.code} · {c("subject")}</small>}
        </div>
        <label className="gx-field"><span>{c("yourName")}</span><input className="gx-input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
        <label className="gx-field"><span>{c("phone")}</span><input className="gx-input" inputMode="tel" placeholder="01XXXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" /></label>
        <button type="button" className="gx-btn primary" disabled={busy || !avail?.length} onClick={submit}>{busy ? "…" : c("request")}<Ico k="arrow" s={18} /></button>
        <p className="gx-hint">{c("confirmedNote")}</p>
      </div>
      {mine.length > 0 && (
        <section className="gx-box">
          <h2 className="gx-box-title">{c("myRes")}</h2>
          <ul className="gx-res">
            {mine.map((r) => (
              <li key={r.code}><div><b>{fmtWhen(r.reserved_for, lang)}</b><small>{r.guests} {c("guestMany")}{r.table ? ` · ${r.table.code}` : ""} · {r.code}</small></div>
                <span className={`gx-pill ${tone(r.status)}`}>{c(r.status)}</span></li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
