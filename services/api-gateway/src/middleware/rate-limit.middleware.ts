import type { NextFunction, Request, Response } from "express";
import { createClient } from "redis";
import type { RateLimitConfig } from "../configs/environment";

export interface RateLimitCounter {
  increment(key: string, windowMs: number): Promise<{ count: number; resetAtMs: number }>;
  close?: () => Promise<void>;
}

const DEFAULT_POLICIES: RateLimitConfig = {
  enabled: false,
  windowMs: 60_000,
  authMax: 30,
  aiMax: 30,
  storageMax: 30,
  generalMax: 300,
};

/** Fixed-window in-memory counter used when Redis is unset or transiently unavailable. */
export class MemoryRateLimitCounter implements RateLimitCounter {
  private readonly buckets = new Map<string, { count: number; resetAtMs: number }>();

  async increment(key: string, windowMs: number): Promise<{ count: number; resetAtMs: number }> {
    const now = Date.now();
    if (this.buckets.size > 10_000) {
      for (const [entryKey, entry] of this.buckets) {
        if (entry.resetAtMs <= now) this.buckets.delete(entryKey);
      }
    }
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAtMs <= now) {
      const fresh = { count: 1, resetAtMs: now + windowMs };
      this.buckets.set(key, fresh);
      return fresh;
    }
    existing.count += 1;
    return existing;
  }
}

/** Shared Redis/Valkey atomic counter across multi-replica api-gateway Pods. */
export class RedisRateLimitCounter implements RateLimitCounter {
  private readonly client: ReturnType<typeof createClient>;
  private connectPromise?: Promise<void>;
  private readonly fallback = new MemoryRateLimitCounter();

  constructor(redisUrl: string) {
    this.client = createClient({ url: redisUrl });
    this.client.on("error", () => {
      // Fail open to per-replica in-memory fallback when Redis is transiently down.
    });
  }

  private async ensureConnected(): Promise<boolean> {
    if (this.client.isReady) return true;
    if (!this.connectPromise) {
      this.connectPromise = this.client
        .connect()
        .then(() => undefined)
        .catch(() => {
          this.connectPromise = undefined;
        });
    }
    await this.connectPromise;
    return this.client.isReady;
  }

  async increment(key: string, windowMs: number): Promise<{ count: number; resetAtMs: number }> {
    if (!(await this.ensureConnected())) {
      return this.fallback.increment(key, windowMs);
    }
    try {
      const count = await this.client.incr(key);
      if (count === 1) {
        await this.client.pExpire(key, windowMs);
        return { count, resetAtMs: Date.now() + windowMs };
      }
      const ttl = await this.client.pTTL(key);
      const effectiveTtl = ttl > 0 ? ttl : windowMs;
      return { count, resetAtMs: Date.now() + effectiveTtl };
    } catch {
      return this.fallback.increment(key, windowMs);
    }
  }

  async close(): Promise<void> {
    if (this.client.isOpen) await this.client.quit().catch(() => undefined);
  }
}

export function resolveRateLimitTier(
  path: string,
  policy: RateLimitConfig,
): { tier: string; max: number } | null {
  if (
    path === "/health/live" ||
    path === "/health/ready" ||
    path === "/metrics" ||
    path === "/api/booking/payments/payos/webhook"
  ) {
    return null;
  }
  if (path.startsWith("/api/auth")) return { tier: "auth", max: policy.authMax };
  if (path.startsWith("/api/ai")) return { tier: "ai", max: policy.aiMax };
  if (path.startsWith("/api/storage")) return { tier: "storage", max: policy.storageMax };
  return { tier: "general", max: policy.generalMax };
}

export function createRateLimitMiddleware(
  config?: RateLimitConfig,
  redisUrl?: string,
  customCounter?: RateLimitCounter,
) {
  const policy = { ...DEFAULT_POLICIES, ...config };
  const counter =
    customCounter ?? (redisUrl ? new RedisRateLimitCounter(redisUrl) : new MemoryRateLimitCounter());

  return async function rateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
    if (!policy.enabled) return next();
    const resolved = resolveRateLimitTier(req.path, policy);
    if (!resolved) return next();

    const clientId = req.ip || req.socket?.remoteAddress || "unknown";
    const key = `rl:${resolved.tier}:${clientId}`;
    const { count, resetAtMs } = await counter.increment(key, policy.windowMs);
    const remaining = Math.max(0, resolved.max - count);
    res.setHeader("X-RateLimit-Limit", String(resolved.max));
    res.setHeader("X-RateLimit-Remaining", String(remaining));

    if (count > resolved.max) {
      const retryAfter = Math.max(1, Math.ceil((resetAtMs - Date.now()) / 1000));
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({
        message: "Quá nhiều yêu cầu, vui lòng thử lại sau",
        requestId: req.requestId,
      });
      return;
    }
    return next();
  };
}
