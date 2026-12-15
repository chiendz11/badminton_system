export const DEFAULT_GRACE_PERIOD_DAYS = 3;
export const SUBSCRIPTION_INVOICE_TTL_SECONDS = 900;

const DAY_MS = 86_400_000;

export function computeSubscriptionWindow(
  now: Date,
  durationDays: number,
  graceDays = DEFAULT_GRACE_PERIOD_DAYS,
): { startsAt: Date; endsAt: Date; graceEndsAt: Date } {
  const safeDuration = Math.max(1, Math.trunc(durationDays));
  const safeGrace = Math.max(0, Math.trunc(graceDays));
  const startsAt = new Date(now.getTime());
  const endsAt = new Date(startsAt.getTime() + safeDuration * DAY_MS);
  const graceEndsAt = new Date(endsAt.getTime() + safeGrace * DAY_MS);
  return { startsAt, endsAt, graceEndsAt };
}

export function computeRenewalWindow(
  current: { endsAt: Date } | null,
  now: Date,
  durationDays: number,
  graceDays = DEFAULT_GRACE_PERIOD_DAYS,
): { startsAt: Date; endsAt: Date; graceEndsAt: Date } {
  const anchor =
    current && current.endsAt.getTime() > now.getTime() ? current.endsAt : now;
  const safeDuration = Math.max(1, Math.trunc(durationDays));
  const safeGrace = Math.max(0, Math.trunc(graceDays));
  const startsAt = new Date(now.getTime());
  const endsAt = new Date(anchor.getTime() + safeDuration * DAY_MS);
  const graceEndsAt = new Date(endsAt.getTime() + safeGrace * DAY_MS);
  return { startsAt, endsAt, graceEndsAt };
}

export function dueSubscriptionReminderDays(
  endsAt: Date,
  now: Date,
): 7 | 3 | 1 | null {
  const diffMs = endsAt.getTime() - now.getTime();
  if (diffMs <= 0) return null;
  if (diffMs <= DAY_MS) return 1;
  if (diffMs <= 3 * DAY_MS) return 3;
  if (diffMs <= 7 * DAY_MS) return 7;
  return null;
}

export type PublishReadinessInput = {
  paymentConfig: {
    mode: string;
    bankBin: string;
    bankAccountNo: string;
    bankAccountName: string;
    payosClientId?: string | null;
    payosApiKeyEnc?: string | null;
    payosChecksumKeyEnc?: string | null;
  } | null;
  subscription: {
    status: string;
    graceEndsAt: Date;
  } | null;
  now: Date;
};

export function canPublishCenter(input: PublishReadinessInput): {
  ok: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];

  const pc = input.paymentConfig;
  if (
    !pc ||
    !pc.bankBin?.trim() ||
    !pc.bankAccountNo?.trim() ||
    !pc.bankAccountName?.trim()
  ) {
    reasons.push(
      "Chưa cấu hình tài khoản ngân hàng / VietQR nhận tiền của cụm sân",
    );
  } else if (
    pc.mode === "PAYOS_AUTO" &&
    (!pc.payosClientId?.trim() || !pc.payosApiKeyEnc || !pc.payosChecksumKeyEnc)
  ) {
    reasons.push(
      "Chế độ PAYOS_AUTO yêu cầu đầy đủ Client ID, API Key và Checksum Key của cụm sân",
    );
  }

  if (input.subscription) {
    const sub = input.subscription;
    if (!["TRIAL", "ACTIVE"].includes(sub.status)) {
      reasons.push(
        sub.status === "PENDING_PAYMENT"
          ? "Gói dịch vụ SaaS đang chờ thanh toán kích hoạt"
          : sub.status === "PAST_DUE"
            ? "Gói dịch vụ SaaS đã quá hạn, vui lòng gia hạn trước khi mở bán"
            : "Gói dịch vụ SaaS đã bị tạm ngưng, vui lòng thanh toán gia hạn",
      );
    } else if (sub.graceEndsAt.getTime() <= input.now.getTime()) {
      reasons.push("Thời hạn sử dụng gói dịch vụ SaaS đã hết");
    }
  }

  return { ok: reasons.length === 0, reasons };
}

export function subscriptionPayosDescription(orderCode: number): string {
  return `SAAS ${orderCode}`.slice(0, 25);
}
