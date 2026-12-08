import { beforeEach, describe, expect, it, vi } from "vitest";
import { BookingCoreUnavailable, type PassPostView } from "../../src/clients/booking-core.client";
import { Telemetry } from "../../src/common/observability/telemetry";
import {
  ConversationService,
  PREVIEW_LENGTH,
  previewOf,
  toConversationView,
} from "../../src/conversation/conversation.service";
import type { ConversationDoc } from "../../src/persistence/schemas";

const POST = "b0000000-0000-4000-8000-000000000001";
const lean = <T>(value: T) => ({ lean: async () => value });

function passConversation(overrides: Partial<ConversationDoc> = {}): ConversationDoc {
  return {
    id: "c0000000-0000-4000-8000-000000000009",
    type: "PASS_BOOKING",
    contextId: POST,
    participants: ["buyer", "seller"],
    pairKey: '["buyer","seller"]',
    sellerUserId: "seller",
    buyerUserId: "buyer",
    writeAllowed: true,
    postStatus: "ACTIVE",
    postStatusCheckedAt: new Date(0),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function setup(post: PassPostView | null | Error, existing: ConversationDoc | null = null) {
  const created: ConversationDoc[] = [];
  const model = {
    findOne: vi.fn(() => lean(existing)),
    find: vi.fn(() => lean(existing ? [existing] : [])),
    create: vi.fn(async (doc: ConversationDoc) => {
      created.push(doc);
      return { toObject: () => doc };
    }),
    updateOne: vi.fn(async () => ({ modifiedCount: 1 })),
    updateMany: vi.fn(async () => ({ modifiedCount: 1 })),
  };
  const passPosts = {
    getPassPost: vi.fn(async () => {
      if (post instanceof Error) throw post;
      return post;
    }),
  };
  const friendships = { areFriends: vi.fn(async () => true), setPrivateWritable: vi.fn(async () => undefined) };
  const realtime = { newMessage: vi.fn(), readReceipt: vi.fn(), conversationUpdated: vi.fn() };
  const names = { lookup: vi.fn(async () => new Map()) };
  const service = new ConversationService(
    model as never,
    {} as never,
    {} as never,
    names as never,
    friendships as never,
    passPosts,
    realtime,
    new Telemetry(),
  );
  return { service, model, passPosts, friendships, realtime, created };
}

const activePost: PassPostView = {
  id: POST,
  bookingId: "d0000000-0000-4000-8000-000000000001",
  sellerUserId: "seller",
  status: "ACTIVE",
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
};

describe("PASS_BOOKING open policy", () => {
  beforeEach(() => delete process.env.PASS_STATUS_TTL_MS);

  it("derives seller from Core and the buyer from the caller", async () => {
    const { service, created } = setup(activePost);
    const conversation = await service.openPassBooking("buyer", POST);
    expect(conversation.participants).toEqual(["buyer", "seller"]);
    expect(created[0]).toMatchObject({ contextId: POST, sellerUserId: "seller", buyerUserId: "buyer" });
  });

  it("returns the existing room without calling Core (reopen after close)", async () => {
    const existing = passConversation({ writeAllowed: false, postStatus: "SOLD" });
    const { service, passPosts } = setup(new BookingCoreUnavailable("down"), existing);
    await expect(service.openPassBooking("buyer", POST)).resolves.toBe(existing);
    expect(passPosts.getPassPost).not.toHaveBeenCalled();
  });

  it.each([
    ["seller chatting with self", activePost, "seller", 400, "SELF_CONVERSATION"],
    ["post not active", { ...activePost, status: "SOLD" as const }, "buyer", 409, "PASS_POST_NOT_ACTIVE"],
    ["unknown post", null, "buyer", 404, "PASS_POST_NOT_FOUND"],
    ["Core unavailable", new BookingCoreUnavailable("timeout"), "buyer", 503, "BOOKING_CORE_UNAVAILABLE"],
  ])("rejects %s", async (_name, post, actor, status, code) => {
    const { service, created } = setup(post as PassPostView | null | Error);
    const error = await service.openPassBooking(actor, POST).catch((e) => e);
    expect(error.getStatus()).toBe(status);
    expect(error.code).toBe(code);
    expect(created).toHaveLength(0);
  });
});

describe("write gate", () => {
  it("refuses a locked PASS_BOOKING room without asking Core", async () => {
    const { service, passPosts } = setup(activePost);
    const error = await service.ensureWritable(passConversation({ writeAllowed: false })).catch((e) => e);
    expect(error.code).toBe("CONVERSATION_READ_ONLY");
    expect(passPosts.getPassPost).not.toHaveBeenCalled();
  });

  it("fails closed when the cached status is stale and Core cannot answer", async () => {
    const { service } = setup(new BookingCoreUnavailable("timeout"));
    const error = await service.ensureWritable(passConversation()).catch((e) => e);
    expect(error.getStatus()).toBe(503);
  });

  it("locks the post's rooms when Core reports it closed", async () => {
    const room = passConversation();
    const { service, model, realtime } = setup({ ...activePost, status: "CANCELLED" }, room);
    const error = await service.ensureWritable(room).catch((e) => e);
    expect(error.code).toBe("CONVERSATION_READ_ONLY");
    expect(model.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ writeAllowed: true }),
      { $set: expect.objectContaining({ writeAllowed: false, postStatus: "CANCELLED" }) },
    );
    expect(realtime.conversationUpdated).toHaveBeenCalledWith({ id: room.id, participants: room.participants, writeAllowed: false });
  });

  it("trusts a fresh ACTIVE answer without calling Core", async () => {
    const { service, passPosts } = setup(activePost);
    await service.ensureWritable(passConversation({ postStatusCheckedAt: new Date() }));
    expect(passPosts.getPassPost).not.toHaveBeenCalled();
  });

  it("PRIVATE rooms require a current friendship", async () => {
    const { service, friendships } = setup(null);
    friendships.areFriends.mockResolvedValueOnce(false);
    const error = await service
      .ensureWritable(passConversation({ type: "PRIVATE", contextId: null }))
      .catch((e) => e);
    expect(error.code).toBe("FRIENDSHIP_REQUIRED");
  });

  it("an unfriended PRIVATE room still marked writable is locked on the next send attempt", async () => {
    const { service, friendships } = setup(null);
    friendships.areFriends.mockResolvedValueOnce(false);
    const room = passConversation({ type: "PRIVATE", contextId: null, writeAllowed: true });
    await expect(service.ensureWritable(room)).rejects.toMatchObject({ code: "FRIENDSHIP_REQUIRED" });
    expect(friendships.setPrivateWritable).toHaveBeenCalledWith("buyer", "seller", false);
  });

  it("reopening a read-only PRIVATE room between friends makes it writable again", async () => {
    const locked = passConversation({ type: "PRIVATE", contextId: null, writeAllowed: false });
    const { service, friendships, model } = setup(null, locked);
    model.create.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: 11000 }));
    const room = await service.openPrivate("buyer", "seller");
    expect(room.writeAllowed).toBe(true);
    expect(friendships.setPrivateWritable).toHaveBeenCalledWith("buyer", "seller", true);
  });
});

describe("conversation view", () => {
  it("cuts the last message preview to 120 characters without splitting a character", () => {
    expect(previewOf("ngắn")).toBe("ngắn");
    const long = "ồ".repeat(200);
    const preview = previewOf(long);
    expect([...preview]).toHaveLength(PREVIEW_LENGTH);
    expect(preview.endsWith("…")).toBe(true);
  });

  it("members carry display names when known and null otherwise", () => {
    const view = toConversationView(passConversation(), {
      names: new Map([["buyer", "Nguyễn Văn Mua"]]),
      summary: { unreadCount: 2, lastMessage: null },
    });
    expect(view.members).toEqual([
      { userId: "buyer", displayName: "Nguyễn Văn Mua" },
      { userId: "seller", displayName: null },
    ]);
    expect(view.unreadCount).toBe(2);
    expect(view.lastMessage).toBeNull();
  });
});
