import { keys, signM2m } from "../../../packages/auth-contracts/test/keys";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { hash } from "bcryptjs";
import { createApp } from "../src/app";
import { authRouter, type UserStore } from "../src/auth";
import {
  managementRouter,
  type DirectoryEntry,
  type DirectoryUser,
  type ManagementStore,
} from "../src/management";
import { createManagementStore } from "../src/management-store";
import type { PrismaClient } from "../generated/client";

const adminId = "ba0d0000-0000-4000-8000-000000000001";
const userId = "ba0d0000-0000-4000-8000-000000000002";
const centerId = "ba0d0000-0000-4000-8000-000000000003";
const config = {
  port: 8084,
  databaseUrl: "postgresql://localhost/test",
  signing: keys,
  issuer: "badminton-identity",
  audience: "badminton-system",
  secureRefreshCookie: false,
  trustProxy: 1,
  metricsToken: "private-metrics",
};
function token(
  id: string,
  role = id === adminId ? "super_admin" : "user",
  expiresIn = 900,
) {
  return jwt.sign({ authVersion: 0, role }, keys.privateKey, {
    algorithm: "RS256",
    keyid: keys.kid,
    subject: id,
    issuer: config.issuer,
    audience: config.audience,
    expiresIn,
  });
}
let account: DirectoryUser;
const directoryUsers: DirectoryEntry[] = Array.from({ length: 7 }, (_, i) => ({
  userId: `d1000000-0000-4000-8000-00000000000${i}`,
  displayName: i === 6 ? null : `Người ${i}`,
  role: i < 2 ? "super_admin" : i < 4 ? "center_manager" : "user",
  isActive: i !== 1 && i !== 5,
}));
let store: ManagementStore;
beforeEach(() => {
  account = {
    userId,
    email: "customer@example.test",
    name: "Customer",
    phone: null,
    role: "user",
    isActive: true,
    isVerified: true,
    authVersion: 0,
    version: 1,
  };
  store = {
    byId: vi.fn<ManagementStore["byId"]>(async (id) => ({
      id,
      email: "actor@example.test",
      passwordHash: null,
      role: id === adminId ? "super_admin" : "user",
      isActive: true,
      isVerified: true,
      authVersion: 0,
      profile: { name: "Actor" },
    })),
    profile: vi.fn(async () => account),
    updateProfile: vi.fn(async (_id, patch) => ({ ...account, ...patch })),
    list: vi.fn(async () => ({ users: [account], total: 1 })),
    directory: vi.fn<ManagementStore["directory"]>(async (filter) =>
      directoryUsers
        .filter(
          (user) =>
            (filter.role === undefined || user.role === filter.role) &&
            (filter.isActive === undefined ||
              user.isActive === filter.isActive) &&
            (filter.afterId === undefined || user.userId > filter.afterId),
        )
        .sort((a, b) => a.userId.localeCompare(b.userId))
        .slice(0, filter.limit),
    ),
    changeUser: vi.fn(async (_actor, _id, patch) => {
      Object.assign(account, patch);
      return account;
    }),
    assign: vi.fn(async () => true),
  };
});
function app() {
  return createApp(
    async () => {},
    undefined,
    1,
    config.metricsToken,
    managementRouter(store, config),
  );
}
describe("profile and account administration", () => {
  it("uses the account role re-read while creating a session when a role change races login", async () => {
    const passwordHash = await hash("Password-for-test1!", 4);
    const currentUser = {
      id: userId,
      email: account.email,
      role: "user" as const,
      authVersion: 0,
      profile: { name: account.name },
    };
    const authentication: UserStore = {
      byId: store.byId,
      byEmail: async () => ({
        ...currentUser,
        role: "super_admin",
        isActive: true,
        isVerified: true,
        authVersion: 0,
        passwordHash,
      }),
      createSession: async () => currentUser,
      rotateSession: async () => null,
      revokeSession: async () => {},
    };
    const server = createApp(
      async () => {},
      authRouter(authentication, config),
    );
    const login = await request(server)
      .post("/api/auth/login")
      .send({ email: account.email, password: "Password-for-test1!" })
      .expect(200);
    expect(jwt.decode(login.body.accessToken)).toMatchObject({ role: "user" });
    expect(login.body.profile.role).toBe("user");
  });
  it("requires a live authenticated account and ignores a stale administrator claim", async () => {
    await request(app()).get("/api/v1/me").expect(401);
    await request(app())
      .get("/api/v1/me")
      .auth(token(userId, "user", -1), { type: "bearer" })
      .expect(401);
    await request(app())
      .get("/api/v1/users")
      .auth(token(userId, "super_admin"), { type: "bearer" })
      .expect(401);
    expect(store.list).not.toHaveBeenCalled();
  });
  it.each(["role", "isActive", "isVerified", "email", "userId"])(
    "rejects %s in profile updates",
    async (field) => {
      await request(app())
        .patch("/api/v1/me")
        .auth(token(userId), { type: "bearer" })
        .send({ name: "Customer", [field]: "forged" })
        .expect(400);
      expect(store.updateProfile).not.toHaveBeenCalled();
    },
  );
  it("reads and updates only the caller profile, including clearing the phone", async () => {
    const response = await request(app())
      .get("/api/v1/me")
      .auth(token(userId), { type: "bearer" })
      .expect(200);
    expect(response.body.profile.userId).toBe(userId);
    await request(app())
      .patch("/api/v1/me")
      .auth(token(userId), { type: "bearer" })
      .send({ name: " Updated ", phone: null })
      .expect(200);
    expect(store.updateProfile).toHaveBeenCalledWith(userId, {
      name: "Updated",
      phone: null,
    });
    await request(app())
      .patch("/api/v1/me")
      .auth(token(userId), { type: "bearer" })
      .send({ phone: "invalid-phone" })
      .expect(400);
    await request(app())
      .patch("/api/v1/me")
      .auth(token(userId), { type: "bearer" })
      .send({
        avatarFileId: "file-uuid-123",
        avatarUrl: "https://cdn.example.test/avatar.png",
      })
      .expect(200);
    expect(store.updateProfile).toHaveBeenCalledWith(userId, {
      avatarFileId: "file-uuid-123",
      avatarUrl: "https://cdn.example.test/avatar.png",
    });
    await request(app())
      .patch("/api/v1/me")
      .auth(token(userId), { type: "bearer" })
      .send({ avatarUrl: "javascript:alert(1)" })
      .expect(400);
  });
  it("validates filters and pagination for administrators", async () => {
    await request(app())
      .get(
        "/api/v1/users?role=center_manager&isActive=true&search=Alice&offset=20&limit=20",
      )
      .auth(token(adminId), { type: "bearer" })
      .expect(200);
    expect(store.list).toHaveBeenCalledWith({
      role: "center_manager",
      isActive: true,
      search: "Alice",
      offset: 20,
      limit: 20,
    });
    for (const query of [
      "limit=0",
      "limit=101",
      "role=owner",
      "isActive=yes",
      "offset=-1",
      "role=user&role=super_admin",
    ]) {
      await request(app())
        .get("/api/v1/users?" + query)
        .auth(token(adminId), { type: "bearer" })
        .expect(400);
    }
  });
  it("requires audit reasons, blocks self role changes and returns 404 for missing users", async () => {
    await request(app())
      .put(`/api/v1/users/${adminId}/role`)
      .auth(token(adminId), { type: "bearer" })
      .send({ role: "user", reason: "self" })
      .expect(403);
    await request(app())
      .put(`/api/v1/users/${userId}/role`)
      .auth(token(adminId), { type: "bearer" })
      .send({ role: "center_manager" })
      .expect(400);
    await request(app())
      .put(`/api/v1/users/${userId}/role`)
      .auth(token(adminId), { type: "bearer" })
      .send({ role: "center_manager", reason: "Approved" })
      .expect(200);
    expect(store.changeUser).toHaveBeenCalledWith(
      adminId,
      userId,
      { role: "center_manager" },
      "Approved",
      undefined,
    );
    vi.mocked(store.changeUser).mockResolvedValueOnce(null);
    await request(app())
      .patch(`/api/v1/users/${userId}/status`)
      .auth(token(adminId), { type: "bearer" })
      .send({ isActive: false, reason: "Violation" })
      .expect(404);
  });
  it("validates assignments and rejects a missing or unsuitable manager", async () => {
    await request(app())
      .put("/api/v1/center-assignments")
      .auth(token(userId), { type: "bearer" })
      .send({ userId, centerId, active: true })
      .expect(403);
    await request(app())
      .put("/api/v1/center-assignments")
      .auth(token(adminId), { type: "bearer" })
      .send({ userId, centerId, active: true, role: "super_admin" })
      .expect(400);
    vi.mocked(store.assign).mockResolvedValueOnce(false);
    await request(app())
      .put("/api/v1/center-assignments")
      .auth(token(adminId), { type: "bearer" })
      .send({ userId, centerId, active: true })
      .expect(409);
    await request(app())
      .put("/api/v1/center-assignments")
      .auth(token(adminId), { type: "bearer" })
      .send({ userId, centerId, active: true })
      .expect(200);
  });
  it("accepts service credentials and rejects user JWTs on internal lookups", async () => {
    const path = `/internal/identity/users/${userId}`;
    await request(app())
      .get(path)
      .auth(token(adminId), { type: "bearer" })
      .expect(401);
    const response = await request(app())
      .get(path)
      .auth(signM2m("badminton-identity-api", "identity:users:read"), { type: "bearer" })
      .expect(200);
    expect(response.body).toEqual({
      userId,
      role: "user",
      isActive: true,
      isVerified: true,
      authVersion: 0,
      version: 1,
    });
    expect(response.body.email).toBeUndefined();
    await request(app())
      .get(path)
      .auth(signM2m("badminton-identity-api"), { type: "bearer" })
      .expect(403);
  });
  it("keeps liveness available and protects Prometheus metrics", async () => {
    await request(app()).get("/health/live").expect(200, { status: "live" });
    await request(app()).get("/metrics").expect(401);
    await request(app())
      .get("/metrics")
      .auth("wrong", { type: "bearer" })
      .expect(401);
    const response = await request(app())
      .get("/metrics")
      .auth(config.metricsToken, { type: "bearer" })
      .expect(200);
    expect(response.text).toContain("identity_http_requests_total");
    expect(response.text).toContain("identity_http_duration_seconds");
  });
  it("rejects the old refresh cookie after an administrator locks the account", async () => {
    const passwordHash = await hash("Password-for-test1!", 4);
    let revoked = false;
    const authentication: UserStore = {
      byId: store.byId,
      byEmail: async () => ({
        id: userId,
        email: account.email,
        passwordHash,
        role: "user",
        isActive: account.isActive,
        isVerified: true,
        authVersion: 0,
        profile: { name: account.name },
      }),
      createSession: vi.fn(async () => {}),
      rotateSession: async () =>
        !revoked && account.isActive
          ? {
              user: {
                id: userId,
                email: account.email,
                role: "user",
                authVersion: 0,
                profile: { name: account.name },
              },
              expiresAt: new Date(Date.now() + 600000),
            }
          : null,
      revokeSession: vi.fn(async () => {}),
    };
    store.changeUser = async (_actor, _id, patch) => {
      Object.assign(account, patch);
      revoked = true;
      return account;
    };
    const server = createApp(
      async () => {},
      authRouter(authentication, config),
      1,
      config.metricsToken,
      managementRouter(store, config),
    );
    const login = await request(server)
      .post("/api/auth/login")
      .send({ email: account.email, password: "Password-for-test1!" })
      .expect(200);
    const cookie = login.headers["set-cookie"][0].split(";")[0];
    await request(server)
      .patch(`/api/v1/users/${userId}/status`)
      .auth(token(adminId), { type: "bearer" })
      .send({ isActive: false, reason: "Violation" })
      .expect(200);
    await request(server)
      .post("/api/auth/refresh")
      .set("Cookie", cookie)
      .expect(401);
  });
});

