import { Link } from "react-router-dom";
import { Icon } from "../components/ui";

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
        <Link to="/" className="site-brand" aria-label="RestoNex home"><div className="logo">R</div><span>RestoNex<span className="brand-period">.</span></span></Link>
        <nav className="links"><a href="#features">Product</a></nav>
        <Link className="btn ghost" to="/login">Sign in</Link><Link className="btn pri" to="/signup">Get started</Link>
      </div></header>
      <section className="hero-s"><div className="wrap hero-grid">
        <div className="hero-copy">
          <div className="eyebrow"><span />Made for restaurants in Bangladesh</div>
          <h1>Less busywork.<br />More <em>happy tables.</em></h1>
          <p>From the first order to the last bill, bring your team together in one simple workspace. Spend less time managing, and more time making guests feel at home.</p>
          <div className="row w"><Link className="btn pri lg" to="/signup">Set up your restaurant <span aria-hidden="true">↗</span></Link><Link className="btn lg" to="/login">Explore the demo</Link></div>
          <div className="hero-details"><span>Bangla & English</span><span>Built for your whole team</span></div>
        </div>
        <div className="service-preview" aria-label="Illustration of the restaurant workflow">
          <div className="preview-top"><div className="row"><div className="logo">R</div><b>A little more in sync.</b></div><span className="preview-label">A look inside</span></div>
          <div className="preview-photo"><div><span>GOOD FOOD. GREAT SERVICE.</span><h2>Your floor.<br />Flowing beautifully.</h2></div></div>
          <div className="preview-workflow">
            {[["guest", "01", "Scan & settle in", "Guests order at their own pace."], ["kds", "02", "Fresh from the kitchen", "Your team knows what's next."], ["pos", "03", "End on a good note", "Simple bills. Happier goodbyes."]].map(([icon, n, title, text]) => <div className="workflow-row" key={n}><span className="workflow-icon"><Icon k={icon} s={22} /></span><div><b>{title}</b><small>{text}</small></div><span className="workflow-number">{n}</span></div>)}
          </div>
        </div>
      </div></section>
      <section className="sec" id="features"><div className="wrap">
        <div className="eyebrow">ONE TEAM. ONE WORKSPACE.</div>
        <h2 className="t">Everything behind a great service.</h2>
        <p className="st">A clearer day for you. A smoother shift for your team. A better experience for every guest.</p>
        <div className="grid g4">{FEATURES.map(([h, d], i) => <div key={h} className="feat"><span className="feature-icon"><Icon k={["guest", "pos", "kds", "waiter", "cust", "mail", "menu", "rep"][i]} s={23} /></span><h3>{h}</h3><p>{d}</p></div>)}</div>
      </div></section>
      <footer className="foot"><div className="wrap">© {new Date().getFullYear()} RestoNex</div></footer>
    </div>
  );
}
