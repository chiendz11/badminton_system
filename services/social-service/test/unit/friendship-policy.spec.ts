import { describe, expect, it, vi } from "vitest";
import { Telemetry } from "../../src/common/observability/telemetry";
import { DisplayNameService } from "../../src/directory/display-names";
import { DirectoryUnavailableError } from "../../src/directory/user-directory";
import { FriendshipService, MAX_PENDING_SENT_REQUESTS } from "../../src/friendship/friendship.service";
import type { ConversationDoc, FriendshipDoc, FriendshipStatus } from "../../src/persistence/schemas";

const ID = "f0000000-0000-4000-8000-000000000001";
const TARGET = "5f0c7a52-1b7e-4c3a-9d2e-0a1b2c3d4e5f";
const lean = <T>(value: T) => ({ lean: async () => value });

function friendship(status: FriendshipStatus): FriendshipDoc {
  return {
    id: ID,
    requesterUserId: "an",
    targetUserId: "binh",
    pairKey: '["an","binh"]',
    status,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

const room: ConversationDoc = {
  id: "c0000000-0000-4000-8000-000000000001",
  type: "PRIVATE",
  contextId: null,
  participants: ["an", "binh"],
  pairKey: '["an","binh"]',
  sellerUserId: null,
  buyerUserId: null,
  writeAllowed: false,
  postStatus: null,
  postStatusCheckedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function setup(
  stored: FriendshipDoc | null,
  options: { roomExists?: boolean; activeUsers?: string[]; directoryDown?: boolean; pendingSent?: number } = {},
) {
  let row = stored;
  const friendships = {
    findOne: vi.fn(() => lean(row)),
    create: vi.fn(async (doc: FriendshipDoc) => {
      if (row && row.pairKey === doc.pairKey) throw Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
      row = doc;
      return { toObject: () => doc };
    }),
    countDocuments: vi.fn(async () => options.pendingSent ?? 0),
    deleteOne: vi.fn(async (filter: { id: string; status: string }) => {
      if (row && row.id === filter.id && row.status === filter.status) {
        row = null;
        return { deletedCount: 1 };
      }
      return { deletedCount: 0 };
    }),
    findOneAndUpdate: vi.fn(() => lean(row && { ...row, status: "ACCEPTED" })),
  };
  const conversations = {
    findOneAndUpdate: vi.fn((_filter: unknown, update: { $set: { writeAllowed: boolean } }) =>
      lean(options.roomExists === false ? null : { ...room, writeAllowed: update.$set.writeAllowed }),
    ),
  };
  const outbox = { record: vi.fn(async () => undefined) };
  const names = { lookup: vi.fn(async () => new Map([["an", "Nguyễn Văn An"]])) };
  const realtime = { newMessage: vi.fn(), readReceipt: vi.fn(), conversationUpdated: vi.fn() };
  const active = new Set(options.activeUsers ?? ["an", "binh", TARGET]);
  const directory = {
    isActiveUser: vi.fn(async (userId: string) => {
      if (options.directoryDown) throw new DirectoryUnavailableError("down");
      return active.has(userId);
    }),
  };
  const service = new FriendshipService(
    friendships as never,
    conversations as never,
    outbox as never,
    names as never,
    realtime,
    directory as never,
  );
  return { service, friendships, conversations, realtime, directory, outbox, current: () => row };
}

describe("decline", () => {
  it("the target declines a pending request: the row is deleted so a new request is possible", async () => {
    const { service, current } = setup(friendship("PENDING"));
    await service.decline("binh", ID);
    expect(current()).toBeNull();
  });

  it.each([
    ["the requester", "an", friendship("PENDING"), 403, "FRIENDSHIP_DECLINE_FORBIDDEN"],
    ["a stranger", "mallory", friendship("PENDING"), 404, "FRIENDSHIP_NOT_FOUND"],
    ["an unknown id", "binh", null, 404, "FRIENDSHIP_NOT_FOUND"],
    ["an accepted friendship", "binh", friendship("ACCEPTED"), 409, "FRIENDSHIP_NOT_PENDING"],
  ])("refuses %s", async (_name, actor, stored, status, code) => {
    const { service, friendships } = setup(stored);
    const error = await service.decline(actor, ID).catch((e) => e);
    expect(error.getStatus()).toBe(status);
    expect(error.code).toBe(code);
    expect(friendships.deleteOne).not.toHaveBeenCalled();
  });
});

describe("decline racing with the requester's cancel", () => {
  it("answers 404 when the request was withdrawn between read and delete", async () => {
    const { service, friendships } = setup(friendship("PENDING"));
    friendships.findOne.mockReturnValueOnce(lean(friendship("PENDING"))).mockReturnValueOnce(lean(null));
    friendships.deleteOne.mockResolvedValueOnce({ deletedCount: 0 });
    await expect(service.decline("binh", ID)).rejects.toMatchObject({ code: "FRIENDSHIP_NOT_FOUND" });
  });
});

describe("request", () => {
  it("creates a PENDING request to an active user and records the outbox event", async () => {
    const { service, directory, outbox } = setup(null);
    const view = await service.request("an", TARGET, "req-1");
    expect(view).toMatchObject({ requesterUserId: "an", targetUserId: TARGET, status: "PENDING" });
    expect(directory.isActiveUser).toHaveBeenCalledWith(TARGET);
    expect(outbox.record).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an unknown user", { activeUsers: ["an"] }],
    ["a locked (inactive) user", { activeUsers: ["an"] }],
  ])("answers 404 USER_NOT_FOUND for %s and stores nothing", async (_name, options) => {
    const { service, friendships, outbox } = setup(null, options);
    const error = await service.request("an", TARGET, "req-1").catch((e) => e);
    expect(error.getStatus()).toBe(404);
    expect(error.code).toBe("USER_NOT_FOUND");
    expect(friendships.create).not.toHaveBeenCalled();
    expect(outbox.record).not.toHaveBeenCalled();
  });

  it("fails closed with 503 DIRECTORY_UNAVAILABLE when the directory cannot confirm the user", async () => {
    const { service, friendships } = setup(null, { directoryDown: true });
    const error = await service.request("an", TARGET, "req-1").catch((e) => e);
    expect(error.getStatus()).toBe(503);
    expect(error.code).toBe("DIRECTORY_UNAVAILABLE");
    expect(friendships.create).not.toHaveBeenCalled();
  });

  it("refuses self friendship before asking the directory", async () => {
    const { service, directory } = setup(null);
    await expect(service.request(TARGET, TARGET, "req-1")).rejects.toMatchObject({ code: "SELF_FRIENDSHIP" });
    expect(directory.isActiveUser).not.toHaveBeenCalled();
  });

  it(`caps pending requests sent by one user at ${MAX_PENDING_SENT_REQUESTS} (429 TOO_MANY_PENDING_REQUESTS)`, async () => {
    const { service, friendships } = setup(null, { pendingSent: MAX_PENDING_SENT_REQUESTS });
    const error = await service.request("an", TARGET, "req-1").catch((e) => e);
    expect(error.getStatus()).toBe(429);
    expect(error.code).toBe("TOO_MANY_PENDING_REQUESTS");
    expect(error.details).toEqual({ limit: MAX_PENDING_SENT_REQUESTS });
    expect(friendships.countDocuments).toHaveBeenCalledWith({ requesterUserId: "an", status: "PENDING" });
    expect(friendships.create).not.toHaveBeenCalled();
    const below = setup(null, { pendingSent: MAX_PENDING_SENT_REQUESTS - 1 });
    await expect(below.service.request("an", TARGET, "req-1")).resolves.toMatchObject({ status: "PENDING" });
  });

  it("repeating one's own pending request still returns it at the cap", async () => {
    const existing = { ...friendship("PENDING"), targetUserId: TARGET, pairKey: JSON.stringify(["an", TARGET].sort()) };
    const { service } = setup(existing, { pendingSent: MAX_PENDING_SENT_REQUESTS });
    await expect(service.request("an", TARGET, "req-1")).resolves.toMatchObject({ id: ID, status: "PENDING" });
  });
});

describe("remove (cancel request / unfriend)", () => {
  it("the requester withdraws a pending request without touching conversations", async () => {
    const { service, current, conversations } = setup(friendship("PENDING"));
    await service.remove("an", ID);
    expect(current()).toBeNull();
    expect(conversations.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("the target cannot cancel someone else's request (must decline)", async () => {
    const { service } = setup(friendship("PENDING"));
    await expect(service.remove("binh", ID)).rejects.toMatchObject({ code: "FRIENDSHIP_CANCEL_FORBIDDEN" });
  });

  it.each(["an", "binh"])("%s can unfriend: the PRIVATE room turns read-only and both sides are told", async (actor) => {
    const { service, current, conversations, realtime } = setup(friendship("ACCEPTED"));
    await service.remove(actor, ID);
    expect(current()).toBeNull();
    expect(conversations.findOneAndUpdate).toHaveBeenCalledWith(
      { type: "PRIVATE", contextId: null, pairKey: '["an","binh"]', writeAllowed: true },
      { $set: { writeAllowed: false } },
      { new: true },
    );
    expect(realtime.conversationUpdated).toHaveBeenCalledWith({ id: room.id, participants: ["an", "binh"], writeAllowed: false });
  });

  it("no PRIVATE room yet: nothing to lock, nothing emitted", async () => {
    const { service, realtime } = setup(friendship("ACCEPTED"), { roomExists: false });
    await service.remove("an", ID);
    expect(realtime.conversationUpdated).not.toHaveBeenCalled();
  });

  it("a stranger gets 404 and legacy REJECTED/BLOCKED rows are not removable", async () => {
    await expect(setup(friendship("ACCEPTED")).service.remove("mallory", ID)).rejects.toMatchObject({ code: "FRIENDSHIP_NOT_FOUND" });
    await expect(setup(friendship("BLOCKED")).service.remove("an", ID)).rejects.toMatchObject({ code: "FRIENDSHIP_NOT_REMOVABLE" });
  });

  it("a request accepted meanwhile is not silently deleted as a cancel", async () => {
    const { service, friendships } = setup(friendship("PENDING"));
    friendships.findOne.mockReturnValueOnce(lean(friendship("PENDING"))).mockReturnValueOnce(lean(friendship("ACCEPTED")));
    friendships.deleteOne.mockResolvedValueOnce({ deletedCount: 0 });
    await expect(service.remove("an", ID)).rejects.toMatchObject({ code: "FRIENDSHIP_STATE_CHANGED" });
  });
});

describe("accept racing with the requester's cancel", () => {
  it("answers 404 when the request was deleted between read and update, without reopening anything", async () => {
    const { service, friendships, conversations, outbox } = setup(friendship("PENDING"));
    friendships.findOne.mockReturnValueOnce(lean(friendship("PENDING"))).mockReturnValueOnce(lean(null));
    friendships.findOneAndUpdate.mockReturnValueOnce(lean(null));
    await expect(service.accept("binh", ID, "req-1")).rejects.toMatchObject({ code: "FRIENDSHIP_NOT_FOUND" });
    expect(conversations.findOneAndUpdate).not.toHaveBeenCalled();
    expect(outbox.record).not.toHaveBeenCalled();
  });

  it("only updates a PENDING row", async () => {
    const { service, friendships } = setup(friendship("PENDING"));
    await service.accept("binh", ID, "req-1");
    expect(friendships.findOneAndUpdate).toHaveBeenCalledWith(
      { id: ID, status: "PENDING" },
      expect.anything(),
      expect.anything(),
    );
  });

  it("answers 409 FRIENDSHIP_STATE_CHANGED when the row changed to something else meanwhile", async () => {
    const { service, friendships } = setup(friendship("PENDING"));
    friendships.findOne.mockReturnValueOnce(lean(friendship("PENDING"))).mockReturnValueOnce(lean(friendship("BLOCKED")));
    friendships.findOneAndUpdate.mockReturnValueOnce(lean(null));
    await expect(service.accept("binh", ID, "req-1")).rejects.toMatchObject({ code: "FRIENDSHIP_STATE_CHANGED" });
  });

  it("an accept that lost the race to another accept of the same target is still 200", async () => {
    const { service, friendships } = setup(friendship("PENDING"));
    friendships.findOne.mockReturnValueOnce(lean(friendship("PENDING"))).mockReturnValueOnce(lean(friendship("ACCEPTED")));
    friendships.findOneAndUpdate.mockReturnValueOnce(lean(null));
    await expect(service.accept("binh", ID, "req-1")).resolves.toMatchObject({ status: "ACCEPTED" });
  });
});

describe("accept reopens the PRIVATE room", () => {
  it("sets writeAllowed back to true and returns display names", async () => {
    const { service, conversations, realtime } = setup(friendship("PENDING"));
    const view = await service.accept("binh", ID, "req-1");
    expect(view).toMatchObject({ status: "ACCEPTED", requesterDisplayName: "Nguyễn Văn An", targetDisplayName: null });
    expect(conversations.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ writeAllowed: false }),
      { $set: { writeAllowed: true } },
      { new: true },
    );
    expect(realtime.conversationUpdated).toHaveBeenCalledWith(expect.objectContaining({ writeAllowed: true }));
  });
});

describe("DisplayNameService", () => {
  const directory = (displayNames: () => Promise<Map<string, string>>, enabled = true) =>
    ({ enabled, displayNames: vi.fn(displayNames) }) as never;

  it("maps found names and leaves the rest null, one batched call", async () => {
    const dir = directory(async () => new Map([["an", "Nguyễn Văn An"]]));
    const names = await new DisplayNameService(dir, new Telemetry()).lookup(["an", "binh", "an"]);
    expect([...names]).toEqual([
      ["an", "Nguyễn Văn An"],
      ["binh", null],
    ]);
    expect((dir as { displayNames: ReturnType<typeof vi.fn> }).displayNames).toHaveBeenCalledTimes(1);
  });

  it("a failing or disabled directory gives null names instead of an error", async () => {
    const failing = await new DisplayNameService(
      directory(async () => {
        throw new Error("down");
      }),
      new Telemetry(),
    ).lookup(["an"]);
    expect(failing.get("an")).toBeNull();
    const disabled = await new DisplayNameService(directory(async () => new Map(), false), new Telemetry()).lookup(["an"]);
    expect(disabled.get("an")).toBeNull();
  });

  it("a hanging directory is cut off by DISPLAY_NAME_TIMEOUT_MS", async () => {
    process.env.DISPLAY_NAME_TIMEOUT_MS = "50";
    try {
      const service = new DisplayNameService(directory(() => new Promise(() => undefined)), new Telemetry());
      const started = Date.now();
      const names = await service.lookup(["an"]);
      expect(names.get("an")).toBeNull();
      expect(Date.now() - started).toBeLessThan(1000);
    } finally {
      delete process.env.DISPLAY_NAME_TIMEOUT_MS;
    }
  });
});
