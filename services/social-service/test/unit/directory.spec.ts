import { describe, expect, it, vi } from "vitest";
import { validateEnvironment } from "../../src/common/config/environment";
import { Telemetry } from "../../src/common/observability/telemetry";
import { DirectoryService, friendStatusOf } from "../../src/directory/directory.service";
import { DirectoryUnavailableError, DisabledUserDirectory, type UserDirectory } from "../../src/directory/user-directory";
import { DomainEventsConsumer, CONSUMED_EVENT_TYPES } from "../../src/events/domain-events.consumer";
import { parseIdentityUserUpdated } from "../../src/events/envelope";
import { IdentityEventsConsumer } from "../../src/events/identity-events.consumer";
import { pairKey, type FriendshipDoc } from "../../src/persistence/schemas";

const ME = "me";
const F = (n: number) => `f0000000-0000-4000-8000-00000000000${n}`;
const friendship = (id: string, requester: string, target: string, status: FriendshipDoc["status"]): FriendshipDoc => ({
  id,
  requesterUserId: requester,
  targetUserId: target,
  pairKey: pairKey(requester, target),
  status,
  createdAt: new Date(),
  updatedAt: new Date(),
});

function fakeDirectory(overrides: Partial<UserDirectory> = {}): UserDirectory & Record<string, ReturnType<typeof vi.fn>> {
  return {
    enabled: true,
    ensureIndex: vi.fn(async () => undefined),
    upsertSelf: vi.fn(async () => undefined),
    applyIdentityUpdate: vi.fn(async () => undefined),
    search: vi.fn(async () => []),
    ...overrides,
  } as never;
}

function friendshipsModel(rows: FriendshipDoc[]) {
  const find = vi.fn((filter: { pairKey: { $in: string[] } }) => ({
    lean: async () => rows.filter((row) => filter.pairKey.$in.includes(row.pairKey)),
  }));
  return { find };
}

describe("friendStatusOf", () => {
  it("maps the caller's relationship to NONE/FRIENDS/REQUESTED/INCOMING", () => {
    expect(friendStatusOf(ME, undefined)).toEqual({ friendStatus: "NONE" });
    expect(friendStatusOf(ME, friendship(F(1), ME, "b", "ACCEPTED"))).toEqual({ friendStatus: "FRIENDS", friendshipId: F(1) });
    expect(friendStatusOf(ME, friendship(F(2), "b", ME, "ACCEPTED"))).toEqual({ friendStatus: "FRIENDS", friendshipId: F(2) });
    expect(friendStatusOf(ME, friendship(F(3), ME, "b", "PENDING"))).toEqual({ friendStatus: "REQUESTED", friendshipId: F(3) });
    expect(friendStatusOf(ME, friendship(F(4), "b", ME, "PENDING"))).toEqual({ friendStatus: "INCOMING", friendshipId: F(4) });
  });

  it("hides REJECTED and BLOCKED pairs", () => {
    expect(friendStatusOf(ME, friendship(F(5), ME, "b", "REJECTED"))).toBeNull();
    expect(friendStatusOf(ME, friendship(F(6), "b", ME, "BLOCKED"))).toBeNull();
  });
});