describe("transactional user changes", () => {
  it("records the audit and outbox with all unexpired sessions revoked in the same transaction", async () => {
    const updated = {
      id: userId,
      email: account.email,
      role: "user",
      isActive: false,
      isVerified: true,
      version: 2,
      profile: { name: account.name, phone: null },
    };
    const tx = {
      $queryRaw: vi.fn(async () => [{ id: userId }]),
      user: {
        findUniqueOrThrow: vi.fn(async () => ({
          ...updated,
          isActive: true,
          isVerified: true,
          authVersion: 0,
          version: 1,
        })),
        update: vi.fn(async () => updated),
      },
      session: { updateMany: vi.fn(async () => ({ count: 2 })) },
      centerAssignment: { updateMany: vi.fn(async () => ({ count: 1 })) },
      identityAudit: { create: vi.fn(async () => ({})) },
      identityOutbox: { create: vi.fn(async () => ({})) },
    };
    const prisma = {
      $transaction: vi.fn(async (run) => run(tx)),
    } as unknown as PrismaClient;
    await createManagementStore(prisma).changeUser(
      adminId,
      userId,
      { isActive: false },
      "Violation",
      "trace-1",
    );
    expect(tx.session.updateMany).toHaveBeenCalledWith({
      where: { userId, revokedAt: null, expiresAt: { gt: expect.any(Date) } },
      data: { revokedAt: expect.any(Date) },
    });
    expect(tx.identityAudit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorId: adminId,
        userId,
        reason: "Violation",
        action: "status",
      }),
    });
    expect(tx.identityOutbox.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId,
        version: 2,
        event: expect.objectContaining({
          type: "identity.user-updated.v1",
          correlationId: "trace-1",
          payload: { userId, role: "user", isActive: false, version: 2 },
        }),
      }),
    });
    tx.identityOutbox.create.mockRejectedValueOnce(Error("outbox unavailable"));
    await expect(
      createManagementStore(prisma).changeUser(
        adminId,
        userId,
        { role: "center_manager" },
        "Approved",
      ),
    ).rejects.toThrow("outbox unavailable");
  });
});

