import { useContext } from "react";
import { Link, Navigate, Outlet, useLocation } from "react-router-dom";
import {
  BarChart3,
  Bell,
  Building2,
  CalendarDays,
  CreditCard,
  LayoutDashboard,
  LogOut,
  Package,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  UserCog,
  Users,
  Wallet,
} from "lucide-react";
import { ROLES } from "../constants/roles.js";
import { isAdminRole, SessionContext } from "../session/SessionContext.jsx";
import { useChat } from "../chat/ChatContext.jsx";
import { EnsureAdminQueryClient } from "../query/queryClient";
import { BranchProvider } from "../branch/BranchContext";
import BranchSwitcher from "../branch/BranchSwitcher";
import NotificationBell from "./NotificationBell.jsx";

const STAFF_BLOCKED_PREFIXES = [
  "/dashboard",
  "/center-management",
  "/create-fixed-booking",
  "/staff",
  "/users",
  "/partner-applications",
  "/subscriptions",
  "/b2b-revenue",
  "/disputes",
  "/news-proposals",
  "/review-reports",
  "/news-approval",
  "/review-moderation",
  "/inventory",
  "/cashbook",
];

function navLinkClass(active) {
  return `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-medium transition-colors ${
    active
      ? "bg-emerald-50 text-emerald-700 border border-emerald-200/80"
      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/80 border border-transparent"
  }`;
}

