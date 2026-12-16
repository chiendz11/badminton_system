import React, { lazy, Suspense, useContext } from "react";
import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
} from "react-router-dom";
import Login from "../features/identity/pages/Login.jsx";
import OidcCallbackPage from "../features/identity/pages/OidcCallbackPage.jsx";
import AdminLayout from "../shared/ui/AdminLayout.jsx";
import { ChatProvider } from "../shared/chat/ChatContext.jsx";
import { EnsureAdminQueryClient } from "../shared/query/queryClient";
import { isAdminRole, SessionContext } from "../shared/session/SessionContext.jsx";
import { ROLES } from "../shared/constants/roles.js";
import AssistantDrawer from "../features/assistant/components/AssistantDrawer.tsx";
import LoginPromptModal from "../features/assistant/components/LoginPromptModal.jsx";
import LoginModal from "../features/assistant/components/LoginModal.jsx";

const UserManagement = lazy(() => import("../features/identity/pages/UserManagement.jsx"));
const StaffManagementPage = lazy(
  () => import("../features/identity/pages/StaffManagementPage"),
);
const ForceChangePasswordPage = lazy(
  () => import("../features/identity/pages/ForceChangePasswordPage"),
);
const NotificationsCenter = lazy(
  () => import("../features/notifications/pages/NotificationsCenter.jsx"),
);
const Dashboard = lazy(
  () => import("../features/dashboard/pages/Dashboard.jsx"),
);
const BillManage = lazy(
  () => import("../features/booking/pages/BillManage.jsx"),
);
const CreateFixedBooking = lazy(
  () => import("../features/booking/pages/CreateFixedBooking.jsx"),
);
const CenterStatus = lazy(
  () => import("../features/booking/pages/CenterStatus.jsx"),
);
const CenterManagement = lazy(
  () => import("../features/centers/pages/CenterManagement.jsx"),
);
const NewsProposals = lazy(
  () => import("../features/content/pages/NewsProposals.jsx"),
);
const ReviewReports = lazy(
  () => import("../features/content/pages/ReviewReports.jsx"),
);
const NewsApprovalQueue = lazy(
  () => import("../features/content/pages/NewsApprovalQueue.jsx"),
);
const ReviewModeration = lazy(
  () => import("../features/content/pages/ReviewModeration.jsx"),
);
const PartnerApplicationsPage = lazy(
  () => import("../features/partner/pages/PartnerApplicationsPage"),
);
const SubscriptionManagementPage = lazy(
  () => import("../features/partner/pages/SubscriptionManagementPage"),
);
const B2bRevenueAndAdsPage = lazy(
  () => import("../features/partner/pages/B2bRevenueAndAdsPage"),
);
const DisputesPage = lazy(
  () => import("../features/partner/pages/DisputesPage"),
);
const SocialSessionsAdminPage = lazy(
  () => import("../features/social-sessions/pages/SocialSessionsAdminPage"),
);
const ForgotPasswordPage = lazy(
  () => import("../features/identity/pages/ForgotPasswordPage"),
);
const ResetPasswordPage = lazy(
  () => import("../features/identity/pages/ResetPasswordPage"),
);
const PosAndShiftPage = lazy(
  () => import("../features/commerce/pages/PosAndShiftPage"),
);
const InventoryAndCatalogPage = lazy(
  () => import("../features/commerce/pages/InventoryAndCatalogPage"),
);
const CashbookAndProfitPage = lazy(
  () => import("../features/commerce/pages/CashbookAndProfitPage"),
);

function ForceChangePasswordRoute() {
  const { admin, loading } = useContext(SessionContext) || {};
  if (loading) return <p role="status">Đang kiểm tra phiên đăng nhập…</p>;
  if (!admin || !isAdminRole(admin.role)) {
    return <Navigate to="/login" replace />;
  }
  if (!admin.mustChangePassword) {
    return (
      <Navigate
        to={admin.role === ROLES.STAFF ? "/center-status" : "/dashboard"}
        replace
      />
    );
  }
  return <ForceChangePasswordPage />;
}

export default function App() {
  return (
    <EnsureAdminQueryClient>
      <ChatProvider>
        <Router>
          <AssistantDrawer />
          <LoginPromptModal />
          <LoginModal />
          <Suspense fallback={null}>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/auth/callback" element={<OidcCallbackPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route
                path="/change-password"
                element={<ForceChangePasswordRoute />}
              />
              <Route path="/" element={<Navigate to="/dashboard" replace />} />
              <Route element={<AdminLayout />}>
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/notifications" element={<NotificationsCenter />} />
                <Route path="/users" element={<UserManagement />} />
                <Route path="/staff" element={<StaffManagementPage />} />
                <Route path="/admin-bill-list" element={<BillManage />} />
                <Route path="/center-status" element={<CenterStatus />} />
                <Route path="/center-management" element={<CenterManagement />} />
                <Route
                  path="/partner-applications"
                  element={<PartnerApplicationsPage />}
                />
                <Route
                  path="/subscriptions"
                  element={<SubscriptionManagementPage />}
                />
                <Route
                  path="/b2b-revenue"
                  element={<B2bRevenueAndAdsPage />}
                />
                <Route path="/disputes" element={<DisputesPage />} />
                <Route path="/news-proposals" element={<NewsProposals />} />
                <Route path="/review-reports" element={<ReviewReports />} />
                <Route path="/news-approval" element={<NewsApprovalQueue />} />
                <Route path="/review-moderation" element={<ReviewModeration />} />
                <Route
                  path="/social-sessions"
                  element={<SocialSessionsAdminPage />}
                />
                <Route
                  path="/create-fixed-booking"
                  element={<CreateFixedBooking />}
                />
                <Route path="/pos" element={<PosAndShiftPage />} />
                <Route path="/inventory" element={<InventoryAndCatalogPage />} />
                <Route path="/cashbook" element={<CashbookAndProfitPage />} />
              </Route>
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </Suspense>
        </Router>
      </ChatProvider>
    </EnsureAdminQueryClient>
  );
}