describe("strict current authorization", () => {
  it.each([
    ["get", "/api/v1/users", undefined],
    [
      "patch",
      `/api/v1/users/${userId}/status`,
      { isActive: false, reason: "Forged" },
    ],
    [
      "put",
      `/api/v1/users/${userId}/role`,
      { role: "super_admin", reason: "Forged" },
    ],
    ["put", "/api/v1/center-assignments", { userId, centerId, active: true }],
  ] as const)(
    "ordinary users cannot invoke %s %s",
    async (method, path, body) => {
      let call = request(app())
        [method](path)
        .auth(token(userId), { type: "bearer" });
      if (body) call = call.send(body);
      await call.expect(403);
      expect(store.changeUser).not.toHaveBeenCalled();
      expect(store.assign).not.toHaveBeenCalled();
    },
  );
  it.each([
    { isVerified: false },
    { authVersion: 1 },
    { role: "center_manager" as const },
  ])("old credentials are denied for %o", async (patch) => {
    const actor = await store.byId(adminId);
    vi.mocked(store.byId).mockResolvedValueOnce({ ...actor!, ...patch });
    await request(app())
      .get("/api/v1/users")
      .auth(token(adminId, "super_admin"), { type: "bearer" })
      .expect(401);
    expect(store.list).not.toHaveBeenCalled();
  });
  it.each([true, false])(
    "sends a pre-demotion notice before mutation; mail outcome %s is visible",
    async (sent) => {
      const order: string[] = [];
      account.role = "center_manager";
      const notice = vi.fn(async () => {
        order.push("notice");
        return sent;
      });
      store.changeUser = vi.fn(async (_actor, _id, patch) => {
        order.push("change");
        return { ...account, ...patch };
      });
      const server = createApp(
        async () => {},
        undefined,
        1,
        config.metricsToken,
        managementRouter(store, config, notice),
      );
      const response = await request(server)
        .put(`/api/v1/users/${userId}/role`)
        .auth(token(adminId, "super_admin"), { type: "bearer" })
        .send({ role: "user", reason: "Violation" })
        .expect(200);
      expect(order).toEqual(["notice", "change"]);
      expect(response.body.notificationEmailSent).toBe(sent);
      expect(notice).toHaveBeenCalledWith(account.email, "user", "Violation");
    },
  );
});

