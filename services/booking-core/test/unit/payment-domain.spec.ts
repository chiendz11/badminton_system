import {
  attemptExpiresAt,
  bookingStartsAt,
  decidePayment,
  type DecisionInput,
  eventHash,
  paymentAttemptTtlSeconds,
  payosDescription,
  payosOccurredAt,
  payosToVerifiedEvent,
} from "../../src/common/domain/payment";
import {
  InvalidWebhookSignature,
  PaymentProviderUnavailable,
  payosConfigFromEnv,
} from "../../src/modules/payments/payment-provider";
import { FakePaymentProvider } from "../support/fake-payment-provider";

const now = new Date("2030-01-07T10:00:00Z");
const base: DecisionInput = {
  attemptStatus: "PENDING",
  attemptAmount: 80000,
  attemptExpiresAt: new Date("2030-01-07T10:15:00Z"),
  bookingStatus: "CONFIRMED",
  bookingPaid: false,
  result: "SUCCEEDED",
  amount: 80000,
  currency: "VND",
  now,
};

describe("amount and expiry are computed by the server", () => {
  test("booking start uses the earliest slot in Vietnam time", () => {
    expect(
      bookingStartsAt("2030-01-08", [{ slots: [1080] }, { slots: [600, 660] }]),
    ).toEqual(new Date("2030-01-08T03:00:00Z"));
    expect(bookingStartsAt("2030-01-08", [])).toBeNull();
  });

  test("attempt expiry is now+TTL capped at the booking start, whole seconds", () => {
    const start = new Date("2030-01-07T10:05:00Z");
    expect(attemptExpiresAt(now, 900, start)).toEqual(start);
    expect(
      attemptExpiresAt(
        new Date("2030-01-07T10:00:00.789Z"),
        900,
        new Date("2030-02-01"),
      ),
    ).toEqual(new Date("2030-01-07T10:15:00Z"));
  });

  test("TTL env is bounded", () => {
    expect(paymentAttemptTtlSeconds(undefined)).toBe(900);
    expect(paymentAttemptTtlSeconds("120")).toBe(120);
    expect(() => paymentAttemptTtlSeconds("10")).toThrow();
    expect(() => paymentAttemptTtlSeconds("abc")).toThrow();
  });

  test("PayOS description is ASCII and at most 25 characters", () => {
    expect(payosDescription(100001)).toBe("DATSAN 100001");
    expect(payosDescription(9007199254740991).length).toBeLessThanOrEqual(25);
  });
});

describe("payment state machine", () => {
  test("timely exact payment succeeds and marks the booking paid", () => {
    expect(decidePayment(base)).toEqual({
      next: "SUCCEEDED",
      markBookingPaid: true,
      outcome: "SUCCEEDED",
    });
  });

  test("amount or currency mismatch requires reconciliation", () => {
    const d = decidePayment({ ...base, amount: 1000 });
    expect(d).toMatchObject({
      next: "REQUIRES_RECONCILIATION",
      markBookingPaid: false,
      outcome: "AMOUNT_MISMATCH",
    });
    expect(d.reconcile).toContain("expected 80000 VND, received 1000 VND");
    expect(decidePayment({ ...base, currency: "USD" }).outcome).toBe(
      "AMOUNT_MISMATCH",
    );
  });

  test("late payment after expiry requires reconciliation", () => {
    expect(decidePayment({ ...base, attemptStatus: "EXPIRED" })).toMatchObject({
      next: "REQUIRES_RECONCILIATION",
      markBookingPaid: false,
      outcome: "LATE_PAYMENT",
    });
    expect(decidePayment({ ...base, attemptExpiresAt: now }).outcome).toBe(
      "LATE_PAYMENT",
    );
  });

  test("already settled attempts never change the booking again", () => {
    expect(
      decidePayment({ ...base, attemptStatus: "SUCCEEDED" }),
    ).toMatchObject({
      next: null,
      markBookingPaid: false,
      outcome: "DUPLICATE_PAYMENT",
    });
    expect(decidePayment({ ...base, attemptStatus: "FAILED" }).next).toBe(
      "REQUIRES_RECONCILIATION",
    );
    expect(decidePayment({ ...base, bookingPaid: true }).outcome).toBe(
      "BOOKING_ALREADY_PAID",
    );
    expect(decidePayment({ ...base, bookingStatus: "CANCELLED" }).outcome).toBe(
      "BOOKING_NOT_CONFIRMED",
    );
  });

  test("FAILED events only move PENDING attempts", () => {
    expect(decidePayment({ ...base, result: "FAILED" }).next).toBe("FAILED");
    expect(
      decidePayment({ ...base, result: "FAILED", attemptStatus: "SUCCEEDED" }),
    ).toMatchObject({ next: null, outcome: "IGNORED_FAILED" });
  });
});

