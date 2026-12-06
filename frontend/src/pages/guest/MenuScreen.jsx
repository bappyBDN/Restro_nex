import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { tk } from "../../lib/format";
import { hasOptions } from "../../components/ItemOptions";
import { Ico } from "./icons";
import { Stepper } from "./kit";
import { GuestImg, dishName, dishDesc, catName } from "./parts";

const MARKS = ["new", "spicy", "veg", "halal"];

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
  return <span className="gx-price">{m.variants.length > 1 && <small>{c("from")} </small>}{tk(m.price_from_paisa)}</span>;
}

/** Add control: "Add" for a fresh dish; morphs into an inline stepper once a plain portion is in the order. */
function AddControl({ m, c, lang, canOrder, qty, inCart, onQuick, onDec, onOpen }) {
  if (!canOrder || !m.is_available) return null;
  const plain = !hasOptions(m);
  const name = dishName(m, lang);
  if (plain && qty > 0) {
    return <Stepper value={qty} onDec={onDec} onInc={onQuick} min={0} size="sm" label={name}
      decLabel={`${c("less")}: ${name}`} incLabel={`${c("more")}: ${name}`} />;
  }
  return (
    <span className="gx-add-wrap">
      {!plain && inCart > 0 && <span className="gx-incart">{c("inCart", { n: inCart })}</span>}
      <button type="button" className="gx-add" onClick={plain ? onQuick : onOpen} aria-label={`${c("add")}: ${name}`}>
        <Ico k="plus" s={15} w={1.9} /><span>{c("add")}</span>
      </button>
    </span>
  );
}

function DishRow({ m, feature, ...p }) {
  const { c, lang } = p;
  return (
    <article className={`gx-dish ${feature ? "is-feature" : ""} ${m.is_available ? "" : "is-out"}`}>
      {feature && m.image_url && <GuestImg src={m.image_url} w={960} ratio="3 / 2" alt="" className="gx-dish-hero" />}
      <div className="gx-dish-main">
        <div className="gx-dish-head">
          <button type="button" className="gx-dish-open" onClick={p.onOpen}><h3>{dishName(m, lang)}</h3></button>
          <span className="gx-leader" aria-hidden="true" />
          <PriceLine m={m} c={c} />
        </div>
        {dishDesc(m, lang) && <p className="gx-dish-desc">{dishDesc(m, lang)}</p>}
        <div className="gx-dish-foot">
          <Marks m={m} c={c} />
          <AddControl m={m} {...p} />
        </div>
      </div>
      {!feature && m.image_url && <GuestImg src={m.image_url} w={320} ratio="1 / 1" alt="" className="gx-dish-thumb" />}
    </article>
  );
}