it("a repeated unchanged status or role does not revoke a newly established session", async () => {
  const unchanged = {
    id: userId,
    email: "manager@example.test",
    role: "center_manager",
    isActive: true,
    isVerified: true,
    authVersion: 3,
    version: 7,
    profile: { name: "Manager", phone: null },
  };
  const tx = {
    $queryRaw: vi.fn(async () => [{ id: userId }]),
    user: {
      findUniqueOrThrow: vi.fn(async () => unchanged),
      update: vi.fn(async () => unchanged),
    },
    session: { updateMany: vi.fn() },
    centerAssignment: { updateMany: vi.fn() },
    identityAudit: { create: vi.fn(async () => ({})) },
    identityOutbox: { create: vi.fn(async () => ({})) },
  };
  const prisma = {
    $transaction: vi.fn(async (run) => run(tx)),
  } as unknown as PrismaClient;
  await createManagementStore(prisma).changeUser(
    adminId,
    userId,
    { role: "center_manager" },
    "Retry",
  );
  expect(tx.session.updateMany).not.toHaveBeenCalled();
  expect(tx.user.update).toHaveBeenCalledWith({
    where: { id: userId },
    data: { role: "center_manager", version: { increment: 1 } },
    select: expect.any(Object),
  });
});

describe("internal recipient directory for notification-service", () => {
  const contactScope = "identity:users:contact-read";
  const directoryScope = "identity:users:directory-read";
  const m2m = (scope?: string) => signM2m("badminton-identity-api", scope);

  it("returns contact details only with the contact-read scope", async () => {
    const path = `/internal/identity/users/${userId}/contact`;
    await request(app()).get(path).expect(401);
    await request(app())
      .get(path)
      .auth(token(adminId), { type: "bearer" })
      .expect(401);
    await request(app())
      .get(path)
      .auth(m2m("identity:users:read"), { type: "bearer" })
      .expect(403);
    await request(app())
      .get(path)
      .auth(m2m(directoryScope), { type: "bearer" })
      .expect(403);
    await request(app())
      .get(path)
      .auth(signM2m("badminton-booking-core-api", "booking:pass-posts:read"), {
        type: "bearer",
      })
      .expect(401);
    const response = await request(app())
      .get(path)
      .auth(m2m(contactScope), { type: "bearer" })
      .expect(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      userId,
      email: "customer@example.test",
      displayName: "Customer",
      isActive: true,
      isVerified: true,
    });
    await request(app())
      .get("/internal/identity/users/not-a-uuid/contact")
      .auth(m2m(contactScope), { type: "bearer" })
      .expect(400);
    vi.mocked(store.profile).mockResolvedValueOnce(null);
    await request(app())
      .get(path)
      .auth(m2m(contactScope), { type: "bearer" })
      .expect(404);
  });

  it("keeps the account-state lookup free of contact details", async () => {
    const response = await request(app())
      .get(`/internal/identity/users/${userId}`)
      .auth(m2m("identity:users:read identity:users:contact-read"), {
        type: "bearer",
      })
      .expect(200);
    expect(response.body.email).toBeUndefined();
    expect(response.body.displayName).toBeUndefined();
  });

  it("requires the directory-read scope to list users", async () => {
    await request(app()).get("/internal/identity/users").expect(401);
    await request(app())
      .get("/internal/identity/users")
      .auth(token(adminId), { type: "bearer" })
      .expect(401);
    await request(app())
      .get("/internal/identity/users")
      .auth(m2m(contactScope), { type: "bearer" })
      .expect(403);
    await request(app())
      .get("/internal/identity/users")
      .auth(m2m("identity:users:read"), { type: "bearer" })
      .expect(403);
    expect(store.directory).not.toHaveBeenCalled();
  });

  it("pages by id with an opaque cursor and never returns email", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: Record<string, string> = { limit: "3" };
      if (cursor) query.cursor = cursor;
      const response = await request(app())
        .get("/internal/identity/users")
        .query(query)
        .auth(m2m(directoryScope), { type: "bearer" })
        .expect(200);
      pages++;
      for (const item of response.body.items) {
        expect(Object.keys(item).sort()).toEqual([
          "displayName",
          "isActive",
          "role",
          "userId",
        ]);
        seen.push(item.userId);
      }
      cursor = response.body.nextCursor;
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen).toEqual(directoryUsers.map((user) => user.userId));
    expect(store.directory).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 4 }),
    );

    const all = await request(app())
      .get("/internal/identity/users")
      .auth(m2m(directoryScope), { type: "bearer" })
      .expect(200);
    expect(all.body.items).toHaveLength(7);
    expect(all.body.nextCursor).toBeNull();
    expect(store.directory).toHaveBeenLastCalledWith({
      role: undefined,
      isActive: undefined,
      afterId: undefined,
      limit: 101,
    });
    expect(JSON.stringify(all.body)).not.toContain("@");
  });

  it("filters by role and isActive", async () => {
    const admins = await request(app())
      .get("/internal/identity/users")
      .query({ role: "super_admin", isActive: "true" })
      .auth(m2m(directoryScope), { type: "bearer" })
      .expect(200);
    expect(admins.body).toEqual({
      items: [
        {
          userId: directoryUsers[0].userId,
          displayName: "Người 0",
          role: "super_admin",
          isActive: true,
        },
      ],
      nextCursor: null,
    });
    const inactive = await request(app())
      .get("/internal/identity/users")
      .query({ isActive: "false" })
      .auth(m2m(directoryScope), { type: "bearer" })
      .expect(200);
    expect(inactive.body.items.map((u: DirectoryEntry) => u.userId)).toEqual([
      directoryUsers[1].userId,
      directoryUsers[5].userId,
    ]);
    const players = await request(app())
      .get("/internal/identity/users")
      .query({ role: "user", isActive: "true" })
      .auth(m2m(directoryScope), { type: "bearer" })
      .expect(200);
    expect(players.body.items).toHaveLength(2);
  });

  it.each([
    { role: "admin" },
    { isActive: "yes" },
    { limit: "0" },
    { limit: "501" },
    { limit: "abc" },
    { cursor: "!!" },
    { cursor: Buffer.from("not-a-uuid").toString("base64url") },
    { search: "a" },
  ])("rejects invalid directory query %o", async (query) => {
    await request(app())
      .get("/internal/identity/users")
      .query(query)
      .auth(m2m(directoryScope), { type: "bearer" })
      .expect(400);
  });

  it("accepts the maximum page size", async () => {
    await request(app())
      .get("/internal/identity/users")
      .query({ limit: "500" })
      .auth(m2m(directoryScope), { type: "bearer" })
      .expect(200);
    expect(store.directory).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 501 }),
    );
  });

  it("queries Postgres by id order after the cursor without selecting email", async () => {
    const findMany = vi.fn(async () => [
      {
        id: userId,
        role: "user",
        isActive: true,
        profile: null,
      },
    ]);
    const prisma = { user: { findMany } } as unknown as PrismaClient;
    const rows = await createManagementStore(prisma).directory({
      role: "user",
      isActive: true,
      afterId: adminId,
      limit: 11,
    });
    expect(rows).toEqual([
      { userId, displayName: null, role: "user", isActive: true },
    ]);
    expect(findMany).toHaveBeenCalledWith({
      where: { role: "user", isActive: true, id: { gt: adminId } },
      select: {
        id: true,
        role: true,
        isActive: true,
        profile: { select: { name: true } },
      },
      orderBy: { id: "asc" },
      take: 11,
    });
  });
});

