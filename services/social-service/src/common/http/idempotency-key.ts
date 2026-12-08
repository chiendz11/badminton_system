import { AppError } from "./app-error";

export const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,128}$/;

export function idempotencyKey(value: string | undefined): string {
  if (!value || !IDEMPOTENCY_KEY.test(value))
    throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "Cần Idempotency-Key hợp lệ (8–128 ký tự)");
  return value;
}
