import { Link } from "react-router-dom";

const FEATURES = [
  ["QR ordering", "Guests scan the table code, browse photos and order in Bangla or English. No app or sign-up."],
  ["Point of sale", "Dine-in, takeaway and delivery. Split payments across cash, bKash, Nagad, Bangla QR and card."],
  ["Kitchen display", "Tickets move from New to Preparing to Ready, with timers so nothing waits too long."],
  ["Service tasks", "Ready food and guest calls go to the right waiter, and escalate if nobody responds."],
  ["Rewards card", "Guests join with email or WhatsApp, earn points on every bill and receive member offers."],
  ["Customer messages", "Welcome, points and win-back messages are sent automatically. Announce new dishes."],
  ["Menu & recipes", "Change a price in one click. Recipes keep food cost and stock accurate."],
  ["Revenue & VAT", "Daily, weekly and monthly revenue, best sellers, a VAT sales register and P&L."],
];

export default function Landing() {
  return (
    <div className="site">
      <header className="snav"><div className="wrap">
        <div className="row" style={{ gap: 10 }}><div className="logo">R</div><span style={{ fontWeight: 600 }}>RestoNex</span></div>
        <nav className="links"><a href="#features">Product</a><a href="#pricing">Pricing</a></nav>
        <Link className="btn ghost" to="/login">Sign in</Link><Link className="btn pri" to="/signup">Get started</Link>
      </div></header>
      <section className="hero-s"><div className="wrap">
        <div className="label-sm" style={{ marginBottom: 12 }}>Restaurant management for Bangladesh</div>
        <h1>Run service, kitchen and payments from one system.</h1>
        <p>RestoNex connects table QR ordering, the POS, the kitchen and your waiters — and shows you revenue and best sellers at a glance.</p>
        <div className="row"><Link className="btn pri lg" to="/signup">Create your restaurant</Link><Link className="btn lg" to="/login">View the demo</Link></div>
      </div></section>
      <section className="sec" id="features"><div className="wrap">
        <h2 className="t">What's included</h2>
        <p className="st">Each role sees only what it needs — the waiter, the kitchen, the cashier and the owner.</p>
        <div className="grid g4" style={{ rowGap: 32 }}>{FEATURES.map(([h, d]) => <div key={h} className="feat"><h3>{h}</h3><p>{d}</p></div>)}</div>
      </div></section>
      <section className="sec" id="pricing"><div className="wrap">
        <h2 className="t">Pricing</h2>
        <p className="st">One monthly price per outlet. Payment-provider and SMS fees are passed through at cost.</p>
        <div className="grid g3">{[["Starter", "৳2,500", ["POS, QR ordering and kitchen display", "Service tasks", "Cash, bKash and Bangla QR", "Daily revenue summary"]],
          ["Growth", "৳3,500", ["Everything in Starter", "Rewards card and customer messages", "Inventory and recipes", "P&L and VAT register"], true],
          ["Chain", "Custom", ["Multiple branches", "Central reporting", "API access", "Dedicated support"]]].map(([n, p, f, pop]) => (
          <div key={n} className={`plan ${pop ? "pop" : ""}`}><h3>{n}</h3><div className="pr">{p}</div><div className="small muted">per outlet / month</div>
            <ul>{f.map((x) => <li key={x}>{x}</li>)}</ul><Link className={`btn ${pop ? "pri" : ""}`} to="/signup">Get started</Link></div>))}</div>
        <p className="small muted" style={{ marginTop: 16 }}>Illustrative prices.</p>
      </div></section>
      <footer className="foot"><div className="wrap">© {new Date().getFullYear()} RestoNex</div></footer>
    </div>
  );
}
