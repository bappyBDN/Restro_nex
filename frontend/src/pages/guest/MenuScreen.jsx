import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { tk } from "../../lib/format";
import { hasOptions } from "../../components/ItemOptions";
import { Ico } from "./icons";
import { Stepper } from "./kit";
import { GuestImg, NoPhoto, dishName, dishDesc, catName } from "./parts";
import { DIET, applyFilter, classify, filterCount, isFiltered, isSetCat, pctOff, wasPrice } from "./filters";

const MARKS = ["new", "spicy", "veg", "halal"];
const LABELS = ["popular", "veg", "halal", "spicy"];
const NO_DEAL_BADGE = { isDeal: () => false }; // set cards name the deal in their eyebrow instead

export function Marks({ m, c }) {
  const tags = MARKS.filter((k) => m.tags.includes(k));
  if (!tags.length) return null;
  return (
    <span className="gx-marks">
      {tags.map((k, i) => <span key={k} className={k === "new" ? "is-new" : undefined}>{i > 0 && <i aria-hidden="true">·</i>}{c(`tag_${k}`)}</span>)}
    </span>
  );
}

export function PriceLine({ m, c }) {
  if (!m.is_available) return <span className="gx-price sold">{c("soldOut")}</span>;
  const was = wasPrice(m);
  return (
    <span className="gx-price">
      {m.variants.length > 1 && <small>{c("from")} </small>}{tk(m.price_from_paisa)}
      {was > 0 && <s className="gx-was" aria-label={c("wasPrice", { price: tk(was) })}>{tk(was)}</s>}
    </span>
  );
}

/** Glass add control on the photo: "+" for a fresh dish, morphs into a stepper once a plain portion is in the order. */
function AddControl({ m, c, lang, canOrder, qty, onQuick, onDec, onOpen, wide }) {
  if (!canOrder || !m.is_available) return null;
  const plain = !hasOptions(m);
  const name = dishName(m, lang);
  if (plain && qty > 0) {
    return <Stepper value={qty} onDec={onDec} onInc={onQuick} min={0} size="sm" label={name} className="gx-glass-step"
      decLabel={`${c("less")}: ${name}`} incLabel={`${c("more")}: ${name}`} />;
  }
  return (
    <button type="button" className={`gx-add ${wide ? "is-wide" : ""}`} onClick={plain ? onQuick : onOpen} aria-label={`${c("add")}: ${name}`}>
      <Ico k="plus" s={18} w={2} />{wide && <span>{c("addSet")}</span>}
    </button>
  );
}

function Badges({ m, c, cls, inCart, plain }) {
  const out = [];
  if (!m.is_available) out.push(<span key="out" className="gx-badge is-out">{c("soldOut")}</span>);
  else {
    const pct = pctOff(m);
    if (pct > 0) out.push(<span key="deal" className="gx-badge is-deal">{c("pctOff", { n: pct })}</span>);
    else if (cls.isDeal(m)) out.push(<span key="deal" className="gx-badge is-deal">{c("dealTag")}</span>);
    if (m.tags.includes("new")) out.push(<span key="new" className="gx-badge">{c("tag_new")}</span>);
  }
  if (!plain && inCart > 0) out.push(<span key="in" className="gx-badge is-in">{c("inCart", { n: inCart })}</span>);
  return out.length ? <span className="gx-badges">{out}</span> : null;
}

function labelLine(m, c) {
  return LABELS.filter((k) => m.tags.includes(k)).slice(0, 2).map((k) => c(`tag_${k}`)).join(" · ");
}

function DishCard({ m, cls, ...p }) {
  const { c, lang } = p;
  const label = labelLine(m, c);
  const desc = dishDesc(m, lang);
  return (
    <article className={`gx-card ${m.is_available ? "" : "is-out"}`}>
      <div className="gx-card-media">
        {m.image_url ? <GuestImg src={m.image_url} w={480} ratio="4 / 3" alt="" /> : <NoPhoto m={m} />}
        <Badges m={m} c={c} cls={cls} inCart={p.inCart} plain={!hasOptions(m)} />
        <span className="gx-card-ctl"><AddControl m={m} {...p} /></span>
      </div>
      <div className="gx-card-body">
        {label && <span className="gx-card-label">{label}</span>}
        <button type="button" className="gx-card-open" onClick={p.onOpen}><h3>{dishName(m, lang)}</h3></button>
        {desc && <p className="gx-card-desc">{desc}</p>}
        <div className="gx-card-foot"><PriceLine m={m} c={c} /></div>
      </div>
    </article>
  );
}

