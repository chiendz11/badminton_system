import { useContext, useState } from "react";
import { Link, Navigate, Outlet, useLocation } from "react-router-dom";
import {
  BarChart3,
  Bell,
  Building2,
  CalendarClock,
  CalendarDays,
  CreditCard,
  FileCheck2,
  Flag,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareWarning,
  Newspaper,
  Package,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  UserCog,
  Users,
  Wallet,
  X,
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
  return `flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm transition-colors ${
    active
      ? "bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200/80 shadow-2xs"
      : "text-slate-600 font-medium hover:text-slate-900 hover:bg-slate-100/80 border border-transparent"
  }`;
}

function isRouteActive(pathname, to) {
  if (to === "/dashboard") return pathname === "/dashboard";
  return pathname === to || pathname.startsWith(`${to}/`);
}

function buildNavGroups({ isSuperAdmin, isStaff }) {
  const groups = [
    {
      id: "operations",
      title: "Tổng quan & Vận hành",
      items: [
        !isStaff && { to: "/dashboard", label: "Bảng điều khiển", icon: LayoutDashboard },
        { to: "/center-status", label: isStaff ? "Lịch sân & Quầy" : "Lịch sân", icon: CalendarDays },
        { to: "/admin-bill-list", label: "Duyệt bill VietQR", icon: FileCheck2 },
        { to: "/social-sessions", label: "Xé vé", icon: Users },
        !isStaff && { to: "/create-fixed-booking", label: "Đặt lịch cố định", icon: CalendarClock },
        !isStaff && { to: "/center-management", label: "Cấu hình sân", icon: Settings2 },
      ],
    },
    {
      id: "commerce",
      title: "Kinh doanh & Nhân sự",
      items: [
        !isSuperAdmin && { to: "/pos", label: "POS & Ca trực", icon: ShoppingCart },
        !isStaff && { to: "/inventory", label: "Kho hàng", icon: Package },
        !isStaff && { to: "/cashbook", label: "Sổ quỹ & Lãi", icon: Wallet },
        !isStaff && { to: "/staff", label: "Nhân viên", icon: UserCog },
      ],
    },
    {
      id: "content",
      title: "Nội dung & Cộng đồng",
      items: [
        !isStaff && !isSuperAdmin && { to: "/news-proposals", label: "Đề xuất tin tức", icon: Newspaper },
        !isStaff && !isSuperAdmin && { to: "/review-reports", label: "Báo cáo đánh giá", icon: Flag },
        isSuperAdmin && { to: "/news-approval", label: "Duyệt tin tức", icon: Newspaper },
        isSuperAdmin && { to: "/review-moderation", label: "Kiểm duyệt đánh giá", icon: MessageSquareWarning },
        { to: "/notifications", label: "Thông báo", icon: Bell },
      ],
    },
    {
      id: "platform",
      title: "Quản trị nền tảng",
      items: [
        !isStaff && { to: "/subscriptions", label: "Gói SaaS", icon: CreditCard },
        isSuperAdmin && { to: "/partner-applications", label: "Đối tác", icon: Building2 },
        isSuperAdmin && { to: "/b2b-revenue", label: "Doanh thu B2B", icon: BarChart3 },
        isSuperAdmin && { to: "/disputes", label: "Khiếu nại", icon: ShieldAlert },
        isSuperAdmin && { to: "/users", label: "Quản lý người dùng", icon: Users },
      ],
    },
  ];

  return groups
    .map((group) => ({ ...group, items: group.items.filter(Boolean) }))
    .filter((group) => group.items.length > 0);
}

function AdminLayoutShell({ admin, logout }) {
  const { openChat } = useChat();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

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
  const navGroups = buildNavGroups({ isSuperAdmin, isStaff });

  return (
    <div className="min-h-screen bg-slate-50 lg:flex">
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`${
          mobileOpen ? "fixed inset-y-0 left-0 z-50 flex shadow-2xl" : "hidden lg:flex"
        } lg:sticky lg:top-0 lg:h-screen w-64 shrink-0 flex-col bg-white border-r border-slate-200/90`}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-slate-100">
          <Link
            to={homePath}
            onClick={() => setMobileOpen(false)}
            className="flex items-center gap-2 text-slate-900 font-bold tracking-tight"
          >
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-emerald-600 text-white text-sm font-bold shadow-sm">
              BM
            </span>
            <span className="text-sm">Badminton Manager</span>
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200">
              Admin
            </span>
          </Link>
          {mobileOpen && (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              aria-label="Đóng menu"
            >
              <X size={18} />
            </button>
          )}
        </div>

        <nav
          aria-label="Điều hướng quản trị"
          className="flex-1 overflow-y-auto px-3 py-4 space-y-5"
        >
          {navGroups.map((group) => (
            <div key={group.id} className="space-y-1">
              <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {group.title}
              </p>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = isRouteActive(location.pathname, item.to);
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setMobileOpen(false)}
                      className={navLinkClass(active)}
                    >
                      <Icon size={16} aria-hidden="true" className={active ? "text-emerald-600" : "text-slate-400"} />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-100 p-3 text-xs text-slate-500 flex items-center justify-between">
          <span>Đặt Sân 247 SaaS</span>
          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
            <ShieldCheck size={13} aria-hidden="true" />
            {roleLabel}
          </span>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Mở menu điều hướng"
              >
                <Menu size={18} />
              </button>
              <BranchSwitcher />
            </div>

            <div className="flex items-center gap-2.5 sm:gap-3">
              <NotificationBell enabled={Boolean(admin)} />
              <div className="h-5 w-px bg-slate-200 hidden sm:block" aria-hidden="true" />
              <div className="hidden md:flex items-center gap-2">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                  <ShieldCheck size={12} className="text-emerald-600" aria-hidden="true" />
                  {roleLabel}
                </span>
                <span className="text-sm font-medium text-slate-800">{admin.name}</span>
              </div>
              <span className="md:hidden text-sm font-medium text-slate-800 truncate max-w-[110px]">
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

        <main className="flex-1">
          <Outlet />
        </main>
      </div>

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
    </div>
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
