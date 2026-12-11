import React, { useContext, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Header from "../../../shared/ui/Header.jsx";
import LoginRequired from "../../../shared/ui/LoginRequired.jsx";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { apiErrorMessage, apiErrorStatus } from "../../../shared/api/errors.js";
import {
  clearPendingAttempt,
  forgetCheckoutKey,
  getPaymentStatus,
  readPendingAttempt,
} from "../api/payments.js";
import { formatDate, slotRanges } from "../../pass/ui/passFormat.js";
import {
  URGENT_MS,
  formatRemaining,
  remainingMs,
  shortOrderCode,
  useNow,
} from "../ui/countdown.js";
import { startCheckout } from "../ui/startCheckout.js";
import AppIcon from "../../../shared/ui/AppIcon.tsx";

export const POLL_INTERVAL_MS = 3_000;
export const MAX_POLLS = 40; // ~2 minutes
const TERMINAL = new Set(["SUCCEEDED", "FAILED", "EXPIRED", "REQUIRES_RECONCILIATION"]);
const NOT_FOUND = "Không tìm thấy phiên thanh toán.";

const RESULT_TEXT = {
  SUCCEEDED: {
    icon: "check-circle text-green-600",
    title: "Thanh toán thành công",
    body: "Booking của bạn đã được ghi nhận là đã thanh toán.",
  },
  FAILED: {
    icon: "times-circle text-red-600",
    title: "Thanh toán không thành công",
    body: "Giao dịch bị từ chối hoặc đã bị hủy. Booking vẫn ở trạng thái chưa thanh toán, bạn có thể thanh toán lại.",
  },
  EXPIRED: {
    icon: "hourglass-end text-gray-500",
    title: "Phiên thanh toán đã hết hạn",
    body: "Booking vẫn ở trạng thái chưa thanh toán. Bạn có thể tạo phiên thanh toán mới từ Lịch đặt sân.",
  },
  REQUIRES_RECONCILIATION: {
    icon: "exclamation-triangle text-yellow-500",
    title: "Giao dịch cần đối soát",
    body: "Hệ thống nhận được thanh toán nhưng cần kiểm tra thêm (ví dụ trễ hạn hoặc lệch số tiền). Bộ phận hỗ trợ sẽ xử lý; vui lòng không thanh toán lại.",
  },
};

const formatVnd = (amount) =>
  new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(Number(amount) || 0);

/** Order summary from GET /payments/{id} `booking` (payer/owner only). */
function OrderSummary({ booking }) {
  return (
    <dl className="text-left text-sm bg-gray-50 border border-gray-200 rounded-lg p-4 my-4 grid grid-cols-[auto,1fr] gap-x-4 gap-y-1" aria-label="Chi tiết đơn">
      <dt className="text-gray-500">Mã đơn</dt>
      <dd className="font-mono font-semibold text-gray-800">{shortOrderCode(booking.id)}</dd>
      <dt className="text-gray-500">Trung tâm</dt>
      <dd className="text-gray-800">{booking.centerName}</dd>
      <dt className="text-gray-500">Ngày</dt>
      <dd className="text-gray-800">{formatDate(booking.date)}</dd>
      <dt className="text-gray-500">Sân - giờ</dt>
      <dd className="text-gray-800">
        {booking.courts.map((court) => (
          <div key={court.name}>
            {court.name}: {slotRanges(court.slots)}
          </div>
        ))}
      </dd>
      <dt className="text-gray-500">Tổng tiền</dt>
      <dd className="font-bold text-red-600">{formatVnd(booking.amount)}</dd>
    </dl>
  );
}

/**
 * Landing page for PayOS returnUrl (/payments/return) and cancelUrl
 * (/payments/cancel). The return page polls until the webhook settles the
 * attempt; the cancel page reads the attempt once and offers to pay again
 * while its link is still valid. `redirect` is only overridden in tests.
 */
export default function PaymentResult({ variant = "return", redirect }) {
  const cancelPage = variant === "cancel";
  const [searchParams] = useSearchParams();
  const { user, loading: sessionLoading } = useContext(SessionContext) || {};
  const userId = user?.userId;

  const [attemptId] = useState(
    () => searchParams.get("paymentAttemptId") || readPendingAttempt()?.paymentAttemptId || null,
  );
  const [payment, setPayment] = useState(null);
  const [phase, setPhase] = useState(attemptId ? "polling" : "missing");
  const [error, setError] = useState("");
  const [paying, setPaying] = useState(false);

  const providerStatus = searchParams.get("status");
  const orderCode = searchParams.get("orderCode");

  useEffect(() => {
    if (!attemptId || sessionLoading || !userId) return undefined;
    let cancelled = false;
    let timer;
    let polls = 0;

    const poll = async () => {
      polls += 1;
      try {
        const status = await getPaymentStatus(attemptId);
        if (cancelled) return;
        setPayment(status);
        setError("");
        if (TERMINAL.has(status.status)) {
          setPhase("done");
          clearPendingAttempt();
          if (status.status !== "REQUIRES_RECONCILIATION") forgetCheckoutKey(status.bookingId);
          return;
        }
        // The payer left PayOS with "Hủy": one read is enough, no waiting.
        if (cancelPage) {
          setPhase("cancelled");
          return;
        }
      } catch (err) {
        if (cancelled) return;
        const code = apiErrorStatus(err);
        // 400 = malformed id (validator text is English), 403/404 = not
        // visible: none of them will change by asking again.
        if (code === 400 || code === 404 || code === 403) {
          setError(NOT_FOUND);
          setPhase("error");
          return;
        }
        setError(apiErrorMessage(err, "Chưa kiểm tra được trạng thái, đang thử lại..."));
      }
      if (polls >= MAX_POLLS) {
        setPhase("timeout");
        return;
      }
      timer = setTimeout(poll, POLL_INTERVAL_MS);
    };

    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [attemptId, sessionLoading, userId, cancelPage]);

  const result = payment && RESULT_TEXT[payment.status];
  const pending = payment?.status === "PENDING" && Boolean(payment.expiresAt);
  // The cancel page shows no countdown; it only re-checks now and then
  // whether "Thanh toán lại" is still possible.
  const now = useNow(pending, cancelPage ? 15_000 : 1_000);
  const left = pending ? remainingMs(payment.expiresAt, now) : 0;
  const title = !cancelPage
    ? "Kết quả thanh toán"
    : phase === "done" && payment?.status === "SUCCEEDED"
      ? "Kết quả thanh toán"
      : "Bạn đã hủy thanh toán";

  const payAgain = async () => {
    setPaying(true);
    const message = await startCheckout(payment.bookingId, redirect ? { redirect } : undefined);
    if (message) {
      setError(message);
      setPaying(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <Header />
      <main className="container mx-auto px-4 pt-28 pb-12 max-w-xl">
        {!sessionLoading && !userId ? (
          <LoginRequired message="Đăng nhập để xem kết quả thanh toán." />
        ) : (
          <div className="bg-white rounded-2xl shadow-lg p-6 md:p-8 text-center">
            <h1 className="text-2xl font-bold text-gray-800 mb-2">{title}</h1>
            {(orderCode || providerStatus) && (
              <p className="text-xs text-gray-400 mb-4">
                PayOS{orderCode ? ` · mã đơn ${orderCode}` : ""}
                {providerStatus ? ` · trạng thái báo về: ${providerStatus}` : ""}
              </p>
            )}

            {phase === "missing" && (
              <p className="text-gray-600">
                Không tìm thấy phiên thanh toán trong trình duyệt này. Trạng thái thanh toán của
                booking được cập nhật ở Lịch đặt sân.
              </p>
            )}

            {payment?.booking && <OrderSummary booking={payment.booking} />}

            {!cancelPage && pending && phase !== "done" && (
              <p
                role="timer"
                className={`text-sm font-medium mb-2 ${left < URGENT_MS ? "text-red-600" : "text-gray-700"}`}
              >
                {left > 0
                  ? `Link thanh toán hết hạn sau ${formatRemaining(left)}`
                  : phase === "polling"
                    ? "Link thanh toán đã hết hạn, đang cập nhật trạng thái..."
                    : "Link thanh toán đã hết hạn. Bạn có thể tạo phiên mới từ Lịch đặt sân."}
              </p>
            )}

            {phase === "polling" && !cancelPage && (
              <div role="status" className="py-4">
                <div className="w-10 h-10 border-4 border-green-600 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
                <p className="text-gray-700 font-medium">Đang chờ hệ thống xác nhận thanh toán...</p>
                {error && <p className="text-sm text-yellow-700 mt-2">{error}</p>}
              </div>
            )}

            {phase === "done" && result && (
              <div role="status" className="py-2">
                <AppIcon className={`${result.icon} text-5xl mb-3`} aria-hidden="true" />
                <h2 className="text-xl font-bold text-gray-800 mb-2">{result.title}</h2>
                <p className="text-gray-600">{result.body}</p>
                <p className="text-sm text-gray-500 mt-3">Số tiền: {formatVnd(payment.amount)}</p>
              </div>
            )}

            {phase === "polling" && cancelPage && error && (
              <p className="text-sm text-yellow-700">{error}</p>
            )}

            {phase === "cancelled" && (
              <div role="status" className="py-2">
                <AppIcon className="ban text-gray-400 text-5xl mb-3" aria-hidden="true" />
                <p className="text-gray-700">
                  Booking vẫn chưa được thanh toán.
                  {left > 0
                    ? " Bạn có thể thanh toán lại khi link còn hạn, hoặc quay lại lịch sử đặt sân."
                    : " Link thanh toán đã hết hạn, bạn có thể tạo phiên mới từ lịch sử đặt sân."}
                </p>
                {error && (
                  <p role="alert" className="text-sm text-red-600 mt-2">
                    {error}
                  </p>
                )}
              </div>
            )}

            {phase === "timeout" && (
              <p role="status" className="text-gray-700">
                {variant === "cancel"
                  ? "Bạn đã hủy hoặc rời trang thanh toán. Booking vẫn chưa được thanh toán."
                  : "Chưa nhận được xác nhận từ cổng thanh toán. Nếu bạn đã trả tiền, trạng thái sẽ được cập nhật ở Lịch đặt sân trong ít phút."}
              </p>
            )}

            {phase === "error" && (
              <p role="alert" className="text-red-600">
                {error}
              </p>
            )}

            <p className="text-xs text-gray-500 mt-6 bg-gray-50 rounded-lg p-3">
              Việc được chuyển về trang này không phải bằng chứng thanh toán. Hệ thống chỉ ghi nhận
              thanh toán khi nhận được xác nhận có chữ ký từ PayOS.
            </p>

            <div className="mt-6 flex flex-wrap justify-center gap-3">
              {phase === "cancelled" && left > 0 && (
                <button
                  type="button"
                  onClick={payAgain}
                  disabled={paying}
                  className="bg-green-600 hover:bg-green-700 disabled:opacity-60 text-white font-bold px-6 py-2.5 rounded-lg"
                >
                  {paying ? "Đang mở PayOS..." : "Thanh toán lại"}
                </button>
              )}
              <Link
                to="/my-bookings?tab=history"
                className={
                  phase === "cancelled" && left > 0
                    ? "inline-block border border-green-600 text-green-700 hover:bg-green-50 font-bold px-6 py-2.5 rounded-lg"
                    : "inline-block bg-green-600 hover:bg-green-700 text-white font-bold px-6 py-2.5 rounded-lg"
                }
              >
                Về lịch sử đặt sân
              </Link>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