function SetCard({ m, cls, ...p }) {
  const { c, lang } = p;
  const desc = dishDesc(m, lang);
  const pct = pctOff(m);
  const eyebrow = [cls.isSet(m) ? c("setTag") : c("dealTag"), pct > 0 ? c("pctOff", { n: pct }) : null].filter(Boolean).join(" · ");
  return (
    <article className={`gx-card gx-set ${m.is_available ? "" : "is-out"}`}>
      <div className="gx-card-media">
        {m.image_url ? <GuestImg src={m.image_url} w={960} ratio="16 / 9" alt="" /> : <NoPhoto m={m} ratio="16 / 9" />}
        <Badges m={m} c={c} cls={NO_DEAL_BADGE} inCart={p.inCart} plain={!hasOptions(m)} />
      </div>
      <div className="gx-card-body">
        <span className="gx-set-eyebrow">{eyebrow}</span>
        <button type="button" className="gx-card-open" onClick={p.onOpen}><h3>{dishName(m, lang)}</h3></button>
        {desc && <p className="gx-card-desc">{desc}</p>}
        <div className="gx-card-foot"><PriceLine m={m} c={c} /><span className="gx-card-ctl inline"><AddControl m={m} {...p} wide /></span></div>
      </div>
    </article>
  );
}

/** Sticky glass tab bar with scroll-spy and a sliding underline. */
function CategoryBar({ tabs, active, onPick }) {
  const scroller = useRef(null);
  const [ind, setInd] = useState(null);
  useLayoutEffect(() => {
    const el = scroller.current?.querySelector(`[data-cat="${active}"]`);
    if (!el) return;
    setInd({ x: el.offsetLeft, w: el.offsetWidth });
    const s = scroller.current;
    const target = el.offsetLeft - (s.clientWidth - el.offsetWidth) / 2;
    s.scrollTo({ left: Math.max(0, target), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [active, tabs]);
  return (
    <nav className="gx-catbar" aria-label="Menu sections">
      <div className="gx-catbar-scroll" ref={scroller}>
        {tabs.map((t) => (
          <a key={t.id} href={`#sec-${t.id}`} data-cat={t.id} aria-current={active === t.id ? "true" : undefined}
            onClick={(e) => { e.preventDefault(); onPick(t.id); }}>{t.label}</a>
        ))}
        {ind && <span className="gx-catbar-ind" style={{ transform: `translateX(${ind.x}px) scaleX(${ind.w})` }} aria-hidden="true" />}
      </div>
    </nav>
  );
}

/** Filter sheet body: changes apply live; the footer button just closes. */
export function FilterBody({ c, filter, setFilter, hasSets, hasDeals, dietTags }) {
  const tog = (t) => setFilter({ ...filter, tags: filter.tags.includes(t) ? filter.tags.filter((x) => x !== t) : [...filter.tags, t] });
  const kinds = [["all", c("allItems")], hasSets && ["sets", c("setMenus")], hasDeals && ["deals", c("deals")]].filter(Boolean);
  return (
    <div className="gx-filters">
      <h2 className="gx-svc-h">{c("filters")}</h2>
      {kinds.length > 1 && (
        <fieldset className="gx-fgroup">
          <legend>{c("show")}</legend>
          <div className="gx-chips wrap">
            {kinds.map(([k, l]) => <button key={k} type="button" className="gx-chip" aria-pressed={filter.kind === k} onClick={() => setFilter({ ...filter, kind: k })}>{l}</button>)}
          </div>
        </fieldset>
      )}
      {dietTags.length > 0 && (
        <fieldset className="gx-fgroup">
          <legend>{c("dietary")}</legend>
          <div className="gx-chips wrap">
            {dietTags.map((t) => <button key={t} type="button" className="gx-chip" aria-pressed={filter.tags.includes(t)} onClick={() => tog(t)}>{c(`tag_${t}`)}</button>)}
          </div>
        </fieldset>
      )}
      <fieldset className="gx-fgroup">
        <legend>{c("sortBy")}</legend>
        {["rec", "low", "high"].map((k) => (
          <label key={k} className="gx-opt-row">
            <input type="radio" name="gx-sort" checked={filter.sort === k} onChange={() => setFilter({ ...filter, sort: k })} />
            <span className="gx-opt-mark r" aria-hidden="true" /><span className="gx-opt-label">{c(`sort_${k}`)}</span>
          </label>
        ))}
      </fieldset>
      <label className="gx-check gx-fgroup"><input type="checkbox" checked={filter.avail} onChange={(e) => setFilter({ ...filter, avail: e.target.checked })} /><span>{c("availOnly")}</span></label>
    </div>
  );
}

export default function MenuScreen(props) {
  const { info, lang, c, canOrder, closedMsg, live, onTrack, cartQty, cartPlainQty, onOpen, onQuick, onDec, q, setQ, filter, setFilter, onFilters } = props;
  const items = info.menu.items;
  const cls = useMemo(() => classify(info.menu), [info]);
  const hasSets = useMemo(() => items.some(cls.isSet), [items, cls]);
  const deals = useMemo(() => items.filter(cls.isDeal), [items, cls]);
  const dietTags = useMemo(() => DIET.filter((t) => items.some((m) => m.tags.includes(t))), [items]);
  const filtered = isFiltered(filter);
  const shown = useMemo(() => applyFilter(items, filter, cls), [items, filter, cls]);
  const searching = q.trim().length > 0;

  // Sections: a "Popular" lead (unfiltered view only), then each admin category that still has dishes.
  const sections = useMemo(() => {
    const out = [];
    const popular = items.filter((m) => m.tags.includes("popular") && m.is_available);
    if (!filtered && popular.length >= 2) out.push({ id: "popular", tab: c("popularTab"), title: c("crowdFav"), list: popular, big: false });
    for (const ct of info.menu.categories) {
      const list = shown.filter((m) => m.category_id === ct.id);
      if (list.length) out.push({ id: ct.id, tab: catName(ct, lang), title: catName(ct, lang), list, big: isSetCat(ct) });
    }
    return out;
  }, [items, shown, info, filtered, lang, c]);

  const [active, setActive] = useState(sections[0]?.id);
  const spyLock = useRef(0);
  useEffect(() => { if (!sections.some((s) => s.id === active)) setActive(sections[0]?.id); }, [sections]); // eslint-disable-line react-hooks/exhaustive-deps

  // scroll-spy: the section whose heading most recently passed under the sticky bars
  useEffect(() => {
    if (searching) return undefined;
    const secs = sections.map((s) => document.getElementById(`sec-${s.id}`)).filter(Boolean);
    const io = new IntersectionObserver((entries) => {
      if (Date.now() < spyLock.current) return;
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (vis[0]) setActive(vis[0].target.dataset.cat);
    }, { rootMargin: "-120px 0px -55% 0px" });
    secs.forEach((s) => io.observe(s));
    return () => io.disconnect();
  }, [sections, searching]);

  const pick = useCallback((id) => {
    setActive(id);
    spyLock.current = Date.now() + 700;
    document.getElementById(`sec-${id}`)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }, []);

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return shown.filter((m) => `${m.name_en} ${m.name_bn || ""} ${m.description_en || ""} ${m.description_bn || ""}`.toLowerCase().includes(s));
  }, [shown, q]);

  const cardProps = (m) => ({ c, lang, cls, canOrder, qty: cartPlainQty(m), inCart: cartQty(m),
    onOpen: () => onOpen(m), onQuick: () => onQuick(m), onDec: () => onDec(m) });
  const count = (n) => (n === 1 ? c("oneDish") : c("nDishes", { n }));
  const setKind = (k) => setFilter({ ...filter, kind: filter.kind === k ? "all" : k });
  const togTag = (t) => setFilter({ ...filter, tags: filter.tags.includes(t) ? filter.tags.filter((x) => x !== t) : [...filter.tags, t] });
  const nOn = filterCount(filter);
  const allOn = filter.kind === "all" && !filter.tags.length;
  const grid = (list) => <div className="gx-grid">{list.map((m) => <DishCard key={m.id} m={m} {...cardProps(m)} />)}</div>;
  const empty = (
    <div className="gx-empty">
      <p className="gx-empty-h">{searching ? c("noMatch", { q: q.trim() }) : c("noFilterMatch")}</p>
      <p>{searching ? c("noMatchSub") : c("noFilterSub")}</p>
      <button type="button" className="gx-btn quiet" onClick={() => { setQ(""); if (!searching) setFilter({ kind: "all", tags: [], sort: "rec", avail: false }); }}>
        {searching ? c("clearSearch") : c("clearFilters")}</button>
    </div>
  );

  return (
    <>
      <section className="gx-intro">
        <div className="gx-intro-top">
          <span className="gx-eyebrow">{c("menuEyebrow")}</span>
          <button type="button" className="gx-langbtn" lang={lang === "bn" ? "en" : "bn"} onClick={props.onLang} aria-label={c("switchLangLabel")}>{c("switchLang")}</button>
        </div>
        <h1 className="gx-intro-title">{c("menuTitle")}</h1>
        <p className="gx-intro-sub">
          <span className={`gx-dot ${canOrder ? "is-on" : ""}`} aria-hidden="true" />{c("dineIn", { t: info.table.code })} · {canOrder ? c("checkedIn") : c("browsing")}
        </p>
      </section>

      {!canOrder && <p className="gx-notice">{closedMsg || c("closedMenu")}</p>}

      {live && (
        <button type="button" className="gx-live" onClick={onTrack}>
          <span className="gx-live-dot" aria-hidden="true" />
          <span className="gx-live-txt"><b>{c("yourOrder")}</b> · {live.count === 1 ? c("liveItem") : c("liveItems", { n: live.count })} · {live.status}</span>
          <span className="gx-live-go">{c("track")}<Ico k="arrow" s={16} w={1.8} /></span>
        </button>
      )}

      <div className="gx-searchrow">
        <label className="gx-search">
          <Ico k="search" s={19} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={c("searchPh")} aria-label={c("searchLabel")} enterKeyHint="search" autoComplete="off" />
          {q && <button type="button" className="gx-search-x" onClick={() => setQ("")} aria-label={c("clearSearch")}><Ico k="close" s={16} w={1.8} /></button>}
          <button type="button" className="gx-search-filter" onClick={onFilters} aria-label={nOn ? c("filtersN", { n: nOn }) : c("filters")}>
            <Ico k="filter" s={19} />{nOn > 0 && <span className="gx-fbadge" aria-hidden="true">{nOn}</span>}
          </button>
        </label>
      </div>

      <div className="gx-chips" role="group" aria-label={c("filters")}>
        <button type="button" className="gx-chip" aria-pressed={allOn} onClick={() => setFilter({ ...filter, kind: "all", tags: [] })}>{c("allItems")}</button>
        {deals.length > 0 && <button type="button" className="gx-chip" aria-pressed={filter.kind === "deals"} onClick={() => setKind("deals")}>{c("deals")}</button>}
        {hasSets && <button type="button" className="gx-chip" aria-pressed={filter.kind === "sets"} onClick={() => setKind("sets")}>{c("setMenus")}</button>}
        {dietTags.map((t) => <button key={t} type="button" className="gx-chip" aria-pressed={filter.tags.includes(t)} onClick={() => togTag(t)}>{c(`tag_${t}`)}</button>)}
      </div>

      {!filtered && !searching && deals.length > 0 && (
        <button type="button" className="gx-promo" onClick={() => setKind("deals")}>
          <span className="gx-promo-copy">
            <span className="gx-promo-eyebrow">{c("dealEyebrow")}</span>
            <span className="gx-promo-title">{c("dealTitle")}</span>
            <span className="gx-promo-text">{deals.length === 1 ? c("dealTextOne") : c("dealText", { n: deals.length })}</span>
          </span>
          <Ico k="arrow" s={24} />
        </button>
      )}

      {(filtered || searching) && (
        <p className="gx-resultline" role="status">
          <span>{count(searching ? results.length : shown.length)}</span>
          {filtered && <button type="button" className="gx-textbtn" onClick={() => setFilter({ kind: "all", tags: [], sort: "rec", avail: false })}>{c("clearFilters")}</button>}
        </p>
      )}

      {searching ? (results.length ? <section className="gx-sec">{grid(results)}</section> : empty)
        : !sections.length ? empty : (
          <>
            {sections.length > 1 && <CategoryBar tabs={sections.map((s) => ({ id: s.id, label: s.tab }))} active={active} onPick={pick} />}
            {sections.map((s) => (
              <section key={s.id} id={`sec-${s.id}`} data-cat={s.id} className="gx-sec" aria-labelledby={`sech-${s.id}`}>
                <div className="gx-sec-head">
                  {s.big && <span className="gx-eyebrow">{c("setsEyebrow")}</span>}
                  <h2 id={`sech-${s.id}`} className="gx-sec-h">{s.title}</h2>
                  {!filtered && <span className="gx-sec-n">{count(s.list.length)}</span>}
                </div>
                {s.big ? <div className="gx-sets">{s.list.map((m) => <SetCard key={m.id} m={m} {...cardProps(m)} />)}</div> : grid(s.list)}
              </section>
            ))}
          </>
        )}

      <aside className="gx-notecard">
        <h3>{c("noteTitle")}</h3>
        <p>{c("noteText")}</p>
        <p className="gx-notecard-fine">{c("pricesNote", { vat: info.policy.vat_rate_bp / 100 })}
          {info.policy.service_charge_bp > 0 && <> {c("scNote", { sc: info.policy.service_charge_bp / 100 })}</>}</p>
      </aside>
    </>
  );
}