describe("PayOS webhook mapping", () => {
  const attemptId = "33333333-3333-4333-8333-333333333333";
  test("maps a successful webhook with a retry-stable event id", () => {
    const data = {
      orderCode: 100001,
      amount: 80000,
      reference: "FT123",
      transactionDateTime: "2030-01-07 17:01:00",
      currency: "VND",
      code: "00",
    };
    const event = payosToVerifiedEvent(data, attemptId, now);
    expect(event).toEqual({
      providerEventId: "payos:100001:FT123",
      providerOrderCode: "100001",
      paymentAttemptId: attemptId,
      amount: 80000,
      currency: "VND",
      result: "SUCCEEDED",
      occurredAt: "2030-01-07T10:01:00.000Z",
    });
    expect(eventHash(event)).toBe(
      eventHash(payosToVerifiedEvent(data, attemptId, now)),
    );
  });

  test("the result comes only from the signed data.code", () => {
    const data = { orderCode: 1, amount: 1, reference: "x" };
    expect(
      payosToVerifiedEvent({ ...data, code: "00" }, attemptId, now).result,
    ).toBe("SUCCEEDED");
    expect(
      payosToVerifiedEvent({ ...data, code: "07" }, attemptId, now).result,
    ).toBe("FAILED");
    // No signed transaction code: never treated as paid.
    expect(payosToVerifiedEvent(data, attemptId, now).result).toBe("FAILED");
  });

  test("rejects malformed order codes and amounts", () => {
    expect(() =>
      payosToVerifiedEvent({ orderCode: 0, amount: 1 }, attemptId, now),
    ).toThrow();
    expect(() =>
      payosToVerifiedEvent({ orderCode: 1, amount: 1.5 }, attemptId, now),
    ).toThrow();
  });

  test("occurredAt falls back to receipt time when unparseable", () => {
    expect(payosOccurredAt("garbage", now)).toBe(now);
    expect(payosOccurredAt(undefined, now)).toBe(now);
  });
});

describe("PayOS adapter", () => {
  test("is unconfigured unless every PAYOS_* variable is set", () => {
    expect(payosConfigFromEnv({})).toBeNull();
    expect(
      payosConfigFromEnv({
        PAYOS_CLIENT_ID: "a",
        PAYOS_API_KEY: "b",
        PAYOS_CHECKSUM_KEY: "c",
        PAYOS_RETURN_URL: "http://r",
        PAYOS_CANCEL_URL: "",
      }),
    ).toBeNull();
  });

  test("unconfigured adapter fails closed", async () => {
    const provider = new FakePaymentProvider(false);
    expect(provider.isConfigured()).toBe(false);
    await expect(provider.verifyWebhook({})).rejects.toBeInstanceOf(
      PaymentProviderUnavailable,
    );
  });

  test("SDK verifies a correctly signed webhook and rejects tampering", async () => {
    const provider = new FakePaymentProvider();
    const body = await provider.signedWebhook({
      orderCode: 100001,
      amount: 80000,
    });
    await expect(provider.verifyWebhook(body)).resolves.toMatchObject({
      orderCode: 100001,
      amount: 80000,
    });
    await expect(
      provider.verifyWebhook({ ...body, data: { ...body.data, amount: 1 } }),
    ).rejects.toBeInstanceOf(InvalidWebhookSignature);
    await expect(
      provider.verifyWebhook({ ...body, signature: "0".repeat(64) }),
    ).rejects.toBeInstanceOf(InvalidWebhookSignature);
    await expect(
      provider.verifyWebhook({ data: body.data }),
    ).rejects.toBeInstanceOf(InvalidWebhookSignature);
  });
});
