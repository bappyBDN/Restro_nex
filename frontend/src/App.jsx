import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./lib/auth";
import Layout, { HOME, NAV } from "./components/Layout";
import { Loading } from "./components/ui";
import Landing from "./pages/Landing";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Sales = lazy(() => import("./pages/Sales"));
const Pos = lazy(() => import("./pages/Pos"));
const Orders = lazy(() => import("./pages/Orders"));
const Floor = lazy(() => import("./pages/Floor"));
const Waiter = lazy(() => import("./pages/Waiter"));
const Kitchen = lazy(() => import("./pages/Kitchen"));
const Menu = lazy(() => import("./pages/Menu"));
const Customers = lazy(() => import("./pages/Customers"));
const Mailbox = lazy(() => import("./pages/Mailbox"));
const Inventory = lazy(() => import("./pages/Inventory"));
const Finance = lazy(() => import("./pages/Finance"));
const Insights = lazy(() => import("./pages/Insights"));
const Staff = lazy(() => import("./pages/Settings").then((m) => ({ default: () => <m.default initial="users" /> })));
const Settings = lazy(() => import("./pages/Settings"));
const GuestMenu = lazy(() => import("./pages/guest/GuestMenu"));

const PAGES = { dashboard: Dashboard, sales: Sales, pos: Pos, orders: Orders, floor: Floor, waiter: Waiter, kitchen: Kitchen,
  menu: Menu, customers: Customers, mailbox: Mailbox, inventory: Inventory, finance: Finance, insights: Insights, staff: Staff, settings: Settings };

function Home() {
  const { me, canAny } = useAuth();
  const first = NAV.find((n) => !n.g && canAny(...n.p));
  return <Navigate to={HOME[me.role.home] && canAny(...NAV.find((n) => n.to === HOME[me.role.home]).p) ? HOME[me.role.home] : first?.to || "/login"} replace />;
}

function Guard({ k, children }) {
  const { canAny } = useAuth();
  const n = NAV.find((x) => x.k === k);
  return canAny(...n.p) ? children : <Home />;
}

export default function App() {
  const { me, loading } = useAuth();
  if (loading) return <Loading />;
  return (
    <Suspense fallback={<Loading />}>
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/m/:qr/*" element={<GuestMenu />} />
      <Route path="/login" element={me ? <Home /> : <Login />} />
      <Route path="/signup" element={me ? <Home /> : <Signup />} />
      <Route path="/app" element={me ? <Layout /> : <Navigate to="/login" replace />}>
        <Route index element={<Home />} />
        {Object.entries(PAGES).map(([k, C]) => <Route key={k} path={k} element={<Guard k={k}><C /></Guard>} />)}
        <Route path="*" element={<Home />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  );
}
