import React, { lazy, Suspense } from "react";
import "../shared/styles/App.css";
import "../shared/styles/global.css";
import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
} from "react-router-dom";
import Header from "../shared/ui/Header.jsx";
import Footer from "../shared/ui/Footer.jsx";
import Scroll from "../shared/ui/Scroll.jsx";
import { ChatProvider } from "../shared/chat/ChatContext.jsx";
import { EnsureWebQueryClient } from "../shared/query/queryClient";
import AssistantDrawer from "../features/assistant/components/AssistantDrawer.tsx";
import LoginPromptModal from "../features/assistant/components/LoginPromptModal.jsx";
import LoginModal from "../features/assistant/components/LoginModal.jsx";
import DirectorySync from "../features/social/ui/DirectorySync.jsx";

const Home = lazy(() => import("../features/home/pages/Home.jsx"));
const Profile = lazy(() => import("../features/identity/pages/ProfilePage.jsx"));
const Register = lazy(
  () => import("../features/identity/pages/RegisterPage.jsx"),
);
const VerifyEmail = lazy(
  () => import("../features/identity/pages/VerifyEmailPage.jsx"),
);
const OidcCallback = lazy(
  () => import("../features/identity/pages/OidcCallbackPage.jsx"),
);
const Centers = lazy(() => import("../features/centers/pages/Centers.jsx"));
const Booking = lazy(() => import("../features/booking/pages/Booking.jsx"));
const MyBookings = lazy(
  () => import("../features/booking/pages/MyBookings.jsx"),
);
const PassMarket = lazy(() => import("../features/pass/pages/PassMarket.jsx"));
const Messages = lazy(() => import("../features/social/pages/Messages.jsx"));
const Notifications = lazy(
  () => import("../features/notifications/pages/Notifications.jsx"),
);
const PaymentResult = lazy(
  () => import("../features/payments/pages/PaymentResult.jsx"),
);
const BookingPayment = lazy(
  () => import("../features/payments/pages/BookingPayment.tsx"),
);
const BookingAssistant = lazy(
  () => import("../features/assistant/pages/BookingAssistant.tsx"),
);
const PartnerRegister = lazy(
  () => import("../features/partner/pages/PartnerRegisterPage"),
);
const ForgotPassword = lazy(
  () => import("../features/identity/pages/ForgotPasswordPage"),
);
const ResetPassword = lazy(
  () => import("../features/identity/pages/ResetPasswordPage"),
);
const SocialSessions = lazy(
  () => import("../features/social-sessions/pages/SocialSessionsPage"),
);

function PageShell({ children }) {
  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <div className="flex-1">{children}</div>
      <Footer />
    </div>
  );
}

export default function App() {
  return (
    <EnsureWebQueryClient>
      <ChatProvider>
      <Router>
        <Scroll />
        <DirectorySync />
        <AssistantDrawer />
        <LoginPromptModal />
        <LoginModal />
        <Suspense fallback={null}>
          <Routes>
            <Route
              path="/"
              element={
                <PageShell>
                  <Home />
                </PageShell>
              }
            />
            <Route path="/centers" element={<Centers />} />
            <Route path="/booking" element={<Booking />} />
            <Route path="/my-bookings" element={<MyBookings />} />
            <Route
              path="/profile"
              element={
                <PageShell>
                  <Profile />
                </PageShell>
              }
            />
            <Route path="/pass-market" element={<PassMarket />} />
            <Route
              path="/social-sessions"
              element={
                <PageShell>
                  <SocialSessions />
                </PageShell>
              }
            />
            <Route path="/messages" element={<Messages />} />
            <Route path="/messages/:conversationId" element={<Messages />} />
            <Route path="/notifications" element={<Notifications />} />
            <Route
              path="/payments/checkout/:bookingId"
              element={<BookingPayment />}
            />
            <Route
              path="/payments/return"
              element={<PaymentResult variant="return" />}
            />
            <Route
              path="/payments/cancel"
              element={<PaymentResult variant="cancel" />}
            />
            <Route path="/booking-assistant" element={<BookingAssistant />} />
            <Route
              path="/partner"
              element={
                <PageShell>
                  <PartnerRegister />
                </PageShell>
              }
            />
            <Route path="/register" element={<Register />} />
            <Route path="/verify-email" element={<VerifyEmail />} />
            <Route path="/auth/callback" element={<OidcCallback />} />
            <Route
              path="/forgot-password"
              element={
                <PageShell>
                  <ForgotPassword />
                </PageShell>
              }
            />
            <Route
              path="/reset-password"
              element={
                <PageShell>
                  <ResetPassword />
                </PageShell>
              }
            />
            <Route path="*" element={<Navigate to="/centers" replace />} />
          </Routes>
        </Suspense>
      </Router>
    </ChatProvider>
    </EnsureWebQueryClient>
  );
}
