import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { ADMIN_BN, ADMIN_EN } from "./strings";

const DICT = {
  en: {
    dashboard: "Overview", sales: "Revenue & analytics", pos: "POS & billing", orders: "Orders", floor: "Tables",
    waiter: "Service tasks", kitchen: "Kitchen display", menu: "Menu", customers: "Customers", mailbox: "Mailbox",
    inventory: "Inventory", finance: "Finance & VAT", insights: "Business Insights", staff: "Users", settings: "Settings",
    g_operate: "Operations", g_grow: "Business", g_back: "Back office", g_admin: "Admin",
    // guest
    search: "Search dishes…", popular: "Popular", view_cart: "View cart", add: "Add to cart", place: "Place order",
    required: "Required", optional: "Optional", note: "Special instructions", your_order: "Your order",
    add_more: "Add more items", sold_out: "Sold out", items: "items", from: "from", call_waiter: "Call waiter",
    request_bill: "Request bill", water: "Water", no_signup: "No sign-up needed", cart: "Your cart",
    order_sent: "Order sent to the kitchen", track: "Track my order", rewards: "Rewards card", earn_points: "Earn points & get offers",
    join_title: "Join our rewards card", join_sub: "Get points on every order and member-only discounts. Your number or email is only used for your card.",
    email: "Email", whatsapp: "WhatsApp", send_code: "Send code", verify: "Verify & get my card", your_name: "Your name (optional)",
    code_sent: "Enter the 6-digit code we sent to", skip: "Maybe later", points: "points", worth: "worth",
    offers_for_you: "Offers for you", show_staff: "Show this card to the cashier when paying — your points are added automatically.",
    table_closed: "Your table is not open yet", ask_staff: "Please ask a waiter to open your table.",
    total: "Total", subtotal: "Subtotal", vat: "VAT", service: "Service charge", rounding: "Rounding",
    order_note: "Note for the whole order", allergens: "Contains", tell_staff: "tell staff about allergies",
    next_tier: "more points to", marketing: "Send me new dishes and offers by email/WhatsApp",
  },
  bn: {
    dashboard: "ড্যাশবোর্ড", sales: "বিক্রি ও আয়", pos: "পিওএস ও বিল", orders: "অর্ডার", floor: "ফ্লোর ও টেবিল",
    waiter: "ওয়েটার অ্যাপ", kitchen: "কিচেন ডিসপ্লে", menu: "মেনু", customers: "গ্রাহক ও লয়্যালটি", mailbox: "মেইলবক্স",
    inventory: "স্টক", finance: "হিসাব ও ভ্যাট", insights: "খবর নিন", staff: "স্টাফ ও রোল", settings: "সেটিংস",
    g_operate: "পরিচালনা", g_grow: "ব্যবসা বৃদ্ধি", g_back: "ব্যাক অফিস", g_admin: "অ্যাডমিন",
    search: "খাবার খুঁজুন…", popular: "জনপ্রিয়", view_cart: "কার্ট দেখুন", add: "কার্টে যোগ করুন", place: "অর্ডার দিন",
    required: "আবশ্যক", optional: "ঐচ্ছিক", note: "বিশেষ নির্দেশনা", your_order: "আপনার অর্ডার",
    add_more: "আরও যোগ করুন", sold_out: "শেষ", items: "আইটেম", from: "শুরু", call_waiter: "ওয়েটার ডাকুন",
    request_bill: "বিল চাই", water: "পানি", no_signup: "রেজিস্ট্রেশন লাগবে না", cart: "আপনার কার্ট",
    order_sent: "অর্ডার কিচেনে পাঠানো হয়েছে", track: "অর্ডার দেখুন", rewards: "রিওয়ার্ড কার্ড", earn_points: "পয়েন্ট জমান ও অফার পান",
    join_title: "আমাদের রিওয়ার্ড কার্ডে যোগ দিন", join_sub: "প্রতিটি অর্ডারে পয়েন্ট আর সদস্যদের জন্য বিশেষ ছাড়। আপনার নম্বর বা ইমেইল শুধু কার্ডের জন্য ব্যবহার হবে।",
    email: "ইমেইল", whatsapp: "হোয়াটসঅ্যাপ", send_code: "কোড পাঠান", verify: "যাচাই করে কার্ড নিন", your_name: "আপনার নাম (ঐচ্ছিক)",
    code_sent: "৬ সংখ্যার কোডটি লিখুন, পাঠানো হয়েছে", skip: "পরে করব", points: "পয়েন্ট", worth: "মূল্য",
    offers_for_you: "আপনার জন্য অফার", show_staff: "বিল দেওয়ার সময় ক্যাশিয়ারকে কার্ডটি দেখান — পয়েন্ট নিজে থেকেই যোগ হবে।",
    table_closed: "আপনার টেবিল এখনো খোলা হয়নি", ask_staff: "অনুগ্রহ করে ওয়েটারকে টেবিল খুলতে বলুন।",
    total: "মোট", subtotal: "উপমোট", vat: "ভ্যাট", service: "সার্ভিস চার্জ", rounding: "রাউন্ডিং",
    order_note: "পুরো অর্ডারের জন্য নোট", allergens: "রয়েছে", tell_staff: "অ্যালার্জি থাকলে কর্মীকে বলুন",
    next_tier: "পয়েন্ট বাকি", marketing: "নতুন খাবার ও অফারের খবর ইমেইল/হোয়াটসঅ্যাপে পাঠান",
  },
};

// Staff-app wording (lib/strings.js) is layered over the original keys; existing keys keep working.
Object.assign(DICT.en, ADMIN_EN);
Object.assign(DICT.bn, ADMIN_BN);

const fill = (s, vars) => (vars ? String(s).replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m)) : s);

const LangCtx = createContext(null);

export function LangProvider({ children }) {
  const [lang, setLang] = useState(localStorage.getItem("rnx_lang") || "en");
  useEffect(() => {
    localStorage.setItem("rnx_lang", lang);
    document.documentElement.lang = lang;
  }, [lang]);
  const t = useCallback((k, vars) => fill(DICT[lang][k] ?? DICT.en[k] ?? k, vars), [lang]);
  return <LangCtx.Provider value={{ lang, setLang, t }}>{children}</LangCtx.Provider>;
}

export const useLang = () => useContext(LangCtx);
