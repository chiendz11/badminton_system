import { describe, expect, it, vi } from "vitest";
import { DependencyUnavailableError } from "../../src/adapters/directories";
import {
  IdentityAudienceDirectory,
  IdentityDirectoryClient,
  IdentityEmailDirectory,
  IdentitySuperAdminDirectory,
  type IdentityDirectoryEntry,
} from "../../src/adapters/identity.client";

const credentials = {
  tokenUrl: "http://identity:8084/oauth/token",
  clientId: "notification-service",
  clientSecret: "local-notification-m2m-secret-change-me-0004",
};
const SCOPE = "identity:users:contact-read identity:users:directory-read";

function transport(handler: (url: URL) => Response) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/oauth/token") {
      const body = init?.body as URLSearchParams;
      expect(body.get("audience")).toBe("badminton-identity-api");
      expect(body.get("scope")).toBe(SCOPE);
      return Response.json({ access_token: "identity-token", token_type: "Bearer", expires_in: 300, scope: SCOPE });
    }
    return handler(url);
  });
}

const entry = (userId: string, role: IdentityDirectoryEntry["role"] = "user"): IdentityDirectoryEntry => ({
  userId,
  displayName: userId,
  role,
  isActive: true,
});

describe("Identity directory client", () => {
  it("reads contact details with the identity M2M token and maps 404/400 to null", async () => {
    const fetchMock = transport((url) => {
      if (url.pathname.endsWith("/u-1/contact"))
        return Response.json({
          userId: "u-1",
          email: "u1@example.test",
          displayName: "U1",
          isActive: true,
          isVerified: true,
        });
      if (url.pathname.endsWith("/bad/contact")) return new Response("{}", { status: 400 });
      return new Response("{}", { status: 404 });
    });
    const client = new IdentityDirectoryClient("http://identity:8084", credentials, fetchMock as any);
    await expect(client.contact("u-1")).resolves.toMatchObject({ email: "u1@example.test", isVerified: true });
    await expect(client.contact("missing")).resolves.toBeNull();
    await expect(client.contact("bad")).resolves.toBeNull();
    const call = fetchMock.mock.calls.find(([u]) => String(u).includes("/contact"));
    expect(call?.[1]?.headers).toMatchObject({ Authorization: "Bearer identity-token" });
    // One token serves all lookups.
    expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/oauth/token"))).toHaveLength(1);
  });

  it("follows nextCursor across pages with the filter on every request", async () => {
    const pages: Record<string, unknown> = {
      "": { items: [entry("a"), entry("b")], nextCursor: "c1" },
      c1: { items: [entry("c")], nextCursor: "c2" },
      c2: { items: [], nextCursor: null },
    };
    const fetchMock = transport((url) => {
      expect(url.pathname).toBe("/internal/identity/users");
      expect(url.searchParams.get("role")).toBe("user");
      expect(url.searchParams.get("isActive")).toBe("true");
      expect(url.searchParams.get("limit")).toBe("500");
      return Response.json(pages[url.searchParams.get("cursor") ?? ""]);
    });
    const client = new IdentityDirectoryClient("http://identity:8084", credentials, fetchMock as any);
    const users = await client.listUsers({ role: "user", isActive: true });
    expect(users.map((u) => u.userId)).toEqual(["a", "b", "c"]);
  });

  it("treats 5xx, malformed pages and repeated cursors as temporary unavailability", async () => {
    const down = new IdentityDirectoryClient(
      "http://identity:8084",
      credentials,
      transport(() => new Response("", { status: 503 })) as any,
    );
    await expect(down.contact("u-1")).rejects.toBeInstanceOf(DependencyUnavailableError);
    await expect(down.listUsers({})).rejects.toBeInstanceOf(DependencyUnavailableError);
    const looping = new IdentityDirectoryClient(
      "http://identity:8084",
      credentials,
      transport(() => Response.json({ items: [entry("a")], nextCursor: "same" })) as any,
    );
    await expect(looping.listUsers({})).rejects.toBeInstanceOf(DependencyUnavailableError);
    const malformed = new IdentityDirectoryClient(
      "http://identity:8084",
      credentials,
      transport(() => Response.json({ users: [] })) as any,
    );
    await expect(malformed.listUsers({})).rejects.toBeInstanceOf(DependencyUnavailableError);
    const noToken = new IdentityDirectoryClient(
      "http://identity:8084",
      credentials,
      vi.fn(async () => new Response("", { status: 401 })) as any,
    );
    await expect(noToken.contact("u-1")).rejects.toBeInstanceOf(DependencyUnavailableError);
  });
});

