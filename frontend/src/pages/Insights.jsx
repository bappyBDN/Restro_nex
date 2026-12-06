import { useCallback, useEffect, useRef, useState } from "react";
import { del, get, getToken, newKey, post } from "../lib/api";
import { BarsChart } from "../components/charts";
import { Kpi, PageHead, useData, useDialog, useToast } from "../components/ui";

/* খবর নিন — Business Insights (RestroNex AI Copilot).
   Every figure on this page comes from the backend's verified tools; the UI only displays it. */

const BN = "০১২৩৪৫৬৭৮৯";
const bnDigits = (s) => String(s).replace(/\d/g, (d) => BN[d]);
const groupLakh = (n) => {
  const s = String(Math.abs(Math.trunc(n)));
  if (s.length <= 3) return s;
  const head = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${head},${s.slice(-3)}`;
};
const money = (paisa, lang) => {
  if (paisa === null || paisa === undefined) return "—";
  const neg = paisa < 0;
  const p = Math.abs(paisa);
  const rem = p % 100;
  const s = `${neg ? "−" : ""}৳${groupLakh(Math.floor(p / 100))}${rem ? `.${String(rem).padStart(2, "0")}` : ""}`;
  return lang === "bn" ? bnDigits(s) : s;
};
const count = (n, lang) => (n === null || n === undefined ? "—" : lang === "bn" ? bnDigits(groupLakh(n)) : groupLakh(n));
const clock = (iso, lang) => {
  if (!iso) return "";
  const s = new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit" });
  return lang === "bn" ? bnDigits(s) : s;
};
const dayFmt = (iso, lang) => {
  const d = new Date(`${iso}T00:00:00+06:00`);
  return d.toLocaleDateString(lang === "bn" ? "bn-BD" : "en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short" });
};

const T = {
  bn: {
    title: "খবর নিন", sub: "আপনার ব্যবসার খবর, এখন আপনার মুখের কথায়।", copilot: "RestroNex AI Copilot",
    ask: "আপনার ব্যবসা সম্পর্কে কী জানতে চান?", placeholder: "প্রশ্ন লিখুন, যেমন: আজকে মোট কত টাকার বিক্রি হয়েছে?",
    send: "জিজ্ঞেস করুন", tap: "কথা বলতে চাপুন", listening: "শুনছি… বলা শেষ হলে একটু থামুন", transcribing: "আপনার কথা লেখায় রূপান্তর হচ্ছে…",
    retrieving: "ডেটাবেজ থেকে তথ্য আনা হচ্ছে…", generating: "উত্তর তৈরি হচ্ছে…", speaking: "উত্তর শোনানো হচ্ছে",
    heard: "শুনে যা পেয়েছি, প্রয়োজনে ঠিক করে পাঠান", verified: "রেস্টুরেন্টের ডেটাবেজ থেকে যাচাইকৃত", partial: "আংশিক হিসাব",
    empty: "রেকর্ড নেই", unsupported: "এই তথ্য সমর্থিত নয়", denied: "অনুমতি নেই", unavailable: "AI সেবা বন্ধ", error: "ত্রুটি",
    retrieved: "তথ্য সংগ্রহ", period: "সময়", copy: "কপি", copied: "কপি হয়েছে", newq: "নতুন প্রশ্ন", play: "শুনুন", pause: "বিরতি",
    stop: "থামুন", replay: "আবার শুনুন", mute: "ভয়েস বন্ধ", unmute: "ভয়েস চালু", speed: "গতি",
    history: "আগের কথোপকথন", newConv: "নতুন কথোপকথন", noHistory: "এখনো কোনো প্রশ্ন করা হয়নি।", del: "মুছুন", delAll: "সব মুছুন",
    historical: "এটি পুরনো উত্তর। বর্তমান তথ্যের জন্য প্রশ্নটি আবার করুন।", try: "যেমন জিজ্ঞেস করতে পারেন",
    today: "আজকের হিসাব", orders: "আজকের অর্ডার", sales: "আজকের বিক্রি (নেট)", expenses: "আজকের খরচ", profit: "আজকের নিট লাভ",
    noPerm: "অনুমতি নেই", noBills: "এখনো বিল হয়নি", noExp: "অনুমোদিত খরচ নেই", noData: "হিসাবের তথ্য নেই", partialK: "আংশিক হিসাব",
    aiReady: "AI প্রস্তুত", aiDirect: "সরাসরি উত্তর চালু · AI কী সেট করা হয়নি", micOff: "ভয়েসের জন্য Groq কী প্রয়োজন",
    micDenied: "মাইক্রোফোন ব্যবহারের অনুমতি পাওয়া যায়নি। লিখে প্রশ্ন করুন।", usage: "আজ ব্যবহার", allBranches: "সব শাখা",
    table: "টেবিল", chart: "চার্ট", voiceNA: "এই ব্রাউজারে বাংলা ভয়েস পাওয়া যায়নি; লেখা উত্তরটি সঠিক আছে।",
    stepHear: "আপনার কথা লেখা হচ্ছে", stepUnderstand: "প্রশ্ন বোঝা হচ্ছে", stepData: "ডেটাবেজ থেকে তথ্য আনা হচ্ছে",
    stepVerify: "সংখ্যা যাচাই করা হচ্ছে", voicing: "ভয়েস উত্তর তৈরি হচ্ছে…", voiceOn: "ভয়েস উত্তর চালু", voiceOff: "ভয়েস উত্তর বন্ধ",
    hearing: "শুনে লেখা হচ্ছে…", tapPlay: "ব্রাউজার স্বয়ংক্রিয় শব্দ আটকে দিয়েছে — শুনতে \"শুনুন\" চাপুন।",
    noSpeech: "কোনো কথা শোনা যায়নি। মাইকের কাছে আবার বলুন।",
    hint: "মাইক চাপুন ও প্রশ্ন বলুন। থামলেই প্রশ্ন পাঠানো হবে, উত্তর লেখায় ও ভয়েসে পাবেন।",
  },
  en: {
    title: "Business Insights", sub: "Your business news, now at the sound of your voice.", copilot: "RestroNex AI Copilot",
    ask: "What would you like to know about your business?", placeholder: "Type a question, e.g. How much did we sell today?",
    send: "Ask", tap: "Tap to speak", listening: "Listening… pause when you are done", transcribing: "Turning your voice into text…",
    retrieving: "Retrieving data from your database…", generating: "Preparing the answer…", speaking: "Speaking the answer",
    heard: "Here is what I heard; edit if needed, then send", verified: "Verified from restaurant database", partial: "Partial figure",
    empty: "No records", unsupported: "Not supported", denied: "No permission", unavailable: "AI unavailable", error: "Error",
    retrieved: "Retrieved", period: "Period", copy: "Copy", copied: "Copied", newq: "New question", play: "Play", pause: "Pause",
    stop: "Stop", replay: "Replay", mute: "Mute voice", unmute: "Unmute voice", speed: "Speed",
    history: "Conversations", newConv: "New conversation", noHistory: "No questions yet.", del: "Delete", delAll: "Delete all",
    historical: "This is an earlier answer. Ask again for current figures.", try: "Try asking",
    today: "Today", orders: "Orders today", sales: "Net sales today", expenses: "Expenses today", profit: "Net profit today",
    noPerm: "No permission", noBills: "No bills yet", noExp: "No approved expenses", noData: "Nothing to calculate", partialK: "Partial figure",
    aiReady: "AI ready", aiDirect: "Direct answers on · AI keys not set", micOff: "Voice needs a Groq key",
    micDenied: "Microphone permission was denied. You can type your question.", usage: "Used today", allBranches: "All branches",
    table: "Table", chart: "Chart", voiceNA: "No Bangla voice in this browser; the text answer is still correct.",
    stepHear: "Turning your voice into text", stepUnderstand: "Understanding the question", stepData: "Retrieving data from your database",
    stepVerify: "Verifying the figures", voicing: "Preparing the voice answer…", voiceOn: "Voice answers on", voiceOff: "Voice answers off",
    hearing: "Writing down what you said…", tapPlay: "The browser blocked autoplay — press Play to listen.",
    noSpeech: "No speech was heard. Please try again closer to the mic.",
    hint: "Tap the mic and ask. When you pause, the question is sent and the answer is shown and spoken.",
  },
};

const MAX_MS = 30000;

export default function Insights() {
  const toast = useToast();
  const dlg = useDialog();
  const [lang, setLangState] = useState(localStorage.getItem("rnx_ai_lang") || "bn");
  const setLang = (l) => { setLangState(l); localStorage.setItem("rnx_ai_lang", l); };
  const t = T[lang];
  const [branch, setBranch] = useState("");
  const { data: st, reload: reloadStatus } = useData(() => get(`/insights/status${branch ? `?branch=${branch}` : ""}`), [branch]);
  const { data: kp, loading: kpLoading, error: kpError, reload: reloadKpis } = useData(
    () => get(`/insights/kpis?lang=${lang}${branch ? `&branch=${branch}` : ""}`), [branch], { poll: 60000 });
  const { data: convs, reload: reloadConvs } = useData(() => get("/insights/conversations"), []);

  const [convId, setConvId] = useState(null);
  const [msgs, setMsgs] = useState([]);
  const [q, setQ] = useState("");
  // idle · listening · transcribing · thinking · voicing (fetching audio) · speaking
  const [phase, setPhase] = useState("idle");
  const [stage, setStage] = useState(0); // loading steps while thinking: 0 understand · 1 data · 2 verify
  const [fromVoice, setFromVoice] = useState(false);
  // voice answers default ON; a new key so an old "muted" setting does not silently disable them
  const [voiceOn, setVoiceOn] = useState(localStorage.getItem("rnx_ai_voice") !== "0");
  const [rate, setRate] = useState(Number(localStorage.getItem("rnx_ai_rate") || 1));
  const voice = useVoice({ rate, lang, toast, t, setPhase });
  const askRef = useRef(null);
  const busyRef = useRef(false);
  const rec = useRecorder({ onDone: (blob, ms) => transcribeRef.current(blob, ms), toast, t, setPhase });
  const transcribeRef = useRef(null);
  const endRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [msgs.length, phase, stage]);

  async function transcribe(blob, ms) {
    setPhase("transcribing");
    setFromVoice(true);
    const fd = new FormData();
    fd.append("audio", blob, `question.${blob.type.includes("mp4") ? "m4a" : "webm"}`);
    fd.append("language", lang);
    fd.append("duration_ms", String(Math.round(ms)));
    fd.append("request_id", newKey().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40));
    try {
      const res = await fetch("/api/insights/transcribe", { method: "POST", body: fd, headers: { Authorization: `Bearer ${getToken()}` } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || "Transcription failed");
      if (!data.text?.trim()) throw new Error(lang === "bn" ? "কোনো কথা বোঝা যায়নি। আবার চেষ্টা করুন।" : "No speech was recognised. Please try again.");
      setPhase("idle");
      askRef.current(data.text.trim(), "voice");  // straight to the answer, no extra Enter needed
    } catch (e) {
      setPhase("idle");
      setFromVoice(false);
      toast(e.message, "err");
    }
  }
  transcribeRef.current = transcribe;

  const ask = useCallback(async (question, source = "text") => {
    const text = (question ?? q).trim();
    if (!text || busyRef.current) return;
    busyRef.current = true;
    voice.stop();
    setQ("");
    setFromVoice(source === "voice");
    setMsgs((m) => [...m, { id: `u-${Date.now()}`, role: "user", text, voice: source === "voice" }]);
    setPhase("thinking");
    setStage(0);
    const timers = [setTimeout(() => setStage(1), 700), setTimeout(() => setStage(2), 2400)];
    try {
      const r = await post("/insights/ask", { question: text, conversation_id: convId, branch: branch || null, language: lang,
        request_id: newKey().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40), source });
      setConvId(r.conversation_id);
      const answer = { id: r.message_id, role: "assistant", text: r.answer, payload: r };
      setMsgs((m) => [...m, answer]);
      reloadConvs(true);
      reloadStatus(true);
      setPhase("idle");
      // a spoken question always gets a spoken answer; typed questions follow the voice toggle
      if (r.answer && r.message_id && (source === "voice" || voiceOn)) voice.speak(answer);
    } catch (e) {
      setMsgs((m) => [...m, { id: `e-${Date.now()}`, role: "assistant", text: e.message, payload: { status: "error" } }]);
      setPhase("idle");
    } finally {
      timers.forEach(clearTimeout);
      busyRef.current = false;
    }
  }, [q, convId, branch, lang, voiceOn, voice, reloadConvs, reloadStatus]);
  askRef.current = ask;

  // every user gesture that can lead to an answer unlocks audio playback (Safari / iOS / Chrome autoplay rules)
  const askNow = (question, source) => { voice.unlock(); ask(question, source); };

  async function openConv(id) {
    voice.stop();
    const c = await get(`/insights/conversations/${id}`);
    setConvId(c.id);
    setMsgs(c.messages);
  }
  function newConv() { voice.stop(); setConvId(null); setMsgs([]); setQ(""); inputRef.current?.focus(); }
  async function removeConv(id) {
    await del(`/insights/conversations/${id}`);
    if (id === convId) newConv();
    reloadConvs(true);
  }
  async function removeAll() {
    if (!(await dlg.confirm({ title: lang === "bn" ? "সব মুছুন" : "Delete all", body: lang === "bn" ? "সব কথোপকথন স্থায়ীভাবে মুছে ফেলবেন?" : "Permanently delete all your conversations?", okLabel: lang === "bn" ? "মুছুন" : "Delete", danger: true }))) return;
    await del("/insights/conversations");
    newConv();
    reloadConvs(true);
  }

  const ai = st?.ai;
  const sttOk = !!ai?.speech_to_text;
  const busy = phase === "thinking" || phase === "transcribing";

  return (
    <div className="ai-page">
      <PageHead title={<span className="ai-title">{t.title}<small>{lang === "bn" ? "Business Insights" : "খবর নিন"}</small></span>}
        sub={<>{t.copilot}{st && <> · <b>{st.restaurant}</b></>} · <span className="muted">{t.sub}</span></>}>
        {st?.branches?.length > 1 && (
          <select className="inp" value={branch} onChange={(e) => { setBranch(e.target.value); newConv(); }} aria-label="Branch">
            <option value="">{st.branches[0].name}</option>
            <option value="all">{t.allBranches}</option>
            {st.branches.slice(1).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
        <div className="ai-seg" role="group" aria-label="Language">
          <button className={lang === "bn" ? "on" : ""} onClick={() => setLang("bn")}>বাংলা</button>
          <button className={lang === "en" ? "on" : ""} onClick={() => setLang("en")}>English</button>
        </div>
        {ai && (
          <span className={`ai-pill ${ai.reasoning ? "ok" : "warn"}`} title={Object.entries(ai.providers).map(([k, v]) => `${k}: ${v.configured ? (v.healthy ? "ok" : "unavailable") : "not configured"}`).join(" · ")}>
            <i />{ai.reasoning ? t.aiReady : t.aiDirect}
          </span>
        )}
      </PageHead>

      <Kpis kp={kp} loading={kpLoading} error={kpError} t={t} lang={lang} />

      <div className="ai-grid">
        <section className="card ai-main" aria-label={t.title}>
          <div className="ai-thread" aria-live="polite">
            {msgs.length === 0 && (
              <div className="ai-intro">
                <h2>{t.ask}</h2>
                <p className="muted">{lang === "bn" ? "বাংলা বা ইংরেজিতে বলুন বা লিখুন। প্রতিটি সংখ্যা সরাসরি আপনার রেস্টুরেন্টের ডেটাবেজ থেকে আসে।"
                  : "Speak or type in Bangla or English. Every number comes straight from your restaurant's database."}</p>
              </div>
            )}
            {msgs.map((m) => m.role === "user"
              ? <div key={m.id} className="ai-q">{m.voice && <MicGlyph />}<span>{m.text}</span></div>
              : <Answer key={m.id} m={m} t={t} lang={lang} voice={voice} toast={toast} onNew={newConv} />)}
            {phase === "transcribing" && <div className="ai-q pending"><MicGlyph /><span>{t.hearing}</span></div>}
            {busy && <Steps t={t} phase={phase} stage={stage} voice={fromVoice} />}
            <div ref={endRef} />
          </div>

          {(msgs.length === 0 || !busy) && st?.suggestions?.length > 0 && (
            <div className="ai-suggest">
              {msgs.length === 0 && <div className="lbl">{t.try}</div>}
              <div className="chips">
                {st.suggestions.slice(0, msgs.length ? 4 : 10).map((s) => (
                  <button key={s.bn} className="ai-chip" disabled={busy} onClick={() => askNow(lang === "bn" ? s.bn : s.en, "suggestion")}>{lang === "bn" ? s.bn : s.en}</button>
                ))}
              </div>
            </div>
          )}

          <div className={`ai-composer ${phase}`}>
            <button type="button" className={`ai-mic ${rec.recording ? "rec" : ""}`} disabled={!sttOk || busy}
              title={sttOk ? t.tap : t.micOff} aria-label={rec.recording ? t.listening : t.tap} aria-pressed={rec.recording}
              onClick={() => { voice.unlock(); if (rec.recording) rec.stop(); else { voice.stop(); rec.start(); } }}>
              {rec.recording
                ? <svg width="22" height="22" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" /></svg>
                : <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8" /></svg>}
            </button>
            <div className="ai-input">
              {rec.recording || ["transcribing", "voicing", "speaking"].includes(phase)
                ? <div className={`ai-live ${phase}`}>
                    {phase === "voicing" || phase === "transcribing"
                      ? <span className="spin" />
                      : <Wave analyser={rec.recording ? rec.analyser : null} active={phase === "speaking"} />}
                    <span className="ai-live-l">{rec.recording ? `${t.listening} · ${bnOr(lang, Math.floor(rec.ms / 1000))}s / ${bnOr(lang, 30)}s`
                      : phase === "transcribing" ? t.transcribing : phase === "voicing" ? t.voicing : t.speaking}</span>
                    {rec.recording && <button className="btn ghost sm" onClick={rec.stop}>{lang === "bn" ? "পাঠান" : "Send"}</button>}
                    {(phase === "speaking" || phase === "voicing") && <button className="btn ghost sm" onClick={voice.stop}>{t.stop}</button>}
                  </div>
                : <form onSubmit={(e) => { e.preventDefault(); askNow(undefined, "text"); }}>
                    <input ref={inputRef} className="inp" value={q} maxLength={500} onChange={(e) => setQ(e.target.value)} placeholder={t.placeholder} aria-label={t.ask} disabled={busy} />
                  </form>}
            </div>
            <button className="btn pri" disabled={!q.trim() || busy || rec.recording} onClick={() => askNow(undefined, "text")}>{t.send}</button>
          </div>
          <div className="ai-voicebar">
            <label className="ai-switch">
              <input type="checkbox" checked={voiceOn} onChange={(e) => { const v = e.target.checked; setVoiceOn(v); localStorage.setItem("rnx_ai_voice", v ? "1" : "0"); if (v) voice.unlock(); else voice.stop(); }} />
              <i aria-hidden="true" />{voiceOn ? t.voiceOn : t.voiceOff}
            </label>
            <label className="small muted">{t.speed}
              <select className="inp sm" value={rate} onChange={(e) => { setRate(Number(e.target.value)); localStorage.setItem("rnx_ai_rate", e.target.value); }}>
                {[0.8, 0.9, 1, 1.15, 1.3].map((r) => <option key={r} value={r}>{r}×</option>)}
              </select>
            </label>
            {sttOk ? <span className="small muted ai-hint">{t.hint}</span> : <span className="small muted">{t.micOff}</span>}
          </div>
        </section>

        <aside className="ai-side">
          <div className="card">
            <div className="hd"><h3>{t.history}</h3><div className="sp" /><button className="btn sm" onClick={newConv}>{t.newConv}</button></div>
            <div className="ai-hist">
              {!convs?.length && <div className="muted small" style={{ padding: 16 }}>{t.noHistory}</div>}
              {convs?.map((c) => (
                <div key={c.id} className={`ai-hrow ${c.id === convId ? "on" : ""}`}>
                  <button className="ai-hopen" onClick={() => openConv(c.id)}>
                    <span>{c.title}</span><small>{new Date(c.updated_at).toLocaleString(lang === "bn" ? "bn-BD" : "en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small>
                  </button>
                  <button className="ai-hdel" aria-label={t.del} title={t.del} onClick={() => removeConv(c.id)}>×</button>
                </div>
              ))}
            </div>
            {convs?.length > 1 && <div className="ft"><button className="btn ghost sm dan" onClick={removeAll}>{t.delAll}</button></div>}
          </div>
          {st?.usage && (
            <div className="card ai-usage">
              <div className="bd">
                <div className="small muted">{t.usage}</div>
                <div className="ai-meter"><span style={{ width: `${Math.min(100, (100 * st.usage.day_used) / Math.max(1, st.usage.day_limit))}%` }} /></div>
                <div className="small">{count(st.usage.day_used, lang)} / {count(st.usage.day_limit, lang)}
                  <span className="muted"> · {lang === "bn" ? "এই মাসে" : "this month"} {count(st.usage.month_used, lang)} / {count(st.usage.month_limit, lang)}</span></div>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

// axis ticks only (exact values are in the tooltip and table): 1 lakh = ৳1,00,000
const axisTaka = (paisa) => {
  const tk = paisa / 100;
  if (tk >= 100000) return `৳${(tk / 100000).toFixed(tk >= 1000000 ? 0 : 1).replace(/\.0$/, "")}L`;
  if (tk >= 1000) return `৳${Math.round(tk / 1000)}k`;
  return `৳${Math.round(tk)}`;
};
const bnOr = (lang, n) => (lang === "bn" ? bnDigits(n) : n);

/* ---------------------------------------------------------------- KPIs */

function Kpis({ kp, loading, error, t, lang }) {
  if (loading && !kp) return <div className="kpi-row section">{[0, 1, 2, 3].map((i) => <div key={i} className="card kpi ai-skel"><span /><span /></div>)}</div>;
  if (error) return <div className="card section ai-note err">{T[lang].error}: {error.message}</div>;
  const k = kp?.kpis || {};
  const show = (key, label, isMoney, emptyText) => {
    const x = k[key] || {};
    if (x.status === "denied") return <Kpi key={key} l={label} v="—" d={t.noPerm} />;
    if (x.status === "error") return <Kpi key={key} l={label} v="—" d={T[lang].error} cls="down" />;
    if (x.status === "missing") return <Kpi key={key} l={label} v="—" d={t.noData} />;
    const v = isMoney ? money(x.value, lang) : count(x.value, lang);
    const d = x.status === "empty" ? emptyText : x.status === "partial" ? t.partialK : "";
    return <Kpi key={key} l={label} v={v} d={d} cls={key === "net_profit" && x.value < 0 ? "down" : ""} />;
  };
  return (
    <div className="kpi-row section">
      {show("orders", t.orders, false, t.noBills)}
      {show("net_sales", t.sales, true, t.noBills)}
      {show("expenses", t.expenses, true, t.noExp)}
      {show("net_profit", t.profit, true, t.noData)}
    </div>
  );
}

/* ---------------------------------------------------------------- answer */

const STATUS_CLASS = { verified: "ok", partial: "wa", empty: "n", unsupported: "n", missing: "n", denied: "da", error: "da", unavailable: "wa", clarify: "n", off_topic: "n" };

function Answer({ m, t, lang, voice, toast, onNew }) {
  const p = m.payload || {};
  const [view, setView] = useState(p.chart ? "chart" : "table");
  const st = p.status || "error";
  const showVerified = p.verified && ["verified", "partial", "empty"].includes(st);
  const al = p.language || lang;
  const range = p.date_range;
  const isPlaying = voice.current === m.id;
  return (
    <article className={`ai-a ${p.historical ? "hist" : ""}`}>
      {p.historical && <div className="ai-note">{t.historical}</div>}
      {!showVerified && st !== "verified" && <span className={`badge b-${STATUS_CLASS[st] || "n"}`}>{t[st] || st}</span>}
      {st === "partial" && <span className="badge b-wa">{t.partial}</span>}
      <p className="ai-text" lang={al}>{m.text}</p>
      {p.cards?.length > 0 && (
        <div className="ai-cards">{p.cards.map((c, i) => <div key={i} className="ai-card"><span>{c.label}</span><b className="num">{c.value}</b></div>)}</div>
      )}
      {(p.chart || p.table) && (
        <div className="ai-viz">
          {p.chart && p.table && (
            <div className="ai-seg sm"><button className={view === "chart" ? "on" : ""} onClick={() => setView("chart")}>{t.chart}</button>
              <button className={view === "table" ? "on" : ""} onClick={() => setView("table")}>{t.table}</button></div>
          )}
          {p.chart && (view === "chart" || !p.table) && (
            <BarsChart data={p.chart.points.map((x) => ({ ...x, v: p.chart.unit === "BDT" ? Math.round(x.value * 100) : x.value }))} x="label" y="v"
              name="" height={200} fmt={p.chart.unit === "BDT" ? (v) => money(v, al) : (v) => count(v, al)}
              tickFmt={p.chart.unit === "BDT" ? axisTaka : undefined} />
          )}
          {p.table && (view === "table" || !p.chart) && (
            <div className="ai-tablewrap"><table className="t"><thead><tr>{p.table.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>{p.table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j ? "num" : ""}>{c}</td>)}</tr>)}</tbody></table></div>
          )}
        </div>
      )}
      <footer className="ai-foot">
        {showVerified && <span className="ai-verified"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M20 6 9 17l-5-5" /></svg>{t.verified}</span>}
        {range && <span>{t.period}: {range.start_date === range.end_date ? dayFmt(range.start_date, al) : `${dayFmt(range.start_date, al)} – ${dayFmt(range.end_date, al)}`}</span>}
        {p.retrieved_at && <span>{t.retrieved} {clock(p.retrieved_at, al)}</span>}
        {p.branch_scope && <span>{p.branch_scope}</span>}
        <span className="sp" />
        {m.text && !p.historical && (isPlaying
          ? <>{voice.paused ? <button className="btn ghost sm" onClick={voice.resume}>{t.play}</button> : <button className="btn ghost sm" onClick={voice.pause}>{t.pause}</button>}
              <button className="btn ghost sm" onClick={voice.stop}>{t.stop}</button></>
          : <button className="btn ghost sm" onClick={() => { voice.unlock(); voice.speak(m); }}>{voice.played.has(m.id) ? t.replay : t.play}</button>)}
        <button className="btn ghost sm" onClick={() => navigator.clipboard.writeText(m.text).then(() => toast(t.copied))}>{t.copy}</button>
        {!p.historical && <button className="btn ghost sm" onClick={onNew}>{t.newq}</button>}
      </footer>
    </article>
  );
}

/* ---------------------------------------------------------------- voice output */

// 44-byte silent WAV: played inside a tap so the browser allows the real answer audio later
const SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";

function useVoice({ rate, lang, toast, t, setPhase }) {
  const el = useRef(null);         // one reusable <audio>, unlocked by a user gesture
  const unlocked = useRef(false);
  const token = useRef(0);         // cancels a pending voice fetch when the user stops or asks again
  const urlRef = useRef(null);
  const [current, setCurrent] = useState(null);
  const [paused, setPaused] = useState(false);
  const played = useRef(new Set());

  const audio = () => {
    if (!el.current) { el.current = new Audio(); el.current.preload = "auto"; }
    return el.current;
  };

  const unlock = useCallback(() => {
    if (unlocked.current) return;
    unlocked.current = true;
    const a = audio();
    a.src = SILENT_WAV;
    a.play().catch((e) => { if (e?.name === "NotAllowedError") unlocked.current = false; });
    try { window.speechSynthesis?.getVoices(); } catch { /* voices load lazily */ }
  }, []);

  const release = () => { if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null; } };

  const finish = useCallback(() => {
    setCurrent(null);
    setPaused(false);
    setPhase((p) => (p === "speaking" || p === "voicing" ? "idle" : p));
  }, [setPhase]);

  const stop = useCallback(() => {
    token.current += 1;
    const a = el.current;
    if (a) { a.onended = null; a.onerror = null; if (a.src !== SILENT_WAV) a.pause(); }  // never cut the unlock clip
    release();
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    finish();
  }, [finish]);

  const browserSpeak = useCallback((m) => {
    const synth = window.speechSynthesis;
    const al = m.payload?.language || lang;
    const voices = synth ? synth.getVoices() : [];
    const v = voices.find((x) => x.lang?.toLowerCase().startsWith(al === "bn" ? "bn" : "en"));
    if (!synth || (al === "bn" && !v)) { toast(t.voiceNA); finish(); return; }
    const u = new SpeechSynthesisUtterance(m.payload?.speech_text || m.text);
    u.voice = v || null;
    u.lang = v?.lang || (al === "bn" ? "bn-BD" : "en-US");
    u.rate = rate;
    u.onstart = () => setPhase("speaking");
    u.onend = finish;
    u.onerror = finish;
    synth.speak(u);
  }, [lang, rate, toast, t, finish, setPhase]);

  const speak = useCallback(async (m) => {
    stop();
    if (!m?.id || String(m.id).startsWith("e-")) return;
    const my = ++token.current;
    played.current.add(m.id);
    setCurrent(m.id);
    setPhase("voicing");
    let blob;
    try {
      const res = await fetch("/api/insights/speak", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ message_id: m.id, rate }),
      });
      if (!res.ok) throw new Error("tts");
      blob = await res.blob();
    } catch {
      if (my === token.current) browserSpeak(m);  // server voice unavailable → the browser's own voice
      return;
    }
    if (my !== token.current) return;  // stopped or replaced while the audio was being prepared
    const a = audio();
    release();
    urlRef.current = URL.createObjectURL(blob);
    a.onended = () => { release(); finish(); };
    a.onerror = () => { release(); finish(); };
    a.src = urlRef.current;
    a.playbackRate = 1;
    try {
      await a.play();
      if (my === token.current) setPhase("speaking");
    } catch {
      // autoplay blocked (no recent tap): keep the audio ready, the Play button starts it
      if (my === token.current) { toast(t.tapPlay); finish(); }
    }
  }, [stop, browserSpeak, rate, setPhase, finish, toast, t]);

  const pause = () => { if (el.current && !el.current.paused) el.current.pause(); else window.speechSynthesis?.pause(); setPaused(true); };
  const resume = () => { if (el.current?.src && el.current.paused) el.current.play(); else window.speechSynthesis?.resume(); setPaused(false); };
  useEffect(() => () => stop(), [stop]);
  return { speak, stop, pause, resume, unlock, current, paused, played: played.current };
}

function MicGlyph() {
  return (
    <svg className="ai-q-mic" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v5" />
    </svg>
  );
}

/* Loading steps: what the copilot is doing right now, so the wait never looks frozen. */
function Steps({ t, phase, stage, voice }) {
  const steps = [];
  if (voice) steps.push({ k: "hear", l: t.stepHear, s: phase === "transcribing" ? "on" : "done" });
  const thinking = phase === "thinking";
  [t.stepUnderstand, t.stepData, t.stepVerify].forEach((l, i) => {
    steps.push({ k: `s${i}`, l, s: !thinking ? "todo" : stage > i ? "done" : stage === i ? "on" : "todo" });
  });
  return (
    <div className="ai-steps" role="status" aria-live="polite">
      <ol>
        {steps.map((x) => (
          <li key={x.k} className={x.s}>
            <span className="dot">{x.s === "done"
              ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><path d="M5 12l5 5 9-10" /></svg>
              : x.s === "on" ? <span className="spin" /> : null}</span>
            {x.l}
          </li>
        ))}
      </ol>
      <div className="ai-steps-sk" aria-hidden="true"><i /><i /><i /></div>
    </div>
  );
}

/* ---------------------------------------------------------------- voice input */

function useRecorder({ onDone, toast, t, setPhase }) {
  const [recording, setRecording] = useState(false);
  const [ms, setMs] = useState(0);
  const [analyser, setAnalyser] = useState(null);
  const r = useRef({});

  const cleanup = () => {
    const x = r.current;
    clearInterval(x.timer);
    x.stream?.getTracks().forEach((tr) => tr.stop());
    x.ctx?.close().catch(() => {});
    r.current = {};
    setAnalyser(null);
    setRecording(false);
  };

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { toast(t.micDenied, "err"); return; }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      toast(t.micDenied, "err");
      return;
    }
    const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((x) => MediaRecorder.isTypeSupported(x)) || "";
    const mr = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined);
    const chunks = [];
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const an = ctx.createAnalyser();
    an.fftSize = 256;
    ctx.createMediaStreamSource(stream).connect(an);
    const t0 = performance.now();
    const buf = new Uint8Array(an.fftSize);
    const vad = { spoke: false, lastLoud: t0, noise: 0.012 };
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    mr.onstop = () => {
      const dur = performance.now() - t0;
      const blob = new Blob(chunks, { type: (mr.mimeType || "audio/webm").split(";")[0] });
      cleanup();
      // nothing said (or a mis-tap): do not send silence for transcription
      if (dur < 600 || !vad.spoke) { setPhase("idle"); if (dur >= 600) toast(t.noSpeech); return; }
      onDone(blob, Math.min(dur, MAX_MS));
    };
    r.current = { mr, stream, ctx, timer: setInterval(() => {
      const now = performance.now();
      const e = now - t0;
      setMs(e);
      // simple voice-activity detection: loudness vs. the room's background level
      an.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
      const rms = Math.sqrt(sum / buf.length);
      if (e < 400) vad.noise = Math.max(vad.noise, rms);          // calibrate on the first moments
      if (rms > Math.max(0.03, vad.noise * 2.2)) { vad.spoke = true; vad.lastLoud = now; }
      const silentFor = now - vad.lastLoud;
      if (mr.state === "recording" && (e >= MAX_MS || (vad.spoke && silentFor > 1400 && e > 1200) || (!vad.spoke && e > 8000))) mr.stop();
    }, 100) };
    setMs(0);
    setAnalyser(an);
    setRecording(true);
    setPhase("listening");
    mr.start();
  }
  function stop() { if (r.current.mr?.state === "recording") r.current.mr.stop(); }
  useEffect(() => () => { if (r.current.mr?.state === "recording") r.current.mr.stop(); cleanup(); }, []);
  return { recording, ms, analyser, start, stop };
}

function Wave({ analyser, active }) {
  const ref = useRef(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return undefined;
    const g = cv.getContext("2d");
    const data = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    const bars = 28;
    let raf;
    let tick = 0;
    const color = getComputedStyle(document.documentElement).getPropertyValue("--brand").trim() || "#236b50";
    const draw = () => {
      const w = cv.width, h = cv.height;
      g.clearRect(0, 0, w, h);
      if (data) analyser.getByteFrequencyData(data);
      tick += 1;
      for (let i = 0; i < bars; i++) {
        let v;
        if (data) v = data[Math.floor((i / bars) * data.length * 0.7)] / 255;
        else v = active ? 0.25 + 0.35 * Math.abs(Math.sin(tick / 9 + i / 2.3)) : 0.08;
        const bh = Math.max(3, v * h);
        g.fillStyle = color;
        g.globalAlpha = 0.35 + v * 0.65;
        const bw = w / bars;
        g.fillRect(i * bw + bw * 0.25, (h - bh) / 2, bw * 0.5, bh);
      }
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [analyser, active]);
  return <canvas ref={ref} className="ai-wave" width={168} height={34} aria-hidden="true" />;
}
