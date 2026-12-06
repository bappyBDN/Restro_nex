import { useState } from "react";
import { Ico } from "./icons";

export const dishName = (m, lang) => (lang === "bn" && m.name_bn ? m.name_bn : m.name_en);
export const dishDesc = (m, lang) => (lang === "bn" && m.description_bn ? m.description_bn : m.description_en);
export const catName = (ct, lang) => (lang === "bn" && ct.name_bn ? ct.name_bn : ct.name_en);
export const lineName = (l, lang) => (lang === "bn" && l.name_bn ? l.name_bn : l.name);

const SIZES = [160, 320, 480, 640, 960];
/** Dish photo in a fixed-ratio box (no layout shift), with server-resized srcset for dense screens. */
export function GuestImg({ src, w = 320, ratio = "1 / 1", alt = "", className = "", eager = false }) {
  const [loaded, setLoaded] = useState(false);
  const isApi = src && src.startsWith("/api/public/images/");
  const url = isApi ? `${src}?w=${w}` : src;
  const srcSet = isApi ? SIZES.filter((s) => s >= w / 2 && s <= w * 2.5).map((s) => `${src}?w=${s} ${s}w`).join(", ") : undefined;
  return (
    <span className={`gx-img ${loaded ? "is-loaded" : ""} ${className}`} style={{ aspectRatio: ratio }}>
      {url && <img src={url} srcSet={srcSet} sizes={`${w / 2}px`} alt={alt} loading={eager ? "eager" : "lazy"} decoding="async"
        onLoad={() => setLoaded(true)} onError={() => setLoaded(true)} />}
    </span>
  );
}

/** Page intro set on the wood: eyebrow, display title, sub line; optional back button and aside. */
export function Intro({ eyebrow, title, sub, onBack, backLabel, aside }) {
  return (
    <header className="gx-intro">
      {onBack && <button type="button" className="gx-back" onClick={onBack} aria-label={backLabel}><Ico k="back" s={20} w={1.8} /></button>}
      {(eyebrow || aside) && <div className="gx-intro-top">{eyebrow && <span className="gx-eyebrow">{eyebrow}</span>}{aside}</div>}
      <h1 className="gx-intro-title">{title}</h1>
      {sub && <p className="gx-intro-sub">{sub}</p>}
    </header>
  );
}

/** Stand-in for a dish without a photo: warm block with its emoji or initial. Never a fake photo. */
export function NoPhoto({ m, ratio = "4 / 3", className = "" }) {
  return <span className={`gx-img gx-nophoto ${className}`} style={{ aspectRatio: ratio }} aria-hidden="true"><span>{m.emoji || (m.name_en || "?").slice(0, 1)}</span></span>;
}