describe("DirectoryService", () => {
  const hits = ["none", "friend", "requested", "incoming", "blocked"].map((userId) => ({ userId, displayName: userId.toUpperCase() }));
  const rows = [
    friendship(F(1), ME, "friend", "ACCEPTED"),
    friendship(F(2), ME, "requested", "PENDING"),
    friendship(F(3), "incoming", ME, "PENDING"),
    friendship(F(4), "blocked", ME, "BLOCKED"),
    friendship(F(5), "someone", "else", "ACCEPTED"),
  ];

  it("searches the adapter without the caller and joins friendStatus from Mongo", async () => {
    const directory = fakeDirectory({ search: vi.fn(async () => hits) });
    const model = friendshipsModel(rows);
    const service = new DirectoryService(directory, model as never, new Telemetry());
    const result = await service.search(ME, "ab", 10);
    expect(directory.search).toHaveBeenCalledWith("ab", { excludeUserId: ME, limit: 10 });
    expect(model.find).toHaveBeenCalledTimes(1);
    expect(result.items).toEqual([
      { userId: "none", displayName: "NONE", friendStatus: "NONE" },
      { userId: "friend", displayName: "FRIEND", friendStatus: "FRIENDS", friendshipId: F(1) },
      { userId: "requested", displayName: "REQUESTED", friendStatus: "REQUESTED", friendshipId: F(2) },
      { userId: "incoming", displayName: "INCOMING", friendStatus: "INCOMING", friendshipId: F(3) },
    ]);
  });

  it("skips Mongo when nothing matches", async () => {
    const model = friendshipsModel(rows);
    const service = new DirectoryService(fakeDirectory(), model as never, new Telemetry());
    await expect(service.search(ME, "zz", 5)).resolves.toEqual({ items: [] });
    expect(model.find).not.toHaveBeenCalled();
  });

  it("turns an unavailable directory into 503 DIRECTORY_UNAVAILABLE", async () => {
    const directory = fakeDirectory({
      search: vi.fn(async () => {
        throw new DirectoryUnavailableError(new Error("ECONNREFUSED"));
      }),
      upsertSelf: vi.fn(async () => {
        throw new DirectoryUnavailableError();
      }),
    });
    const service = new DirectoryService(directory, friendshipsModel([]) as never, new Telemetry());
    await expect(service.search(ME, "ab", 10)).rejects.toMatchObject({ code: "DIRECTORY_UNAVAILABLE", status: 503 });
    await expect(
      service.upsertSelf({ userId: ME, role: "user", name: "Tôi", expiresAt: 0 }),
    ).rejects.toMatchObject({ code: "DIRECTORY_UNAVAILABLE" });
    const disabled = new DirectoryService(new DisabledUserDirectory(), friendshipsModel([]) as never, new Telemetry());
    await expect(disabled.search(ME, "ab", 10)).rejects.toMatchObject({ code: "DIRECTORY_UNAVAILABLE" });
  });

  it("indexes the caller from token claims only", async () => {
    const directory = fakeDirectory();
    const service = new DirectoryService(directory, friendshipsModel([]) as never, new Telemetry());
    await service.upsertSelf({ userId: ME, role: "center_manager", name: "  Nguyễn Văn An  ", expiresAt: 0 });
    expect(directory.upsertSelf).toHaveBeenCalledWith({ userId: ME, displayName: "Nguyễn Văn An", role: "center_manager" });
  });
});

const userUpdated = {
  id: "e0000000-0000-4000-8000-000000000009",
  type: "identity.user-updated.v1",
  aggregateId: "a0000000-0000-4000-8000-000000000001",
  createdAt: "2026-12-07T10:00:00Z",
  schemaVersion: 1,
  producer: "identity-service",
  correlationId: "req-9",
  payload: { userId: "a0000000-0000-4000-8000-000000000001", isActive: false, role: "user", version: 3 },
};