function AdminLayoutShell({ admin, logout }) {
  const { openChat } = useChat();
  const location = useLocation();

  const isSuperAdmin = admin.role === ROLES.SUPER_ADMIN;
  const isStaff = admin.role === ROLES.STAFF;

  if (
    isStaff &&
    STAFF_BLOCKED_PREFIXES.some((prefix) => location.pathname.startsWith(prefix))
  ) {
    return <Navigate to="/center-status" replace />;
  }

  const roleLabel = isSuperAdmin
    ? "Super Admin"
    : isStaff
      ? "Nhân viên quầy"
      : "Quản lý cơ sở";
  const homePath = isStaff ? "/center-status" : "/dashboard";

  return (
    <>
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/80 shadow-xs">
        <div className="mx-auto max-w-7xl flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-2.5">
          <div className="flex items-center gap-2 sm:gap-5 flex-wrap">
            <Link
              to={homePath}
              className="flex items-center gap-2 text-slate-900 font-bold tracking-tight"
            >
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-emerald-600 text-white text-sm font-bold shadow-sm">
                BM
              </span>
              <span className="hidden sm:inline text-sm">Badminton Manager</span>
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200">
                Admin
              </span>
            </Link>

            <nav aria-label="Điều hướng quản trị" className="flex items-center gap-1 flex-wrap">
              {!isStaff && (
                <Link
                  to="/dashboard"
                  className={navLinkClass(location.pathname === "/dashboard")}
                >
                  <LayoutDashboard size={15} aria-hidden="true" />
                  <span>Bảng điều khiển</span>
                </Link>
              )}
              <Link
                to="/center-status"
                className={navLinkClass(location.pathname.startsWith("/center-status"))}
              >
                <CalendarDays size={15} aria-hidden="true" />
                <span>{isStaff ? "Lịch sân & Quầy" : "Lịch sân"}</span>
              </Link>
              <Link
                to="/social-sessions"
                className={navLinkClass(location.pathname.startsWith("/social-sessions"))}
              >
                <Users size={15} aria-hidden="true" />
                <span>Xé vé</span>
              </Link>
              {!isSuperAdmin && (
                <Link
                  to="/pos"
                  className={navLinkClass(location.pathname.startsWith("/pos"))}
                >
                  <ShoppingCart size={15} aria-hidden="true" />
                  <span>POS & Ca trực</span>
                </Link>
              )}
              {!isStaff && (
                <Link
                  to="/inventory"
                  className={navLinkClass(location.pathname.startsWith("/inventory"))}
                >
                  <Package size={15} aria-hidden="true" />
                  <span>Kho hàng</span>
                </Link>
              )}
              {!isStaff && (
                <Link
                  to="/cashbook"
                  className={navLinkClass(location.pathname.startsWith("/cashbook"))}
                >
                  <Wallet size={15} aria-hidden="true" />
                  <span>Sổ quỹ & Lãi</span>
                </Link>
              )}
              {!isStaff && (
                <Link
                  to="/staff"
                  className={navLinkClass(location.pathname.startsWith("/staff"))}
                >
                  <UserCog size={15} aria-hidden="true" />
                  <span>Nhân viên</span>
                </Link>
              )}
              {!isStaff && (
                <Link
                  to="/subscriptions"
                  className={navLinkClass(location.pathname.startsWith("/subscriptions"))}
                >
                  <CreditCard size={15} aria-hidden="true" />
                  <span>Gói SaaS</span>
                </Link>
              )}
              {isSuperAdmin && (
                <Link
                  to="/partner-applications"
                  className={navLinkClass(location.pathname.startsWith("/partner-applications"))}
                >
                  <Building2 size={15} aria-hidden="true" />
                  <span>Đối tác</span>
                </Link>
              )}
              {isSuperAdmin && (
                <Link
                  to="/b2b-revenue"
                  className={navLinkClass(location.pathname.startsWith("/b2b-revenue"))}
                >
                  <BarChart3 size={15} aria-hidden="true" />
                  <span>Doanh thu B2B</span>
                </Link>
              )}
              {isSuperAdmin && (
                <Link
                  to="/disputes"
                  className={navLinkClass(location.pathname.startsWith("/disputes"))}
                >
                  <ShieldAlert size={15} aria-hidden="true" />
                  <span>Khiếu nại</span>
                </Link>
              )}
              <Link
                to="/notifications"
                className={navLinkClass(location.pathname.startsWith("/notifications"))}
              >
                <Bell size={15} aria-hidden="true" />
                <span>Thông báo</span>
              </Link>
              {isSuperAdmin && (
                <Link
                  to="/users"
                  className={navLinkClass(location.pathname.startsWith("/users"))}
                >
                  <Users size={15} aria-hidden="true" />
                  <span>Quản lý người dùng</span>
                </Link>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <BranchSwitcher />
            <NotificationBell enabled={Boolean(admin)} />
            <div className="h-5 w-px bg-slate-200 hidden sm:block" aria-hidden="true" />
            <div className="hidden md:flex items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                <ShieldCheck size={12} className="text-emerald-600" aria-hidden="true" />
                {roleLabel}
              </span>
              <span className="text-sm font-medium text-slate-800">{admin.name}</span>
            </div>
            <span className="md:hidden text-sm font-medium text-slate-800">
              {admin.name}
            </span>
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-medium text-rose-700 bg-rose-50/70 hover:bg-rose-100 border border-rose-200/70 transition-colors cursor-pointer"
            >
              <LogOut size={14} aria-hidden="true" />
              <span>Đăng xuất</span>
            </button>
          </div>
        </div>
      </header>

      <Outlet />

      {/* Floating Amazon Q style button in Admin */}
      <button
        type="button"
        onClick={openChat}
        className="fixed bottom-6 right-6 z-[9980] flex items-center justify-center w-12 h-12 rounded-2xl bg-gradient-to-tr from-purple-600 via-indigo-600 to-emerald-400 p-0.5 shadow-xl hover:scale-105 active:scale-95 transition-all cursor-pointer"
        title="Mở Trợ lý AI ĐẶT SÂN 247 (Amazon Q style)"
        aria-label="Trợ lý AI ĐẶT SÂN 247"
      >
        <div className="w-full h-full bg-slate-950 rounded-[14px] flex items-center justify-center">
          <Sparkles size={20} className="text-emerald-400" />
        </div>
      </button>
    </>
  );
}

export default function AdminLayout() {
  const { admin, loading, logout } = useContext(SessionContext) || {};
  const location = useLocation();

  if (loading) return <p role="status">Đang kiểm tra phiên đăng nhập…</p>;
  if (!admin || !isAdminRole(admin.role)) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location.pathname + location.search }}
      />
    );
  }
  if (admin.mustChangePassword) {
    return <Navigate to="/change-password" replace />;
  }

  return (
    <EnsureAdminQueryClient>
      <BranchProvider>
        <AdminLayoutShell admin={admin} logout={logout} />
      </BranchProvider>
    </EnsureAdminQueryClient>
  );
}
