import { slotTime } from "./calendar";

/** D6: posts close 60 minutes before the earliest slot (Vietnam time). */
export const PASS_CUTOFF_MINUTES = 60;

export type PassEligibilityReason =
  | "NOT_OWNER"
  | "BOOKING_NOT_CONFIRMED"
  | "BOOKING_STARTED"
  | "POST_EXISTS"
  | "PAYMENT_NOT_SETTLED";

/** Earliest slot start (minutes from 00:00 VN) across all selections, or null. */
export function earliestStartMinute(rawSelections: unknown): number | null {
  if (!Array.isArray(rawSelections)) return null;
  let earliest: number | null = null;
  for (const item of rawSelections as { slots?: unknown }[]) {
    if (!Array.isArray(item?.slots)) continue;
    for (const slot of item.slots as unknown[]) {
      if (
        typeof slot === "number" &&
        Number.isInteger(slot) &&
        slot >= 0 &&
        slot <= 1410
      )
        earliest = earliest === null ? slot : Math.min(earliest, slot);
    }
  }
  return earliest;
}

/** Latest slot end (minutes from 00:00 VN) across all selections, or null. */
export function latestEndMinute(
  rawSelections: unknown,
  slotGranularity = 60,
): number | null {
  if (!Array.isArray(rawSelections)) return null;
  const step = slotGranularity === 30 ? 30 : 60;
  let latest: number | null = null;
  for (const item of rawSelections as { slots?: unknown }[]) {
    if (!Array.isArray(item?.slots)) continue;
    for (const slot of item.slots as unknown[]) {
      if (
        typeof slot === "number" &&
        Number.isInteger(slot) &&
        slot >= 0 &&
        slot <= 1440 - step
      ) {
        const end = Math.min(1440, slot + step);
        latest = latest === null ? end : Math.max(latest, end);
      }
    }
  }
  return latest;
}

/**
 * Pass expiry = earliest slot start − 60 minutes, interpreted in
 * Asia/Ho_Chi_Minh (UTC+7, no DST) regardless of the server timezone.
 * Returns null when the booking has no valid slot.
 */
export function passExpiresAt(date: string, selections: unknown): Date | null {
  const minute = earliestStartMinute(selections);
  if (minute === null) return null;
  return new Date(
    slotTime(date, minute).getTime() - PASS_CUTOFF_MINUTES * 60_000,
  );
}

export type EligibilityInput = {
  actorUserId: string;
  ownerUserId: string;
  bookingStatus: string;
  date: string;
  selections: unknown;
  hasActivePost: boolean;
  now: Date;
};

/** Reasons a booking cannot be posted; empty means eligible. */
export function passEligibilityReasons(
  input: EligibilityInput,
): PassEligibilityReason[] {
  if (input.ownerUserId !== input.actorUserId) return ["NOT_OWNER"];
  const reasons: PassEligibilityReason[] = [];
  if (input.bookingStatus !== "CONFIRMED")
    reasons.push("BOOKING_NOT_CONFIRMED");
  const expiresAt = passExpiresAt(input.date, input.selections);
  if (!expiresAt || expiresAt <= input.now) reasons.push("BOOKING_STARTED");
  if (input.hasActivePost) reasons.push("POST_EXISTS");
  return reasons;
}

/** An ACTIVE post past its cutoff is reported as EXPIRED before the worker sweeps it. */
export function effectivePassStatus(
  post: { status: string; expiresAt: Date },
  now: Date,
): string {
  return post.status === "ACTIVE" && post.expiresAt <= now
    ? "EXPIRED"
    : post.status;
}
