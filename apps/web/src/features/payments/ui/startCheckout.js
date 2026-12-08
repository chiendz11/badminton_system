import { apiErrorMessage, apiErrorStatus } from "../../../shared/api/errors.js";
import { createCheckout, forgetCheckoutKey, rememberPendingAttempt } from "../api/payments.js";

const FINISHED_SESSION = "Phiên thanh toán này đã kết thúc";

/**
 * Creates (or replays) a PayOS checkout for one booking and leaves the page for
 * PayOS. Returns an error message string on failure; never returns on success.
 * The amount is always computed by the server; the client never builds a QR.
 */
export async function startCheckout(bookingId, { redirect = (url) => window.location.assign(url) } = {}) {
  let checkout;
  try {
    checkout = await createCheckout(bookingId);
  } catch (error) {
    const message = error?.response?.data?.message;
    // The stored key points at a finished attempt: start a new session once.
    if (apiErrorStatus(error) === 409 && typeof message === "string" && message.startsWith(FINISHED_SESSION)) {
      forgetCheckoutKey(bookingId);
      try {
        checkout = await createCheckout(bookingId);
      } catch (retryError) {
        return checkoutErrorMessage(retryError);
      }
    } else {
      return checkoutErrorMessage(error);
    }
  }
  rememberPendingAttempt(checkout);
  redirect(checkout.checkoutUrl);
  return null;
}

/**
 * Re-opens the PayOS link of a still-PENDING attempt (booking view
 * `pendingPayment`) without creating a new one. Returns false when the link
 * already expired so the caller can offer a fresh checkout instead.
 */
export function resumeCheckout(bookingId, pendingPayment, { redirect = (url) => window.location.assign(url), now = Date.now() } = {}) {
  if (!pendingPayment?.checkoutUrl || !(Date.parse(pendingPayment.expiresAt) > now)) return false;
  rememberPendingAttempt({ paymentAttemptId: pendingPayment.paymentAttemptId, bookingId });
  redirect(pendingPayment.checkoutUrl);
  return true;
}

export function checkoutErrorMessage(error) {
  // 503: Core says "Cổng thanh toán chưa được cấu hình" (or the provider is down);
  // keep its wording, fall back to ours when a proxy swallowed the body.
  if (apiErrorStatus(error) === 503) {
    const message = error?.response?.data?.message;
    return typeof message === "string" && message.trim()
      ? message
      : "Cổng thanh toán chưa được cấu hình. Vui lòng thử lại sau.";
  }
  return apiErrorMessage(error, "Không tạo được phiên thanh toán.");
}
