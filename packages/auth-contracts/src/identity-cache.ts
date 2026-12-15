import { createClient } from "redis";
import { isValidIdentityAccount, type IdentityAccount } from "./identity";

export interface IdentityCache {
  get(userId: string): Promise<IdentityAccount | null>;
  set(
    userId: string,
    account: IdentityAccount,
    ttlSeconds: number,
  ): Promise<void>;
  invalidate(userId: string): Promise<void>;
  close?(): Promise<void>;
}

export interface CachedIdentityLookupOptions {
  ttlSeconds?: number;
}

const DEFAULT_TTL_SECONDS = 120;

export function identityCacheKey(userId: string): string {
  return `identity:account:v1:${userId}`;
}

/**
 * Shared Redis/Valkey cache for verified IdentityAccount state.
 * Fails open to HTTP lookup when Redis is unavailable so auth availability
 * does not degrade below the underlying Identity service.
 */
export function createRedisIdentityCache(redisUrl: string): IdentityCache {
  const client = createClient({ url: redisUrl });
  let connectPromise: Promise<void> | undefined;

  client.on("error", () => {
    // Fail open when Redis is transiently unreachable.
  });

  async function ensureConnected(): Promise<boolean> {
    if (client.isReady) return true;
    if (!connectPromise) {
      connectPromise = client
        .connect()
        .then(() => undefined)
        .catch(() => {
          connectPromise = undefined;
        });
    }
    await connectPromise;
    return client.isReady;
  }

  return {
    async get(userId) {
      if (!(await ensureConnected())) return null;
      try {
        const raw = await client.get(identityCacheKey(userId));
        if (!raw) return null;
        const parsed: unknown = JSON.parse(raw);
        return isValidIdentityAccount(parsed, userId) ? parsed : null;
      } catch {
        return null;
      }
    },

    async set(userId, account, ttlSeconds) {
      if (ttlSeconds < 1 || !(await ensureConnected())) return;
      try {
        await client.set(identityCacheKey(userId), JSON.stringify(account), {
          EX: ttlSeconds,
        });
      } catch {
        // Ignore transient cache write errors.
      }
    },

    async invalidate(userId) {
      if (!(await ensureConnected())) return;
      try {
        await client.del(identityCacheKey(userId));
      } catch {
        // Cache entries are bounded by short TTL.
      }
    },

    async close() {
      if (client.isOpen) {
        await client.quit();
      }
    },
  };
}

/**
 * Wraps readIdentityAccount with a short-lived cache lookup while preserving
 * strict 401/503 failure semantics (401 misses are never cached).
 */
export function createCachedIdentityLookup(
  cache: IdentityCache | undefined,
  fallback: (userId: string) => Promise<IdentityAccount>,
  options: CachedIdentityLookupOptions = {},
): (userId: string) => Promise<IdentityAccount> {
  if (!cache) return fallback;
  const ttlSeconds =
    options.ttlSeconds &&
    Number.isSafeInteger(options.ttlSeconds) &&
    options.ttlSeconds >= 1
      ? options.ttlSeconds
      : DEFAULT_TTL_SECONDS;

  return async (userId: string) => {
    try {
      const cached = await cache.get(userId);
      if (cached) return cached;
    } catch {
      // Fall back cleanly on cache read failure.
    }

    const account = await fallback(userId);
    try {
      await cache.set(userId, account, ttlSeconds);
    } catch {
      // Ignore cache write errors after successful verification.
    }
    return account;
  };
}
