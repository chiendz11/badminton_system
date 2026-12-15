import { createHash } from "node:crypto";
import { slotTime } from "./calendar";
import { earliestStartMinute, latestEndMinute } from "./pass";

export const PAYMENT_CURRENCY = "VND";
export const DEFAULT_PAYMENT_ATTEMPT_TTL_SECONDS = 900;
/** PayOS link expires 2 minutes before Reservation/Attempt expiresAt to prevent late-webhook collisions. */
export const DEFAULT_PAYOS_GRACE_BUFFER_SECONDS = 120;
/** PayOS limits `description` to 25 characters. */
export const PAYOS_DESCRIPTION_MAX = 25;

export type AttemptStatus =
  | "PENDING"
  | "WAITING_APPROVAL"
  | "SUCCEEDED"
  | "FAILED"
  | "EXPIRED"
  | "REJECTED"
  | "REQUIRES_RECONCILIATION"
  | "RECONCILED";
export type PaymentResult = "SUCCEEDED" | "FAILED";

/** Normalized provider event (contract VerifiedPaymentEvent). */
export type VerifiedPaymentEvent = {
  providerEventId: string;
  providerOrderCode: string;
  paymentAttemptId: string;
  amount: number;
  currency: string;
  result: PaymentResult;
  occurredAt: string;
};

/**
 * Advisory lock key serialising every payment change of one booking:
 * checkout, provider events, and the pass transfer that expires the seller's
 * open links.
 */
export const paymentBookingLock = (bookingId: string) =>
  `payment-booking:${bookingId}`;

export function paymentAttemptTtlSeconds(
  raw = process.env.PAYMENT_ATTEMPT_TTL_SECONDS,
) {
  const value = Number(raw || DEFAULT_PAYMENT_ATTEMPT_TTL_SECONDS);
  if (!Number.isInteger(value) || value < 60 || value > 3600)
    throw new Error("PAYMENT_ATTEMPT_TTL_SECONDS must be an integer 60–3600");
  return value;
}

/** Start of the earliest slot of a booking (Asia/Ho_Chi_Minh), or null. */
export function bookingStartsAt(
  date: string,
  selections: unknown,
): Date | null {
  const minute = earliestStartMinute(selections);
  return minute === null ? null : slotTime(date, minute);
}

/** End of the latest slot of a booking (Asia/Ho_Chi_Minh), or null. */
export function bookingEndsAt(
  date: string,
  selections: unknown,
  slotGranularity = 60,
): Date | null {
  const minute = latestEndMinute(selections, slotGranularity);
  return minute === null ? null : slotTime(date, minute);
}

/**
 * Checkout expiry: now + TTL, but never past the booking start. PayOS takes
 * `expiredAt` in whole Unix seconds, so the value is truncated to seconds.
 */
export function attemptExpiresAt(
  now: Date,
  ttlSeconds: number,
  startsAt: Date,
) {
  const ms = Math.min(now.getTime() + ttlSeconds * 1000, startsAt.getTime());
  return new Date(Math.floor(ms / 1000) * 1000);
}

/**
 * Grace Buffer for PayOS payment links: stops the PayOS QR slightly earlier than
 * the DB slot expiry so delayed webhooks still settle cleanly, while clamping to
 * at least +60s from `now` and never later than `attemptExpiresAt`.
 */
export function payosLinkExpiredAtUnix(
  attemptExpiresAt: Date,
  now: Date,
  graceBufferSeconds = DEFAULT_PAYOS_GRACE_BUFFER_SECONDS,
): number {
  const attemptSec = Math.floor(attemptExpiresAt.getTime() / 1000);
  const minSec = Math.floor(now.getTime() / 1000) + 60;
  const bufferedSec = attemptSec - Math.max(0, Math.floor(graceBufferSeconds));
  return Math.min(attemptSec, Math.max(minSec, bufferedSec));
}

/** ASCII, ≤25 characters, carries only the order code (no PII). */
export function payosDescription(orderCode: number) {
  return `DATSAN ${orderCode}`.slice(0, PAYOS_DESCRIPTION_MAX);
}

export function eventHash(event: VerifiedPaymentEvent) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        event.providerEventId,
        event.providerOrderCode,
        event.paymentAttemptId,
        event.amount,
        event.currency,
        event.result,
        event.occurredAt,
      ]),
    )
    .digest("hex");
}

export type PaymentDecision = {
  /** New attempt status, or null to keep the current one. */
  next: AttemptStatus | null;
  markBookingPaid: boolean;
  /** Set when the event needs manual reconciliation (booking untouched). */
  reconcile?: string;
  outcome: string;
};

export type DecisionInput = {
  attemptStatus: AttemptStatus;
  attemptAmount: number;
  attemptExpiresAt: Date;
  bookingStatus: string;
  bookingPaid: boolean;
  result: PaymentResult;
  amount: number;
  currency: string;
  now: Date;
};

