import http from "../../../shared/api/http.js";
import { newIdempotencyKey } from "../../../shared/api/errors.js";

// Gateway paths from contracts/booking/openapi.json (x-gateway-path).
const keyStorage = (bookingId) => `payos:checkout-key:${bookingId}`;
export const PENDING_ATTEMPT_KEY = "payos:pending-attempt";

function storage() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

// One Idempotency-Key per booking for the whole browser session, so a double
// click or a retry after a timeout returns the same payment attempt.
export function checkoutKeyFor(bookingId) {
  const store = storage();
  const existing = store?.getItem(keyStorage(bookingId));
  if (existing) return existing;
  const key = newIdempotencyKey();
  store?.setItem(keyStorage(bookingId), key);
  return key;
}

export function forgetCheckoutKey(bookingId) {
  storage()?.removeItem(keyStorage(bookingId));
}

export async function createCheckout(bookingId) {
  const { data } = await http.post(
    "/api/booking/payments/checkout",
    { bookingId },
    { headers: { "Idempotency-Key": checkoutKeyFor(bookingId) } },
  );
  return data;
}

export async function getPaymentStatus(paymentAttemptId) {
  const { data } = await http.get(
    `/api/booking/payments/${encodeURIComponent(paymentAttemptId)}`,
  );
  return data;
}

export function rememberPendingAttempt(checkout) {
  storage()?.setItem(
    PENDING_ATTEMPT_KEY,
    JSON.stringify({ paymentAttemptId: checkout.paymentAttemptId, bookingId: checkout.bookingId }),
  );
}

export function readPendingAttempt() {
  try {
    const raw = storage()?.getItem(PENDING_ATTEMPT_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed?.paymentAttemptId ? parsed : null;
  } catch {
    return null;
  }
}

export function clearPendingAttempt() {
  storage()?.removeItem(PENDING_ATTEMPT_KEY);
}