function Rail({ items, lang, c, onOpen }) {
  if (items.length < 3) return null;
  return (
    <section className="gx-rail" aria-labelledby="gx-rail-h">
      <h2 id="gx-rail-h" className="gx-rail-h">{c("popularHere")}</h2>
      <ul className="gx-rail-track">
        {items.map((m) => (
          <li key={m.id}>
            <button type="button" className="gx-tile" onClick={() => onOpen(m)}>
              <GuestImg src={m.image_url} w={480} ratio="4 / 5" alt="" />
              <span className="gx-tile-name">{dishName(m, lang)}</span>
              <span className="gx-tile-price">{m.is_available ? <>{m.variants.length > 1 && <small>{c("from")} </small>}{tk(m.price_from_paisa)}</> : c("soldOut")}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Sticky section bar with scroll-spy and a sliding ink underline. */
function CategoryBar({ cats, active, onPick, lang, onSearch }) {
  const scroller = useRef(null);
  const bar = useRef(null);
  const [ind, setInd] = useState(null);
  useLayoutEffect(() => {
    const el = scroller.current?.querySelector(`[data-cat="${active}"]`);
    if (!el) return;
    setInd({ x: el.offsetLeft, w: el.offsetWidth });
    const s = scroller.current;
    const target = el.offsetLeft - (s.clientWidth - el.offsetWidth) / 2;
    s.scrollTo({ left: Math.max(0, target), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [active, cats, lang]);
  return (
    <nav className="gx-catbar" ref={bar} aria-label="Menu sections">
      <div className="gx-catbar-scroll" ref={scroller}>
        {cats.map((ct) => (
          <a key={ct.id} href={`#sec-${ct.id}`} data-cat={ct.id} aria-current={active === ct.id ? "true" : undefined}
            onClick={(e) => { e.preventDefault(); onPick(ct.id); }}>{catName(ct, lang)}</a>
        ))}
        {ind && <span className="gx-catbar-ind" style={{ transform: `translateX(${ind.x}px) scaleX(${ind.w})` }} aria-hidden="true" />}
      </div>
      <button type="button" className="gx-catbar-search" onClick={onSearch} aria-label="Search"><Ico k="search" s={19} /></button>
    </nav>
  );
}

export default function MenuScreen(props) {
  const { info, lang, c, canOrder, closedMsg, live, onTrack, cartQty, cartPlainQty, onOpen, onQuick, onDec, q, setQ } = props;
  const items = info.menu.items;
  const cats = useMemo(() => info.menu.categories.filter((ct) => items.some((m) => m.category_id === ct.id)), [info, items]);
  const popular = useMemo(() => items.filter((m) => m.tags.includes("popular") && m.image_url), [items]);
  const [active, setActive] = useState(cats[0]?.id);
  const [searching, setSearching] = useState(!!q);
  const spyLock = useRef(0);
  const searchInput = useRef(null);

  // scroll-spy: the section whose heading most recently passed under the sticky bar
  useEffect(() => {
    if (searching) return undefined;
    const secs = cats.map((ct) => document.getElementById(`sec-${ct.id}`)).filter(Boolean);
    const io = new IntersectionObserver((entries) => {
      if (Date.now() < spyLock.current) return;
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (vis[0]) setActive(vis[0].target.dataset.cat);
    }, { rootMargin: "-64px 0px -55% 0px" });
    secs.forEach((s) => io.observe(s));
    return () => io.disconnect();
  }, [cats, searching]);

  const pick = useCallback((id) => {
    setActive(id);
    spyLock.current = Date.now() + 700;
    document.getElementById(`sec-${id}`)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }, []);

  const openSearch = () => { setSearching(true); setTimeout(() => searchInput.current?.focus(), 30); };
  const closeSearch = () => { setSearching(false); setQ(""); };
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return items.filter((m) => `${m.name_en} ${m.name_bn || ""} ${m.description_en || ""} ${m.description_bn || ""}`.toLowerCase().includes(s));
  }, [items, q]);

  const rowProps = (m) => ({ c, lang, canOrder, qty: cartPlainQty(m), inCart: cartQty(m),
    onOpen: () => onOpen(m), onQuick: () => onQuick(m), onDec: () => onDec(m) });
  const branch = (info.restaurant.branch || "").split("·").pop().trim();

  return (
    <>
      <header className="gx-mast">
        <div className="gx-mast-top">
          <span className={`gx-table ${canOrder ? "is-on" : ""}`}>
            <i aria-hidden="true" />{c("table")} {info.table.code}<span className="gx-table-state"> · {canOrder ? c("checkedIn") : c("browsing")}</span>
          </span>
          <span className="gx-mast-actions">
            <button type="button" className="gx-textbtn" lang={lang === "bn" ? "en" : "bn"} onClick={props.onLang} aria-label={c("switchLangLabel")}>{c("switchLang")}</button>
            {canOrder && <button type="button" className="gx-service" onClick={props.onService}><Ico k="bell" s={17} /><span>{c("service")}</span></button>}
          </span>
        </div>
        <h1 className="gx-mast-name">{info.restaurant.name}</h1>
        {branch && <p className="gx-mast-sub">{branch}</p>}
        <div className="gx-mast-rule" aria-hidden="true" />
      </header>

      {!canOrder && <p className="gx-notice">{closedMsg || c("closedMenu")}</p>}

      {live && (
        <button type="button" className="gx-live" onClick={onTrack}>
          <span className="gx-live-dot" aria-hidden="true" />
          <span className="gx-live-txt"><b>{c("yourOrder")}</b> · {live.count === 1 ? c("liveItem") : c("liveItems", { n: live.count })} · {live.status}</span>
          <span className="gx-live-go">{c("track")}<Ico k="chev" s={15} w={1.8} /></span>
        </button>
      )}

      {!searching && <Rail items={popular} lang={lang} c={c} onOpen={onOpen} />}

      {searching ? (
        <div className="gx-searchbar">
          <label className="gx-search">
            <Ico k="search" s={18} />
            <input ref={searchInput} value={q} onChange={(e) => setQ(e.target.value)} placeholder={c("search")} aria-label={c("searchLabel")}
              enterKeyHint="search" autoComplete="off" />
          </label>
          <button type="button" className="gx-textbtn" onClick={closeSearch}>{c("cancel")}</button>
        </div>
      ) : (
        <CategoryBar cats={cats} active={active} onPick={pick} lang={lang} onSearch={openSearch} />
      )}

      {searching ? (
        <section className="gx-sec">
          {q.trim() && !results.length && (
            <div className="gx-empty">
              <p className="gx-empty-h">{c("noMatch", { q: q.trim() })}</p>
              <p>{c("noMatchSub")}</p>
              <button type="button" className="gx-btn quiet" onClick={() => setQ("")}>{c("clearSearch")}</button>
            </div>
          )}
          {results.map((m) => <DishRow key={m.id} m={m} {...rowProps(m)} />)}
        </section>
      ) : cats.map((ct) => {
        const list = items.filter((m) => m.category_id === ct.id);
        const leadId = list.find((m) => m.image_url && m.is_available && !(popular.length >= 3 && popular.includes(m)))?.id;
        return (
          <section key={ct.id} id={`sec-${ct.id}`} data-cat={ct.id} className="gx-sec" aria-labelledby={`sech-${ct.id}`}>
            <h2 id={`sech-${ct.id}`} className="gx-sec-h">{catName(ct, lang)}</h2>
            {list.map((m) => <DishRow key={m.id} m={m} feature={m.id === leadId} {...rowProps(m)} />)}
          </section>
        );
      })}
      {!searching && <p className="gx-colophon">{c("pricesNote", { vat: info.policy.vat_rate_bp / 100 })}
        {info.policy.service_charge_bp > 0 && <> {c("scNote", { sc: info.policy.service_charge_bp / 100 })}</>}</p>}
    </>
  );
}