describe("multi-branch manager and center-scoped staff CRUD", () => {
  const managerId = "ba0d0000-0000-4000-8000-000000000050";
  const branchA = "ba0d0000-0000-4000-8000-000000000051";
  const branchB = "ba0d0000-0000-4000-8000-000000000052";
  const otherBranch = "ba0d0000-0000-4000-8000-000000000053";
  const staffId = "ba0d0000-0000-4000-8000-000000000054";

  it("returns managedCenterIds for multi-branch center_manager and enforces center ownership on staff CRUD", async () => {
    const invalidated = vi.fn(async () => {});
    const staffUser: DirectoryUser = {
      userId: staffId,
      email: "staff1@example.test",
      name: "Nhân viên Quầy 1",
      phone: "0901234567",
      role: "staff",
      isActive: true,
      isVerified: true,
      mustChangePassword: true,
      version: 1,
      authVersion: 0,
      staffCenterId: branchA,
      managedCenterIds: [],
    };
    const managerProfile: DirectoryUser = {
      userId: managerId,
      email: "owner@example.test",
      name: "Chủ 2 chi nhánh",
      phone: null,
      role: "center_manager",
      isActive: true,
      isVerified: true,
      mustChangePassword: false,
      version: 1,
      authVersion: 0,
      staffCenterId: null,
      managedCenterIds: [branchA, branchB],
    };

    const customStore: ManagementStore = {
      ...store,
      byId: vi.fn<ManagementStore["byId"]>(async (id) => ({
        id,
        email: id === managerId ? managerProfile.email : staffUser.email,
        passwordHash: null,
        role:
          id === managerId
            ? ("center_manager" as const)
            : id === adminId
              ? ("super_admin" as const)
              : ("staff" as const),
        isActive: true,
        isVerified: true,
        authVersion: 0,
        profile: { name: id === managerId ? managerProfile.name : staffUser.name },
        staffAssignment: id === staffId ? { centerId: branchA, active: true } : null,
      })),
      profile: vi.fn(async (id) => {
        if (id === managerId) return managerProfile;
        if (id === staffId) return staffUser;
        return null;
      }),
      listStaff: vi.fn(async () => ({ items: [staffUser], total: 1 })),
      createStaff: vi.fn(async (_actorId, input) => ({
        ...staffUser,
        email: input.email,
        name: input.name,
        staffCenterId: input.centerId,
      })),
      updateStaff: vi.fn(async (_actorId, _id, patch) => ({
        ...staffUser,
        ...patch,
        authVersion: patch.isActive !== undefined ? staffUser.authVersion + 1 : staffUser.authVersion,
      })),
    };

    const server = createApp(
      async () => {},
      undefined,
      1,
      config.metricsToken,
      managementRouter(customStore, config, undefined, invalidated),
    );

    const mine = await request(server)
      .get("/api/v1/centers/mine")
      .auth(token(managerId, "center_manager"), { type: "bearer" })
      .expect(200);
    expect(mine.body).toEqual({
      role: "center_manager",
      managedCenterIds: [branchA, branchB],
      staffCenterId: null,
    });

    await request(server)
      .post("/api/v1/staff")
      .auth(token(managerId, "center_manager"), { type: "bearer" })
      .send({
        email: "blocked@example.test",
        name: "Nhân viên lạ",
        password: "StaffPassword1!",
        centerId: otherBranch,
      })
      .expect(403);

    const created = await request(server)
      .post("/api/v1/staff")
      .auth(token(managerId, "center_manager"), { type: "bearer" })
      .send({
        email: "newstaff@example.test",
        name: "Nhân viên Chi nhánh B",
        password: "StaffPassword1!",
        centerId: branchB,
      })
      .expect(201);
    expect(created.body.staff.mustChangePassword).toBe(true);
    expect(created.body.staff.staffCenterId).toBe(branchB);
    expect(invalidated).toHaveBeenCalledWith(staffId);

    const locked = await request(server)
      .patch(`/api/v1/staff/${staffId}`)
      .auth(token(managerId, "center_manager"), { type: "bearer" })
      .send({ isActive: false, reason: "Nhân viên nghỉ việc" })
      .expect(200);
    expect(locked.body.staff.isActive).toBe(false);
    expect(locked.body.staff.authVersion).toBe(1);
    expect(invalidated).toHaveBeenCalledWith(staffId);

    const internal = await request(server)
      .get(`/internal/identity/users/${managerId}`)
      .auth(signM2m("badminton-identity-api", "identity:users:read"), { type: "bearer" })
      .expect(200);
    expect(internal.body.managedCenterIds).toEqual([branchA, branchB]);
    expect(internal.body.mustChangePassword).toBe(false);
  });

  it("provisions new center_manager with temp password, links existing partner, and blocks non-partner or non-admin", async () => {
    const partnerUserId = "e1000000-0000-4000-8000-000000000001";
    const partnerCenterA = "e2000000-0000-4000-8000-000000000001";
    const partnerCenterB = "e2000000-0000-4000-8000-000000000002";
    const invalidated = vi.fn(async () => {});

    const customStore: ManagementStore = {
      ...store,
      provisionPartnerManager: vi.fn<NonNullable<ManagementStore["provisionPartnerManager"]>>(
        async (_actorId, input) => {
          if (input.email === "customer@example.test") {
            return "CONFLICT";
          }
          if (input.email === "existing-partner@example.test") {
            return {
              created: false,
              user: {
                userId: partnerUserId,
                email: input.email,
                name: input.name,
                phone: input.phone ?? null,
                role: "center_manager" as const,
                isActive: true,
                isVerified: true,
                mustChangePassword: false,
                version: 2,
                authVersion: 0,
                staffCenterId: null,
                managedCenterIds: [partnerCenterA, input.centerId],
              },
            };
          }
          return {
            created: true,
            user: {
              userId: partnerUserId,
              email: input.email,
              name: input.name,
              phone: input.phone ?? null,
              role: "center_manager" as const,
              isActive: true,
              isVerified: true,
              mustChangePassword: true,
              version: 1,
              authVersion: 0,
              staffCenterId: null,
              managedCenterIds: [input.centerId],
            },
          };
        },
      ),
    };

    const server = createApp(
      async () => {},
      undefined,
      1,
      config.metricsToken,
      managementRouter(customStore, config, undefined, invalidated),
    );

    await request(server)
      .post("/api/v1/partners/provision")
      .auth(token(userId, "user"), { type: "bearer" })
      .send({
        email: "newpartner@example.test",
        name: "Chủ sân Mới",
        phone: "0901234567",
        centerId: partnerCenterA,
      })
      .expect(403);

    await request(server)
      .post("/api/v1/partners/provision")
      .auth(token(adminId, "super_admin"), { type: "bearer" })
      .send({
        email: "customer@example.test",
        name: "Khách trùng email",
        centerId: partnerCenterA,
      })
      .expect(409);

    const createdRes = await request(server)
      .post("/api/v1/partners/provision")
      .auth(token(adminId, "super_admin"), { type: "bearer" })
      .send({
        email: "newpartner@example.test",
        name: "Chủ sân Mới",
        phone: "0901234567",
        centerId: partnerCenterA,
      })
      .expect(201);
    expect(createdRes.body.created).toBe(true);
    expect(typeof createdRes.body.temporaryPassword).toBe("string");
    expect(createdRes.body.temporaryPassword.length).toBeGreaterThanOrEqual(10);
    expect(createdRes.body.user.role).toBe("center_manager");
    expect(createdRes.body.user.mustChangePassword).toBe(true);
    expect(invalidated).toHaveBeenCalledWith(partnerUserId);

    const linkedRes = await request(server)
      .post("/api/v1/partners/provision")
      .auth(token(adminId, "super_admin"), { type: "bearer" })
      .send({
        email: "existing-partner@example.test",
        name: "Chủ sân Cũ",
        centerId: partnerCenterB,
      })
      .expect(200);
    expect(linkedRes.body.created).toBe(false);
    expect(linkedRes.body.temporaryPassword).toBeNull();
    expect(linkedRes.body.user.managedCenterIds).toContain(partnerCenterB);
  });
});
