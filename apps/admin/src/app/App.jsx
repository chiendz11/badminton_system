import React, { lazy, Suspense } from "react";
import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
} from "react-router-dom";
import Login from "../features/identity/pages/Login.jsx";
import AdminLayout from "../shared/ui/AdminLayout.jsx";
import { ChatProvider } from "../shared/chat/ChatContext.jsx";
import AssistantDrawer from "../features/assistant/components/AssistantDrawer.tsx";
import LoginPromptModal from "../features/assistant/components/LoginPromptModal.jsx";
import LoginModal from "../features/assistant/components/LoginModal.jsx";

const UserManagement = lazy(() => import("../features/identity/pages/UserManagement.jsx"));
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
const NewsProposals = lazy(() => import("../features/content/pages/NewsProposals.jsx"));
const ReviewReports = lazy(() => import("../features/content/pages/ReviewReports.jsx"));
const NewsApprovalQueue = lazy(() => import("../features/content/pages/NewsApprovalQueue.jsx"));
const ReviewModeration = lazy(() => import("../features/content/pages/ReviewModeration.jsx"));

export default function App() {
  return (
    <ChatProvider>
      <Router>
        <AssistantDrawer />
        <LoginPromptModal />
        <LoginModal />
        <Suspense fallback={null}>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route element={<AdminLayout />}>
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/notifications" element={<NotificationsCenter />} />
              <Route path="/users" element={<UserManagement />} />
              <Route path="/admin-bill-list" element={<BillManage />} />
              <Route path="/center-status" element={<CenterStatus />} />
              <Route path="/center-management" element={<CenterManagement />} />
              <Route path="/news-proposals" element={<NewsProposals />} />
              <Route path="/review-reports" element={<ReviewReports />} />
              <Route path="/news-approval" element={<NewsApprovalQueue />} />
              <Route path="/review-moderation" element={<ReviewModeration />} />
              <Route
                path="/create-fixed-booking"
                element={<CreateFixedBooking />}
              />
            </Route>
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </Suspense>
      </Router>
    </ChatProvider>
  );
}
