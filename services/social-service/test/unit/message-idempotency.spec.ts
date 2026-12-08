import { describe, expect, it, vi } from "vitest";
import { AppError } from "../../src/common/http/app-error";
import { Telemetry } from "../../src/common/observability/telemetry";
import { MessageService } from "../../src/message/message.service";
import type { ConversationDoc, MessageDoc } from "../../src/persistence/schemas";

const conversation: ConversationDoc = {
  id: "c0000000-0000-4000-8000-000000000001",
  type: "PRIVATE",
  contextId: null,
  participants: ["alice", "bob"],
  pairKey: '["alice","bob"]',
  sellerUserId: null,
  buyerUserId: null,
  writeAllowed: true,
  postStatus: null,
  postStatusCheckedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const lean = <T>(value: T) => ({ lean: async () => value });

function setup(stored: MessageDoc[] = []) {
  const messages = {
    findOne: vi.fn((filter: Partial<MessageDoc>) =>
      lean(
        stored.find(
          (m) =>
            m.conversationId === filter.conversationId &&
            m.senderUserId === filter.senderUserId &&
            m.clientMessageId === filter.clientMessageId,
        ) ?? null,
      ),
    ),
    create: vi.fn(async (doc: MessageDoc) => {
      if (stored.some((m) => m.conversationId === doc.conversationId && m.senderUserId === doc.senderUserId && m.clientMessageId === doc.clientMessageId))
        throw Object.assign(new Error("dup"), { code: 11000 });
      stored.push(doc);
      return { toObject: () => doc };
    }),
  };
  const conversations = {
    requireMember: vi.fn(async (actor: string) => {
      if (!conversation.participants.includes(actor))
        throw new AppError(403, "CONVERSATION_FORBIDDEN", "forbidden");
      return conversation;
    }),
    ensureWritable: vi.fn(async () => undefined),
    touch: vi.fn(async () => undefined),
  };
  const outbox = { record: vi.fn(async (_event: { dedupeKey: string; payload: unknown }) => undefined) };
  const realtime = { newMessage: vi.fn(), readReceipt: vi.fn(), conversationUpdated: vi.fn() };
  const service = new MessageService(
    messages as never,
    {} as never,
    conversations as never,
    outbox as never,
    realtime,
    new Telemetry(),
  );
  return { service, stored, outbox, realtime, conversations };
}

describe("message idempotency", () => {
  it("persists once and replays the same id for the same clientMessageId and content", async () => {
    const { service, stored, outbox, realtime } = setup();
    const first = await service.send("alice", conversation.id, { clientMessageId: "client-0001", content: "hi" }, "req-1");
    const second = await service.send("alice", conversation.id, { clientMessageId: "client-0001", content: "hi" }, "req-2");
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.message.id).toBe(first.message.id);
    expect(stored).toHaveLength(1);
    expect(realtime.newMessage).toHaveBeenCalledTimes(1);
    // The outbox write is repeated (dedupeKey keeps it single) so a crash between writes heals on retry.
    expect(outbox.record).toHaveBeenCalledTimes(2);
    expect(outbox.record.mock.calls[0][0]).toMatchObject({
      dedupeKey: `message-created:${first.message.id}`,
      payload: { senderUserId: "alice", recipientUserIds: ["bob"] },
    });
  });

  it("rejects the same clientMessageId with different content as 409", async () => {
    const { service } = setup();
    await service.send("alice", conversation.id, { clientMessageId: "client-0001", content: "hi" }, "r");
    const error = await service
      .send("alice", conversation.id, { clientMessageId: "client-0001", content: "changed" }, "r")
      .catch((e) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe("CLIENT_MESSAGE_ID_CONFLICT");
    expect(error.getStatus()).toBe(409);
  });

  it("scopes clientMessageId per sender", async () => {
    const { service, stored } = setup();
    await service.send("alice", conversation.id, { clientMessageId: "client-0001", content: "hi" }, "r");
    await service.send("bob", conversation.id, { clientMessageId: "client-0001", content: "hello" }, "r");
    expect(stored.map((m) => m.senderUserId)).toEqual(["alice", "bob"]);
  });

  it("checks membership before reading any stored message", async () => {
    const { service, stored } = setup();
    await service.send("alice", conversation.id, { clientMessageId: "client-0001", content: "hi" }, "r");
    const error = await service
      .send("mallory", conversation.id, { clientMessageId: "client-0001", content: "hi" }, "r")
      .catch((e) => e);
    expect(error.code).toBe("CONVERSATION_FORBIDDEN");
    expect(stored).toHaveLength(1);
  });

  it("does not persist when the write gate refuses", async () => {
    const { service, stored, conversations } = setup();
    conversations.ensureWritable.mockRejectedValueOnce(new AppError(403, "CONVERSATION_READ_ONLY", "locked"));
    const error = await service
      .send("alice", conversation.id, { clientMessageId: "client-0002", content: "hi" }, "r")
      .catch((e) => e);
    expect(error.code).toBe("CONVERSATION_READ_ONLY");
    expect(stored).toHaveLength(0);
  });
});