describe("Identity-backed directories", () => {
  it("email directory skips unknown and unverified users and caches briefly", async () => {
    let now = 0;
    const contact = vi.fn(async (userId: string) =>
      userId === "missing"
        ? null
        : { userId, email: `${userId}@example.test`, displayName: userId, isActive: userId !== "locked", isVerified: userId !== "unverified" },
    );
    const emails = new IdentityEmailDirectory({ contact }, 60_000, () => now);
    await expect(emails.findEmail("u-1")).resolves.toEqual({ email: "u-1@example.test" });
    await expect(emails.findEmail("missing")).resolves.toEqual({ skip: "USER_NOT_FOUND" });
    await expect(emails.findEmail("unverified")).resolves.toEqual({ skip: "EMAIL_NOT_VERIFIED" });
    // A locked account still gets its URGENT "account locked" email.
    await expect(emails.findEmail("locked")).resolves.toEqual({ email: "locked@example.test" });
    await emails.findEmail("u-1");
    expect(contact).toHaveBeenCalledTimes(4);
    now = 60_001;
    await emails.findEmail("u-1");
    expect(contact).toHaveBeenCalledTimes(5);
  });

  it("super admin directory asks for active super_admin users and caches the list", async () => {
    let now = 0;
    const listUsers = vi.fn(async () => [entry("admin-1", "super_admin"), entry("admin-2", "super_admin")]);
    const admins = new IdentitySuperAdminDirectory({ listUsers }, 60_000, () => now);
    const [a, b] = await Promise.all([admins.listSuperAdminUserIds(), admins.listSuperAdminUserIds()]);
    expect(a).toEqual(["admin-1", "admin-2"]);
    expect(b).toEqual(a);
    expect(listUsers).toHaveBeenCalledTimes(1);
    expect(listUsers).toHaveBeenCalledWith({ role: "super_admin", isActive: true });
    now = 30_000;
    await admins.listSuperAdminUserIds();
    expect(listUsers).toHaveBeenCalledTimes(1);
    now = 60_001;
    await admins.listSuperAdminUserIds();
    expect(listUsers).toHaveBeenCalledTimes(2);
  });

  it("audience directory maps targetAudience to Identity roles, active users only", async () => {
    const listUsers = vi.fn(async (filter: { role?: string }) =>
      filter.role === "center_manager"
        ? [entry("m-1", "center_manager")]
        : filter.role === "user"
          ? [entry("p-1"), entry("p-1")]
          : [entry("admin-1", "super_admin"), entry("m-1", "center_manager"), entry("p-1")],
    );
    const audience = new IdentityAudienceDirectory({ listUsers });
    expect(audience.configured).toBe(true);
    await expect(audience.listUserIds("ALL")).resolves.toEqual(["admin-1", "m-1", "p-1"]);
    await expect(audience.listUserIds("MANAGERS")).resolves.toEqual(["m-1"]);
    await expect(audience.listUserIds("PLAYERS")).resolves.toEqual(["p-1"]);
    expect(listUsers.mock.calls.map(([f]) => f)).toEqual([
      { isActive: true },
      { isActive: true, role: "center_manager" },
      { isActive: true, role: "user" },
    ]);
  });
});
