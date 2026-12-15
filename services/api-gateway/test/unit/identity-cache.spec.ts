import {
  createCachedIdentityLookup,
  IdentityLookupError,
  type IdentityAccount,
  type IdentityCache,
} from "@badminton/auth-contracts";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp as runtimeApp } from "../../src/app";
import type { GatewayConfig } from "../../src/configs/environment";
import { createUserJwtVerifier } from "@badminton/auth-contracts";
import { jwksUrl, keys, signUser, fixtureCredentials, tokenFixtureResponse } from "../../../../packages/auth-contracts/test/keys";

const userId = "ba0d0000-0000-4000-8000-000000000099";
const centerId = "ba0d0000-0000-4000-8000-000000000098";

const sampleAccount = (patch: Partial<IdentityAccount> = {}): IdentityAccount => ({
  userId,
  role: "staff",
  isActive: true,
  isVerified: true,
  authVersion: 0,
  mustChangePassword: false,
  staffCenterId: centerId,
  managedCenterIds: [],
  ...patch,
});

describe("Redis Identity Cache & Gateway Staff/Password Gate", () => {
  it("serves cached identity hits without calling HTTP fallback, caches misses, and forces fresh HTTP on invalidation", async () => {
    const store = new Map<string, IdentityAccount>();
    const cache: IdentityCache = {
      get: vi.fn(async (id) => store.get(id) ?? null),
      set: vi.fn(async (id, acc) => {
        store.set(id, acc);
      }),
      invalidate: vi.fn(async (id) => {
        store.delete(id);
      }),
    };
    const fallback = vi.fn(async () => sampleAccount());
    const lookup = createCachedIdentityLookup(cache, fallback, { ttlSeconds: 120 });

    const first = await lookup(userId);
    expect(first.role).toBe("staff");
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(cache.set).toHaveBeenCalledWith(userId, first, 120);

    const second = await lookup(userId);
    expect(second).toEqual(first);
    expect(fallback).toHaveBeenCalledTimes(1);

    await cache.invalidate(userId);
    await lookup(userId);
    expect(fallback).toHaveBeenCalledTimes(2);
  });

  it("fails open to HTTP when cache errors and never caches 401 misses", async () => {
    const failingCache: IdentityCache = {
      get: vi.fn(async () => {
        throw new Error("redis down");
      }),
      set: vi.fn(async () => {
        throw new Error("redis down");
      }),
      invalidate: vi.fn(async () => {}),
    };
    const fallback = vi
      .fn<() => Promise<IdentityAccount>>()
      .mockRejectedValueOnce(new IdentityLookupError(401))
      .mockResolvedValueOnce(sampleAccount());
    const lookup = createCachedIdentityLookup(failingCache, fallback);

    await expect(lookup(userId)).rejects.toMatchObject({ status: 401 });
    expect(failingCache.set).not.toHaveBeenCalled();

    const ok = await lookup(userId);
    expect(ok.userId).toBe(userId);
  });

  it("enforces mustChangePassword=true gate at Gateway while allowing /api/auth/change-password and /api/identity/me", async () => {
    const config: GatewayConfig = {
      coreUrl: "http://core",
      identityUrl: "http://identity",
      m2m: fixtureCredentials,
      identityJwksUrl: jwksUrl,
      issuer: "badminton-identity",
      audience: "badminton-system",
      metricsToken: "monitor",
      origins: [],
      timeout: 200,
    };
    let mustChange = true;
    const transport = vi.fn(async (url) => {
      const target = String(url);
      if (target === fixtureCredentials.tokenUrl) return tokenFixtureResponse();
      if (target.includes("/internal/identity/users/")) {
        return Response.json(sampleAccount({ mustChangePassword: mustChange }));
      }
      if (target.endsWith("/api/auth/change-password")) {
        mustChange = false;
        return Response.json(
          {
            accessToken: "new-token",
            tokenType: "Bearer",
            expiresIn: 900,
            profile: { userId, role: "staff", mustChangePassword: false },
          },
          { headers: { "set-cookie": "refresh_token=new; Path=/api/auth; HttpOnly" } },
        );
      }
      return Response.json({ items: [], total: 0 });
    });

    const app = runtimeApp(
      config,
      transport,
      undefined,
      createUserJwtVerifier({
        issuer: config.issuer,
        audience: config.audience,
        jwks: keys.jwks,
      }),
    );
    const jwtToken = signUser(
      { authVersion: 0, role: "staff" },
      { subject: userId, issuer: config.issuer, audience: config.audience, expiresIn: 900 },
    );

    const blocked = await request(app)
      .get("/api/booking/bookings")
      .auth(jwtToken, { type: "bearer" })
      .expect(403);
    expect(blocked.body.code).toBe("MUST_CHANGE_PASSWORD");

    await request(app)
      .get("/api/identity/centers/mine")
      .auth(jwtToken, { type: "bearer" })
      .expect(403);

    await request(app)
      .get("/api/identity/me")
      .auth(jwtToken, { type: "bearer" })
      .expect(200);

    const changed = await request(app)
      .post("/api/auth/change-password")
      .auth(jwtToken, { type: "bearer" })
      .send({ currentPassword: "TempPassword1!", newPassword: "MyOwnPassword1!" })
      .expect(200);
    expect(changed.headers["set-cookie"]?.[0]).toContain("refresh_token=new");

    await request(app)
      .get("/api/identity/centers/mine")
      .auth(jwtToken, { type: "bearer" })
      .expect(200);
  });
});
