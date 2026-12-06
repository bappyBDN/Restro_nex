/* Rewards: join (OTP) + card. API calls and payloads are unchanged from the original GuestMenu. */
import { useCallback, useEffect, useState } from "react";
import { tk } from "../../lib/format";
import { useGuestToast } from "./kit";
import { ScreenHead } from "./parts";

export function JoinPanel({ call, c, onJoined, onSkip, compact, disabled }) {
  const toast = useGuestToast();
  const [kind, setKind] = useState("WHATSAPP");
  const [value, setValue] = useState("");
  const [name, setName] = useState("");
  const [mkt, setMkt] = useState(true);
  const [sent, setSent] = useState(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => { setBusy(true); try { setSent(await call("/otp/start", { method: "POST", body: { kind, value } })); } catch (e) { toast(e.message, "err"); } finally { setBusy(false); } };
  const verify = async () => { setBusy(true); try { onJoined(await call("/otp/verify", { method: "POST", body: { kind, value, code, name: name || null, marketing_opt_in: mkt } })); } catch (e) { toast(e.message, "err"); } finally { setBusy(false); } };
  return (
    <div className={`gx-join ${compact ? "compact" : ""}`}>
      <h2 className="gx-join-h">{c("joinTitle")}</h2>
      <p className="gx-join-sub">{c("joinSub")}</p>
      {disabled ? <p className="gx-notice">{c("tableClosed")}. {c("askStaff")}</p> : !sent ? (
        <div className="gx-form">
          <div className="gx-seg" role="radiogroup" aria-label={c("contact")}>
            {[["WHATSAPP", c("whatsapp")], ["EMAIL", c("email")]].map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}>{l}</button>))}
          </div>
          <label className="gx-field"><span>{kind === "EMAIL" ? c("email") : c("whatsapp")}</span>
            <input className="gx-input" type={kind === "EMAIL" ? "email" : "tel"} inputMode={kind === "EMAIL" ? "email" : "tel"} value={value}
              onChange={(e) => setValue(e.target.value)} placeholder={kind === "EMAIL" ? "you@example.com" : "01XXXXXXXXX"} autoComplete={kind === "EMAIL" ? "email" : "tel"} /></label>
          <button type="button" className="gx-btn primary" disabled={busy || value.length < 5} onClick={send}>{busy ? "…" : c("sendCode")}</button>
          {onSkip && <button type="button" className="gx-btn quiet" onClick={onSkip}>{c("skip")}</button>}
        </div>
      ) : (
        <div className="gx-form">
          <p className="gx-hint">{c("codeSent")} <b>{sent.to}</b></p>
          {sent.dev_code && <p className="gx-notice">{c("demoCode")} <b className="gx-otp-demo">{sent.dev_code}</b></p>}
          <label className="gx-field"><span>{c("verifyCode")}</span>
            <input className="gx-input gx-otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="000000" /></label>
          <label className="gx-field"><span>{c("yourNameOpt")}</span><input className="gx-input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
          <label className="gx-check"><input type="checkbox" checked={mkt} onChange={(e) => setMkt(e.target.checked)} /><span>{c("marketing")}</span></label>
          <button type="button" className="gx-btn primary" disabled={busy || code.length !== 6} onClick={verify}>{busy ? "…" : c("verify")}</button>
          <button type="button" className="gx-btn quiet" onClick={() => { setSent(null); setCode(""); }}>{c("resend")}</button>
        </div>
      )}
    </div>
  );
}

export function CardScreen({ call, c, onBack, onLogout }) {
  const toast = useGuestToast();
  const [card, setCard] = useState(null);
  const load = useCallback(() => call("/me").then(setCard).catch((e) => { toast(e.message, "err"); onLogout(); }), [call]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  if (!card) return <><ScreenHead title={c("rewards")} onBack={onBack} backLabel={c("backToMenu")} /><div className="gx-loading"><span className="gx-spin" /></div></>;
  return (
    <>
      <ScreenHead title={c("rewards")} onBack={onBack} backLabel={c("backToMenu")} />
      <section className="gx-card-face">
        <div className="gx-card-top"><span>{card.name || c("member")}</span>
          {card.tier && <span className="gx-tier"><i style={{ background: card.tier.color }} aria-hidden="true" />{card.tier.name}</span>}</div>
        <p className="gx-card-pts"><b>{card.balance}</b> {c("points")}</p>
        <p className="gx-card-worth">{c("worth")} {tk(card.value_paisa)}</p>
        <p className="gx-card-no">{card.card_number}</p>
      </section>
      {card.next_tier && (
        <div className="gx-progress-wrap">
          <div className="gx-progress-l"><span>{c("nextTier", { n: card.next_tier.needs, tier: card.next_tier.name })}</span><span>{card.next_tier.progress_pct}%</span></div>
          <div className="gx-progress" role="progressbar" aria-valuenow={card.next_tier.progress_pct} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ transform: `scaleX(${card.next_tier.progress_pct / 100})` }} /></div>
        </div>
      )}
      <section className="gx-area">
        <h2 className="gx-sec-h sm">{c("offersForYou")}</h2>
        {card.offers.map((o) => (
          <div key={o.id} className={`gx-offer ${o.eligible ? "is-ok" : ""}`}><b>{o.title}</b><span>{o.description}</span>
            <small>{o.eligible ? c("askCashier") : o.reason}</small></div>))}
        {!card.offers.length && <p className="gx-hint">{c("noOffers")}</p>}
      </section>
      <section className="gx-area">
        <h2 className="gx-sec-h sm">{c("pointsHistory")}</h2>
        <ul className="gx-hist">
          {card.history.map((h, i) => <li key={i}><span>{h.note || h.kind}</span><b className={h.points > 0 ? "up" : "down"}>{h.points > 0 ? "+" : ""}{h.points}</b></li>)}
        </ul>
        <p className="gx-hint">{c("showStaff")}</p>
      </section>
      <label className="gx-check"><input type="checkbox" checked={card.marketing_opt_in}
        onChange={async (e) => { await call("/me", { method: "PATCH", body: { marketing_opt_in: e.target.checked } }); load(); }} /><span>{c("marketing")}</span></label>
      <p className="gx-hint">{card.contact} · {card.visits === 1 ? c("visit") : c("visits", { n: card.visits })}</p>
      <button type="button" className="gx-textbtn muted" onClick={onLogout}>{c("removeCard")}</button>
    </>
  );
}
