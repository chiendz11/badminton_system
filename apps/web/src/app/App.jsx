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
                <>
                  <Header />
                  <Home />
                  <Footer />
                </>
              }
            />
            <Route path="/centers" element={<Centers />} />
            <Route path="/booking" element={<Booking />} />
            <Route path="/my-bookings" element={<MyBookings />} />
            <Route
              path="/profile"
              element={<Profile />}
            />
            <Route path="/pass-market" element={<PassMarket />} />
            <Route
              path="/social-sessions"
              element={
                <>
                  <Header />
                  <SocialSessions />
                  <Footer />
                </>
              }
            />
            <Route path="/messages" element={<Messages />} />
            <Route path="/messages/:conversationId" element={<Messages />} />
            <Route path="/notifications" element={<Notifications />} />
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
                <>
                  <Header />
                  <PartnerRegister />
                  <Footer />
                </>
              }
            />
            <Route path="/register" element={<Register />} />
            <Route path="/verify-email" element={<VerifyEmail />} />
            <Route path="/auth/callback" element={<OidcCallback />} />
            <Route
              path="/forgot-password"
              element={
                <>
                  <Header />
                  <ForgotPassword />
                  <Footer />
                </>
              }
            />
            <Route
              path="/reset-password"
              element={
                <>
                  <Header />
                  <ResetPassword />
                  <Footer />
                </>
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
