/* All guest-facing copy, English + Bangla. One source for the QR experience.
   `{n}`-style placeholders are filled by fmt(). */
export const COPY = {
  en: {
    // masthead & navigation
    table: "Table", checkedIn: "Checked in", browsing: "Browsing", switchLang: "বাংলা", switchLangLabel: "Switch to Bangla",
    service: "Service", nav_menu: "Menu", nav_orders: "Orders", nav_seating: "Seating", nav_rewards: "Rewards",
    closedMenu: "Ordering opens when staff check you in. You can browse the menu and reserve a table meanwhile.",
    // live order strip
    yourOrder: "Your order", liveItems: "{n} items", liveItem: "1 item", track: "Track",
    // menu
    popularHere: "Popular here", search: "Search dishes", searchLabel: "Search the menu", cancel: "Cancel",
    noMatch: "No dishes match “{q}”", noMatchSub: "Try another name, or browse the sections.", clearSearch: "Clear search",
    from: "from", add: "Add", soldOut: "Sold out", inCart: "{n} in your order", less: "Remove one", more: "Add one",
    tag_spicy: "Spicy", tag_veg: "Vegetarian", tag_halal: "Halal", tag_new: "New", tag_popular: "Popular",
    added: "{name} added", emptySection: "Nothing here yet",
    // item sheet
    close: "Close", allergens: "Contains", tellStaff: "tell staff about allergies", size: "Size", chooseOne: "Choose 1",
    upTo: "Up to {n}", required: "Required", optional: "Optional", note: "Special instructions", notePh: "e.g. less oil, no onion",
    addToOrder: "Add · {price}", update: "Update · {price}", chooseRequired: "Choose {n} more", qty: "Quantity",
    // cart
    cart: "Your order", cartEmpty: "Your order is empty", cartEmptySub: "Add dishes from the menu — they will appear here.",
    backToMenu: "Back to menu", edit: "Edit", remove: "Remove", noteShort: "Note", subtotal: "Subtotal", serviceCharge: "Service charge",
    vat: "VAT", total: "Total", orderNote: "Note for the whole order", orderNotePh: "Anything the kitchen should know",
    placeOrder: "Send to kitchen", sending: "Sending…", earnPoints: "Earn points & get offers",
    earnsOn: "This order earns points on card {card}", viewOrder: "View order", items: "{n} items", item: "1 item",
    // placed
    sent: "Sent to the kitchen", sentSub: "Order #{no} · Table {table}", readyIn: "Usually ready in about {n} min",
    trackOrder: "Track my order",
    // orders
    noOrders: "No orders yet", noOrdersSub: "Add dishes from the menu and they will appear here with live status.",
    orderNo: "Order #{no}", placedAt: "placed {time}", billSoFar: "Table bill so far", readyAround: "Ready around {time}",
    step_sent: "Sent", step_cooking: "Preparing", step_ready: "Ready", step_served: "Served",
    st_PLACED: "Sent to kitchen", st_ACCEPTED: "Accepted", st_PREPARING: "Being prepared", st_READY: "Ready", st_SERVED: "Served",
    st_COLLECTED: "Collected", st_CANCELLED: "Cancelled",
    ost_PLACED: "Sent to the kitchen", ost_IN_PROGRESS: "Being prepared", ost_PARTIALLY_READY: "Partly ready",
    ost_FULFILLED: "Served", ost_CLOSED: "Paid & completed", ost_CANCELLED: "Cancelled",
    // service
    serviceTitle: "How can we help?", serviceSub: "Your request goes straight to your waiter.",
    callWaiter: "Call waiter", callWaiterSub: "Someone will come to your table",
    water: "Water", waterSub: "Fresh drinking water",
    requestBill: "Request bill", requestBillSub: "We'll bring the bill to your table",
    billConfirm: "Request the bill for Table {table}?", billConfirmSub: "You can still order after asking — the bill will be updated.",
    yesRequest: "Yes, bring the bill", notYet: "Not yet",
    waiterOnWay: "A waiter is on the way", waterOnWay: "Water is on the way", billOnWay: "Your bill is on the way",
    reminded: "{msg} (reminded ×{n})", requestedAgo: "Requested {ago}", remindAgain: "Remind",
    // seating & reserve
    findTable: "Find a table", liveStatus: "Live", updated: "updated {ago}", justNow: "just now", minAgo: "{n} min ago",
    total_: "Total", available: "Available", occupied: "Occupied", reserved: "Reserved", you: "You", seats: "seats", tables: "tables",
    selectTable: "Tap an available table to reserve it", planning: "Planning your next visit?", reserveCta: "Reserve a table",
    reserveTitle: "Reserve a table", reserveSub: "Choose your visit details below.", date: "Date", time: "Time", guests: "Guests",
    guestOne: "guest", guestMany: "guests", preferred: "Preferred table", subject: "Subject to confirmation",
    noTables: "No table is free for this party size at this time. Try another time.", contact: "Contact details",
    yourName: "Your name", phone: "Mobile number", request: "Request reservation", confirmedNote: "The restaurant confirms availability after you send the request.",
    sentRes: "Reservation requested", sentResSub: "The restaurant will confirm shortly. Keep this reference:", myRes: "Your reservations",
    back: "Back", status: "Status", enterName: "Enter your name", enterPhone: "Enter a valid mobile number (01XXXXXXXXX)",
    REQUESTED: "Awaiting confirmation", CONFIRMED: "Confirmed", SEATED: "Seated", CANCELLED: "Cancelled", NO_SHOW: "Missed",
    // rewards
    rewards: "Rewards card", joinTitle: "Join our rewards card",
    joinSub: "Get points on every order and member-only offers. Your number or email is only used for your card.",
    email: "Email", whatsapp: "WhatsApp", sendCode: "Send code", verify: "Verify & get my card", yourNameOpt: "Your name (optional)",
    codeSent: "Enter the 6-digit code we sent to", skip: "Maybe later", points: "points", worth: "worth", member: "Member",
    offersForYou: "Offers for you", noOffers: "No offers right now.", askCashier: "Ask the cashier to apply it when you pay",
    pointsHistory: "Points history", showStaff: "Show this card to the cashier when paying — your points are added automatically.",
    tableClosed: "Your table is not open yet", askStaff: "Please ask a waiter to open your table.",
    nextTier: "{n} more points to {tier}", marketing: "Send me new dishes and offers by email/WhatsApp",
    visits: "{n} visits", visit: "1 visit", removeCard: "Remove card from this phone", demoCode: "Demo mode: your code is",
    verifyCode: "Verification code", resend: "Send a new code",
    cardIssued: "Card {card} · {n} welcome points", welcomeBack: "Welcome back · {n} points",
    // errors / misc
    fatalHelp: "Please ask a member of staff for help.", loading: "Loading the menu",
    credit: "Photo",
    pricesNote: "Prices in taka. VAT {vat}% is added to the bill.", scNote: "Service charge {sc}%.",
  },
  bn: {
    table: "টেবিল", checkedIn: "চেক-ইন হয়েছে", browsing: "শুধু দেখছেন", switchLang: "English", switchLangLabel: "ইংরেজিতে দেখুন",
    service: "সার্ভিস", nav_menu: "মেনু", nav_orders: "অর্ডার", nav_seating: "বসার জায়গা", nav_rewards: "রিওয়ার্ড",
    closedMenu: "স্টাফ চেক-ইন করালে অর্ডার করা যাবে। এর মধ্যে মেনু দেখুন বা টেবিল রিজার্ভ করুন।",
    yourOrder: "আপনার অর্ডার", liveItems: "{n}টি আইটেম", liveItem: "১টি আইটেম", track: "দেখুন",
    popularHere: "এখানে জনপ্রিয়", search: "খাবার খুঁজুন", searchLabel: "মেনুতে খুঁজুন", cancel: "বাতিল",
    noMatch: "“{q}” নামে কোনো খাবার নেই", noMatchSub: "অন্য নাম লিখুন, অথবা মেনু দেখুন।", clearSearch: "খোঁজা মুছুন",
    from: "শুরু", add: "যোগ করুন", soldOut: "শেষ", inCart: "অর্ডারে {n}টি", less: "একটি কমান", more: "একটি বাড়ান",
    tag_spicy: "ঝাল", tag_veg: "নিরামিষ", tag_halal: "হালাল", tag_new: "নতুন", tag_popular: "জনপ্রিয়",
    added: "{name} যোগ হয়েছে", emptySection: "এখানে এখনো কিছু নেই",
    close: "বন্ধ করুন", allergens: "রয়েছে", tellStaff: "অ্যালার্জি থাকলে কর্মীকে বলুন", size: "সাইজ", chooseOne: "১টি বেছে নিন",
    upTo: "সর্বোচ্চ {n}টি", required: "আবশ্যক", optional: "ঐচ্ছিক", note: "বিশেষ নির্দেশনা", notePh: "যেমন: তেল কম, পেঁয়াজ ছাড়া",
    addToOrder: "যোগ করুন · {price}", update: "আপডেট · {price}", chooseRequired: "আরও {n}টি বেছে নিন", qty: "পরিমাণ",
    cart: "আপনার অর্ডার", cartEmpty: "অর্ডারে এখনো কিছু নেই", cartEmptySub: "মেনু থেকে খাবার যোগ করুন — এখানে দেখা যাবে।",
    backToMenu: "মেনুতে ফিরুন", edit: "বদলান", remove: "সরান", noteShort: "নোট", subtotal: "উপমোট", serviceCharge: "সার্ভিস চার্জ",
    vat: "ভ্যাট", total: "মোট", orderNote: "পুরো অর্ডারের জন্য নোট", orderNotePh: "রান্নাঘরকে কিছু জানাতে চান?",
    placeOrder: "রান্নাঘরে পাঠান", sending: "পাঠানো হচ্ছে…", earnPoints: "পয়েন্ট জমান ও অফার পান",
    earnsOn: "এই অর্ডারে {card} কার্ডে পয়েন্ট জমা হবে", viewOrder: "অর্ডার দেখুন", items: "{n}টি আইটেম", item: "১টি আইটেম",
    sent: "রান্নাঘরে পাঠানো হয়েছে", sentSub: "অর্ডার #{no} · টেবিল {table}", readyIn: "সাধারণত প্রায় {n} মিনিটে তৈরি হয়",
    trackOrder: "অর্ডার দেখুন",
    noOrders: "এখনো কোনো অর্ডার নেই", noOrdersSub: "মেনু থেকে খাবার যোগ করুন, এখানে লাইভ অবস্থা দেখা যাবে।",
    orderNo: "অর্ডার #{no}", placedAt: "{time}-এ দেওয়া", billSoFar: "এখন পর্যন্ত বিল", readyAround: "আনুমানিক {time}-এ তৈরি",
    step_sent: "পাঠানো", step_cooking: "রান্না চলছে", step_ready: "তৈরি", step_served: "পরিবেশিত",
    st_PLACED: "রান্নাঘরে পাঠানো", st_ACCEPTED: "গৃহীত", st_PREPARING: "রান্না চলছে", st_READY: "তৈরি", st_SERVED: "পরিবেশিত",
    st_COLLECTED: "নেওয়া হয়েছে", st_CANCELLED: "বাতিল",
    ost_PLACED: "রান্নাঘরে পাঠানো হয়েছে", ost_IN_PROGRESS: "রান্না চলছে", ost_PARTIALLY_READY: "কিছু তৈরি",
    ost_FULFILLED: "পরিবেশিত", ost_CLOSED: "পরিশোধিত", ost_CANCELLED: "বাতিল",
    serviceTitle: "কীভাবে সাহায্য করতে পারি?", serviceSub: "আপনার অনুরোধ সরাসরি ওয়েটারের কাছে যাবে।",
    callWaiter: "ওয়েটার ডাকুন", callWaiterSub: "কেউ আপনার টেবিলে আসবেন",
    water: "পানি", waterSub: "বিশুদ্ধ খাবার পানি",
    requestBill: "বিল চাই", requestBillSub: "বিল আপনার টেবিলে আনা হবে",
    billConfirm: "টেবিল {table}-এর বিল চাইবেন?", billConfirmSub: "বিল চাওয়ার পরেও অর্ডার করা যাবে — বিল আপডেট হবে।",
    yesRequest: "হ্যাঁ, বিল আনুন", notYet: "এখন না",
    waiterOnWay: "ওয়েটার আসছে", waterOnWay: "পানি আসছে", billOnWay: "বিল আসছে",
    reminded: "{msg} (মনে করানো হয়েছে ×{n})", requestedAgo: "অনুরোধ করা হয়েছে {ago}", remindAgain: "আবার বলুন",
    findTable: "টেবিল খুঁজুন", liveStatus: "লাইভ", updated: "{ago} আপডেট", justNow: "এইমাত্র", minAgo: "{n} মিনিট আগে",
    total_: "মোট", available: "খালি", occupied: "ভরা", reserved: "রিজার্ভড", you: "আপনি", seats: "আসন", tables: "টেবিল",
    selectTable: "রিজার্ভ করতে খালি টেবিলে চাপুন", planning: "পরের বার আসার পরিকল্পনা?", reserveCta: "টেবিল রিজার্ভ করুন",
    reserveTitle: "টেবিল রিজার্ভ করুন", reserveSub: "আপনার আসার তথ্য দিন।", date: "তারিখ", time: "সময়", guests: "অতিথি",
    guestOne: "জন", guestMany: "জন", preferred: "পছন্দের টেবিল", subject: "নিশ্চিতকরণ সাপেক্ষে",
    noTables: "এই সময়ে এত জনের টেবিল খালি নেই। অন্য সময় বেছে নিন।", contact: "যোগাযোগ",
    yourName: "আপনার নাম", phone: "মোবাইল নম্বর", request: "রিজার্ভেশনের অনুরোধ পাঠান", confirmedNote: "অনুরোধ পাঠানোর পর রেস্টুরেন্ট নিশ্চিত করবে।",
    sentRes: "রিজার্ভেশনের অনুরোধ পাঠানো হয়েছে", sentResSub: "রেস্টুরেন্ট শীঘ্রই নিশ্চিত করবে। এই কোডটি রাখুন:", myRes: "আপনার রিজার্ভেশন",
    back: "ফিরে যান", status: "অবস্থা", enterName: "আপনার নাম লিখুন", enterPhone: "সঠিক মোবাইল নম্বর দিন (01XXXXXXXXX)",
    REQUESTED: "নিশ্চিতকরণের অপেক্ষায়", CONFIRMED: "নিশ্চিত", SEATED: "বসেছেন", CANCELLED: "বাতিল", NO_SHOW: "আসেননি",
    rewards: "রিওয়ার্ড কার্ড", joinTitle: "আমাদের রিওয়ার্ড কার্ডে যোগ দিন",
    joinSub: "প্রতিটি অর্ডারে পয়েন্ট আর সদস্যদের জন্য বিশেষ ছাড়। আপনার নম্বর বা ইমেইল শুধু কার্ডের জন্য ব্যবহার হবে।",
    email: "ইমেইল", whatsapp: "হোয়াটসঅ্যাপ", sendCode: "কোড পাঠান", verify: "যাচাই করে কার্ড নিন", yourNameOpt: "আপনার নাম (ঐচ্ছিক)",
    codeSent: "৬ সংখ্যার কোডটি লিখুন, পাঠানো হয়েছে", skip: "পরে করব", points: "পয়েন্ট", worth: "মূল্য", member: "সদস্য",
    offersForYou: "আপনার জন্য অফার", noOffers: "এখন কোনো অফার নেই।", askCashier: "বিল দেওয়ার সময় ক্যাশিয়ারকে বলুন",
    pointsHistory: "পয়েন্টের ইতিহাস", showStaff: "বিল দেওয়ার সময় ক্যাশিয়ারকে কার্ডটি দেখান — পয়েন্ট নিজে থেকেই যোগ হবে।",
    tableClosed: "আপনার টেবিল এখনো খোলা হয়নি", askStaff: "অনুগ্রহ করে ওয়েটারকে টেবিল খুলতে বলুন।",
    nextTier: "{tier} হতে আর {n} পয়েন্ট", marketing: "নতুন খাবার ও অফারের খবর ইমেইল/হোয়াটসঅ্যাপে পাঠান",
    visits: "{n} বার এসেছেন", visit: "১ বার এসেছেন", removeCard: "এই ফোন থেকে কার্ড সরান", demoCode: "ডেমো মোড: আপনার কোড",
    verifyCode: "যাচাই কোড", resend: "নতুন কোড পাঠান",
    cardIssued: "কার্ড {card} · {n} স্বাগত পয়েন্ট", welcomeBack: "আবার স্বাগতম · {n} পয়েন্ট",
    fatalHelp: "অনুগ্রহ করে একজন কর্মীর সাহায্য নিন।", loading: "মেনু লোড হচ্ছে",
    credit: "ছবি",
    pricesNote: "দাম টাকায়। বিলে {vat}% ভ্যাট যোগ হবে।", scNote: "সার্ভিস চার্জ {sc}%।",
  },
};

const BN_DIGITS = "০১২৩৪৫৬৭৮৯";
/** Bangla numerals for counts in Bangla copy (prices keep Latin digits, like printed BD menus). */
export const bnNum = (v) => String(v).replace(/\d/g, (d) => BN_DIGITS[d]);

export function makeCopy(lang) {
  const dict = COPY[lang] || COPY.en;
  return (key, vars) => {
    let s = dict[key] ?? COPY.en[key] ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, lang === "bn" && typeof v === "number" ? bnNum(v) : v);
    return s;
  };
}