describe("identity.user-updated.v1", () => {
  it("parses the contract envelope", () => {
    expect(parseIdentityUserUpdated(userUpdated)).toEqual({
      id: userUpdated.id,
      type: userUpdated.type,
      userId: userUpdated.payload.userId,
      isActive: false,
      role: "user",
      version: 3,
    });
  });

  it.each([
    ["wrong producer", { ...userUpdated, producer: "booking-core" }],
    ["a name in the payload", { ...userUpdated, payload: { ...userUpdated.payload, name: "X" } }],
    ["unknown role", { ...userUpdated, payload: { ...userUpdated.payload, role: "root" } }],
    ["version 0", { ...userUpdated, payload: { ...userUpdated.payload, version: 0 } }],
    ["string isActive", { ...userUpdated, payload: { ...userUpdated.payload, isActive: "false" } }],
    ["missing correlationId", { ...userUpdated, correlationId: "" }],
  ])("rejects %s", (_name, value) => {
    expect(parseIdentityUserUpdated(value)).toBeUndefined();
  });

  function setup(seen = false, directory = fakeDirectory()) {
    const inbox = { exists: vi.fn(async () => (seen ? { _id: 1 } : null)), create: vi.fn(async () => ({})) };
    return { consumer: new IdentityEventsConsumer(inbox as never, directory, new Telemetry()), inbox, directory };
  }
  const message = (value: unknown) => ({ body: Buffer.from(JSON.stringify(value)) });

  it("applies the change to the directory, then records the inbox row", async () => {
    const { consumer, inbox, directory } = setup();
    await expect(consumer.handle(message(userUpdated))).resolves.toBe("processed");
    expect(directory.applyIdentityUpdate).toHaveBeenCalledWith({
      userId: userUpdated.payload.userId,
      role: "user",
      isActive: false,
      version: 3,
    });
    expect(inbox.create).toHaveBeenCalledWith(
      expect.objectContaining({ consumer: "social-service.user-directory", eventId: userUpdated.id }),
    );
  });

  it("dedupes through the inbox and drops malformed envelopes", async () => {
    const duplicate = setup(true);
    await expect(duplicate.consumer.handle(message(userUpdated))).resolves.toBe("duplicate");
    expect(duplicate.directory.applyIdentityUpdate).not.toHaveBeenCalled();
    const malformed = setup();
    await expect(malformed.consumer.handle(message({ ...userUpdated, schemaVersion: 2 }))).resolves.toBe("rejected");
    expect(malformed.directory.applyIdentityUpdate).not.toHaveBeenCalled();
  });

  it("rejects (nack) while Meilisearch is down so the broker redelivers, without an inbox row", async () => {
    const { consumer, inbox } = setup(
      false,
      fakeDirectory({
        applyIdentityUpdate: vi.fn(async () => {
          throw new DirectoryUnavailableError();
        }),
      }),
    );
    await expect(consumer.handle(message(userUpdated))).rejects.toBeInstanceOf(DirectoryUnavailableError);
    expect(inbox.create).not.toHaveBeenCalled();
  });

  it("acks and skips when no directory is configured", async () => {
    const inbox = { exists: vi.fn(), create: vi.fn() };
    const consumer = new IdentityEventsConsumer(inbox as never, new DisabledUserDirectory(), new Telemetry());
    await expect(consumer.handle(message(userUpdated))).resolves.toBe("skipped");
    expect(inbox.create).not.toHaveBeenCalled();
  });
});

describe("DomainEventsConsumer", () => {
  it("binds booking pass and identity routing keys and dispatches by type", async () => {
    const subscriber = { start: vi.fn(async () => undefined) };
    const pass = { handle: vi.fn(async () => "processed") };
    const identity = { handle: vi.fn(async () => "processed") };
    const consumer = new DomainEventsConsumer(subscriber, pass as never, identity as never);
    await consumer.onApplicationBootstrap();
    expect(subscriber.start).toHaveBeenCalledWith(
      ["booking.pass-transferred.v1", "booking.pass-closed.v1", "identity.user-updated.v1"],
      expect.any(Function),
    );
    expect([...CONSUMED_EVENT_TYPES]).toContain("identity.user-updated.v1");
    await consumer.handle({ body: Buffer.from(JSON.stringify(userUpdated)) });
    await consumer.handle({ body: Buffer.from(JSON.stringify({ ...userUpdated, type: "booking.pass-closed.v1" })) });
    await consumer.handle({ body: Buffer.from("{oops") });
    expect(identity.handle).toHaveBeenCalledTimes(1);
    expect(pass.handle).toHaveBeenCalledTimes(2);
  });
});

describe("Meilisearch environment", () => {
  const base = { MONGODB_URI: "mongodb://x/y", SOCKET_ALLOWED_ORIGINS: "http://localhost:5173" };
  it("rejects credentials in MEILI_URL and odd index names", () => {
    expect(() => validateEnvironment({ ...base, MEILI_URL: "http://u:p@meili:7700" })).toThrow(/MEILI_URL/);
    expect(() => validateEnvironment({ ...base, MEILI_URL: "http://meili:7700", MEILI_USERS_INDEX: "a b" })).toThrow(
      /MEILI_USERS_INDEX/,
    );
    expect(() => validateEnvironment({ ...base, MEILI_URL: "http://meili:7700" })).not.toThrow();
  });
});