/**
 * State machine for one verified provider event. Only a timely, exact
 * SUCCEEDED event on a PENDING attempt marks the booking paid; late, mismatched
 * or extra money goes to reconciliation and never changes the booking.
 */
export function decidePayment(input: DecisionInput): PaymentDecision {
  const expired =
    input.attemptStatus === "EXPIRED" ||
    (input.attemptStatus === "PENDING" && input.attemptExpiresAt <= input.now);
  if (input.result === "FAILED") {
    if (input.attemptStatus === "PENDING")
      return { next: "FAILED", markBookingPaid: false, outcome: "FAILED" };
    return { next: null, markBookingPaid: false, outcome: "IGNORED_FAILED" };
  }
  const keepOrReconcile = (
    reason: string,
    outcome: string,
  ): PaymentDecision => ({
    next:
      input.attemptStatus === "SUCCEEDED" ? null : "REQUIRES_RECONCILIATION",
    markBookingPaid: false,
    reconcile: reason,
    outcome,
  });
  if (
    input.amount !== input.attemptAmount ||
    input.currency !== PAYMENT_CURRENCY
  )
    return keepOrReconcile(
      `Amount mismatch: expected ${input.attemptAmount} ${PAYMENT_CURRENCY}, received ${input.amount} ${input.currency}`,
      "AMOUNT_MISMATCH",
    );
  switch (input.attemptStatus) {
    case "SUCCEEDED":
      return keepOrReconcile(
        "Additional payment for an attempt that already succeeded",
        "DUPLICATE_PAYMENT",
      );
    case "FAILED":
      return keepOrReconcile(
        "Payment received for an attempt marked FAILED",
        "PAYMENT_AFTER_FAILURE",
      );
    case "REQUIRES_RECONCILIATION":
      return keepOrReconcile(
        "Additional payment for an attempt under reconciliation",
        "ADDITIONAL_PAYMENT",
      );
    default:
      break;
  }
  if (expired)
    return keepOrReconcile(
      "Payment received after the checkout attempt expired",
      "LATE_PAYMENT",
    );
  if (input.bookingStatus !== "CONFIRMED")
    return keepOrReconcile(
      "Payment received for a booking that is no longer CONFIRMED",
      "BOOKING_NOT_CONFIRMED",
    );
  if (input.bookingPaid)
    return keepOrReconcile(
      "Payment received for a booking that is already paid",
      "BOOKING_ALREADY_PAID",
    );
  return { next: "SUCCEEDED", markBookingPaid: true, outcome: "SUCCEEDED" };
}

/** Raw PayOS webhook after signature verification by the SDK. */
export type PayosWebhookBody = {
  code?: unknown;
  desc?: unknown;
  success?: unknown;
  data?: unknown;
  signature?: unknown;
};
export type PayosWebhookData = {
  orderCode: number;
  amount: number;
  description?: string;
  reference?: string;
  transactionDateTime?: string;
  currency?: string;
  paymentLinkId?: string;
  code?: string;
  desc?: string;
};

export class InvalidProviderPayload extends Error {}

/** PayOS sends `YYYY-MM-DD HH:mm:ss` in Vietnam time. */
export function payosOccurredAt(value: unknown, fallback: Date) {
  if (typeof value === "string") {
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(value.trim());
    const parsed = m ? new Date(`${m[1]}T${m[2]}+07:00`) : new Date(value);
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  return fallback;
}

/**
 * Maps a signature-verified PayOS webhook to the normalized event. The
 * provider event id is stable across PayOS retries of the same transaction.
 * Only `data` is covered by the PayOS signature, so the result comes from the
 * signed `data.code` alone ("00" = paid); the unsigned top-level
 * `code`/`success` are ignored.
 */
export function payosToVerifiedEvent(
  data: PayosWebhookData,
  paymentAttemptId: string,
  now: Date,
): VerifiedPaymentEvent {
  if (!Number.isSafeInteger(data.orderCode) || data.orderCode <= 0)
    throw new InvalidProviderPayload("orderCode không hợp lệ");
  if (!Number.isSafeInteger(data.amount) || data.amount < 0)
    throw new InvalidProviderPayload("amount không hợp lệ");
  const success = data.code === "00";
  const transaction =
    data.reference ||
    createHash("sha256").update(JSON.stringify(data)).digest("hex");
  return {
    providerEventId: `payos:${data.orderCode}:${transaction}`,
    providerOrderCode: String(data.orderCode),
    paymentAttemptId,
    amount: data.amount,
    currency: data.currency || PAYMENT_CURRENCY,
    result: success ? "SUCCEEDED" : "FAILED",
    occurredAt: payosOccurredAt(data.transactionDateTime, now).toISOString(),
  };
}
