import { describe, expect, it, vi } from "vitest";
import {
  BookingCoreUnavailable,
  HttpPassPostsClient,
  PASS_POSTS_READ_SCOPE,
} from "../../src/clients/booking-core.client";

const POST = "b0000000-0000-4000-8000-000000000001";
const env = {
  IDENTITY_TOKEN_URL: "http://identity.test/oauth/token",
  M2M_CLIENT_ID: "social-service",
  M2M_CLIENT_SECRET: "s".repeat(40),
  BOOKING_CORE_INTERNAL_URL: "http://core.test/",
};
const tokenResponse = () =>
  new Response(
    JSON.stringify({ access_token: "svc-token", token_type: "Bearer", expires_in: 300, scope: PASS_POSTS_READ_SCOPE }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
const post = {
  id: POST,
  bookingId: "d0000000-0000-4000-8000-000000000001",
  sellerUserId: "seller",
  status: "ACTIVE",
  expiresAt: "2026-12-08T10:00:00Z",
};

function transport(coreResponses: (() => Response)[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/oauth/token")) return tokenResponse();
    const next = coreResponses.shift();
    if (!next) throw new Error("no response");
    return next();
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

describe("booking-core pass post client", () => {
  it("requests a client-credentials token for the booking-core audience and reads the post", async () => {
    const { fn, calls } = transport([() => Response.json(post)]);
    const client = new HttpPassPostsClient(env, fn);
    await expect(client.getPassPost(POST)).resolves.toEqual(post);
    const tokenBody = new URLSearchParams(String(calls[0].init?.body));
    expect(tokenBody.get("grant_type")).toBe("client_credentials");
    expect(tokenBody.get("audience")).toBe("badminton-booking-core-api");
    expect(tokenBody.get("scope")).toBe("booking:pass-posts:read");
    expect(calls[1].url).toBe(`http://core.test/internal/booking/pass-posts/${POST}`);
    expect((calls[1].init?.headers as Record<string, string>).Authorization).toBe("Bearer svc-token");
  });

  it("caches the service token between calls", async () => {
    const { fn, calls } = transport([() => Response.json(post), () => Response.json(post)]);
    const client = new HttpPassPostsClient(env, fn);
    await client.getPassPost(POST);
    await client.getPassPost(POST);
    expect(calls.filter((c) => c.url.endsWith("/oauth/token"))).toHaveLength(1);
  });

  it("returns null only on a positive 404", async () => {
    const { fn } = transport([() => new Response(null, { status: 404 })]);
    await expect(new HttpPassPostsClient(env, fn).getPassPost(POST)).resolves.toBeNull();
  });

  it.each([
    ["5xx", () => new Response(null, { status: 503 })],
    ["403", () => new Response(null, { status: 403 })],
    ["mismatched id", () => Response.json({ ...post, id: "b0000000-0000-4000-8000-000000000002" })],
    ["unknown status", () => Response.json({ ...post, status: "PASS_PENDING" })],
    ["invalid JSON", () => new Response("<html>", { status: 200 })],
  ])("fails closed on %s", async (_name, response) => {
    const { fn } = transport([response]);
    await expect(new HttpPassPostsClient(env, fn).getPassPost(POST)).rejects.toBeInstanceOf(BookingCoreUnavailable);
  });

  it("fails closed when not configured", async () => {
    await expect(new HttpPassPostsClient({}, vi.fn() as never).getPassPost(POST)).rejects.toBeInstanceOf(
      BookingCoreUnavailable,
    );
  });

  it("refreshes the token once after a 401", async () => {
    const { fn, calls } = transport([() => new Response(null, { status: 401 }), () => Response.json(post)]);
    await expect(new HttpPassPostsClient(env, fn).getPassPost(POST)).resolves.toEqual(post);
    expect(calls.filter((c) => c.url.endsWith("/oauth/token"))).toHaveLength(2);
  });
});
