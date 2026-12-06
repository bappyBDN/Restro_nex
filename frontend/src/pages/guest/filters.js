/* Menu filters, frontend-only, driven by data the restaurant can already create in the admin.

   The API has no "set menu" or "discount" field. Until one is approved (see docs 08, backend
   requests), a dish counts as:
   - a SET MENU when its category is named like one ("Set Menus", "Combos", "Platters", "Thali",
     "সেট মেনু", …) or it carries a `set` / `combo` tag;
   - a DEAL when its category is named like one ("Deals", "Offers", "Discounts", "অফার", "ছাড়", …)
     or it carries a `deal` / `offer` / `discount` tag, or (forward-compatible) the API sends a
     `compare_at_price_paisa` higher than its price.
   Nothing here invents prices: a "was" price is only shown when the API provides one. */

const SET_RE = /\b(set ?menus?|sets|combos?|platters?|thalis?|bundles?|meal ?deals?|family ?packs?)\b/i;
const SET_BN = /(সেট|কম্বো|প্ল্যাটার|থালি|প্যাকেজ)/;
const DEAL_RE = /\b(deals?|offers?|discounts?|promos?|promotions?|happy ?hours?|specials? offers?)\b/i;
const DEAL_BN = /(অফার|ছাড়|ছাড়|ডিল|ডিসকাউন্ট)/;

export const isSetCat = (ct) => !!ct && (SET_RE.test(ct.name_en || "") || SET_BN.test(ct.name_bn || ""));
export const isDealCat = (ct) => !!ct && !isSetCat(ct) && (DEAL_RE.test(ct.name_en || "") || DEAL_BN.test(ct.name_bn || ""));

/** The API now sends real item discounts (owner/manager set them in Menu). Map a running discount onto the
    fields the cards already understand: price_from_paisa = what the guest pays, compare_at_price_paisa = the
    list price. The server charges the same discounted price when the order is placed. */
export function withDiscounts(info) {
  if (!info?.menu) return info;
  const items = info.menu.items.map((m) => (m.discount && m.price_from_final_paisa < m.price_from_paisa
    ? { ...m, compare_at_price_paisa: m.price_from_paisa, price_from_paisa: m.price_from_final_paisa } : m));
  return { ...info, menu: { ...info.menu, items } };
}

export const wasPrice = (m) => (m.compare_at_price_paisa > m.price_from_paisa ? m.compare_at_price_paisa : 0);
export const pctOff = (m) => { const w = wasPrice(m); return w ? Math.round((1 - m.price_from_paisa / w) * 100) : 0; };

export function classify(menu) {
  const catById = Object.fromEntries(menu.categories.map((ct) => [ct.id, ct]));
  const isSet = (m) => isSetCat(catById[m.category_id]) || m.tags.includes("set") || m.tags.includes("combo");
  const isDeal = (m) => !!wasPrice(m) || isDealCat(catById[m.category_id]) || ["deal", "offer", "discount"].some((t) => m.tags.includes(t));
  return { catById, isSet, isDeal };
}

/** Dietary / label chips offered, in this order, when at least one dish carries the tag. */
export const DIET = ["veg", "halal", "spicy", "new"];

export const EMPTY_FILTER = { kind: "all", tags: [], sort: "rec", avail: false };
export const filterCount = (f) => (f.kind !== "all" ? 1 : 0) + f.tags.length + (f.sort !== "rec" ? 1 : 0) + (f.avail ? 1 : 0);
export const isFiltered = (f) => filterCount(f) > 0;

export function applyFilter(items, f, cls) {
  let out = items.filter((m) =>
    (f.kind === "all" || (f.kind === "sets" ? cls.isSet(m) : cls.isDeal(m)))
    && f.tags.every((t) => m.tags.includes(t))
    && (!f.avail || m.is_available));
  if (f.sort === "low") out = out.slice().sort((a, b) => a.price_from_paisa - b.price_from_paisa);
  if (f.sort === "high") out = out.slice().sort((a, b) => b.price_from_paisa - a.price_from_paisa);
  return out;
}
