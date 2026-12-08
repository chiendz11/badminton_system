import { useEffect, useState } from "react";

/** Below this many milliseconds a countdown is shown as urgent (red). */
export const URGENT_MS = 60_000;

/** Current time, re-read every `intervalMs` while `active`; static otherwise. */
export function useNow(active, intervalMs = 1_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [active, intervalMs]);
  return now;
}

/** Milliseconds left until an ISO deadline (0 when past or invalid). */
export function remainingMs(expiresAt, now) {
  const deadline = Date.parse(expiresAt);
  return Number.isFinite(deadline) ? Math.max(0, deadline - now) : 0;
}

/** 125_000 → "02:05"; minutes are not capped at 59 (a 60-minute link shows "60:00"). */
export function formatRemaining(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

/**
 * Short order code of a booking, the same rule as the gateway's legacy
 * `orderId` (booking.id.slice(-6).toUpperCase()) and the notifications:
 * "#" + last 6 characters, upper case.
 */
export function shortOrderCode(id) {
  return typeof id === "string" && id ? `#${id.slice(-6).toUpperCase()}` : "";
}
