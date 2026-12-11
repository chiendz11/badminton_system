import { describe, expect, it, vi } from "vitest";
import { BookingCoreUnavailable, type SocialSessionChatView } from "../../src/clients/booking-core.client";
import { Telemetry } from "../../src/common/observability/telemetry";
import { ConversationService, toConversationView } from "../../src/conversation/conversation.service";
import type { ConversationDoc } from "../../src/persistence/schemas";
import { expectValid, socialValidator } from "../support/contracts";

const SESSION_ID = "d0000000-0000-4000-8000-000000000012";
const lean = <T>(value: T) => ({ lean: async () => value });

function setup(
  session: SocialSessionChatView | null | Error,
  existing: ConversationDoc | null = null,
) {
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
  const client = {
    getPassPost: vi.fn(async () => null),
    getSocialSession: vi.fn(async () => {
      if (session instanceof Error) throw session;
      return session;
    }),
  };
  const friendships = { areFriends: vi.fn(async () => true), setPrivateWritable: vi.fn(async () => undefined) };
  const realtime = { newMessage: vi.fn(), readReceipt: vi.fn(), conversationUpdated: vi.fn() };
  const names = { lookup: vi.fn(async () => new Map([["host-1", "Tuấn Host"], ["p-1", "Minh"]])) };

  const messages = {
    aggregate: vi.fn(async () => []),
  };
  const cursors = {
    find: vi.fn(() => lean([])),
  };

  const service = new ConversationService(
    model as never,
    messages as never,
    cursors as never,
    names as never,
    friendships as never,
    client,
    realtime,
    new Telemetry(),
  );

  return { service, model, client, realtime, created };
}

describe("Flow 12: SOCIAL_SESSION group chat rooms", () => {
  it("opens a multi-member group room for valid participants and validates against OpenAPI schema", async () => {
    const { service, created } = setup({
      id: SESSION_ID,
      title: "Kèo giao lưu Cầu Giấy T6",
      hostUserId: "host-1",
      status: "OPEN",
      memberUserIds: ["host-1", "p-1", "p-2"],
    });

    const room = await service.openSocialSession("p-1", SESSION_ID);
    expect(room.type).toBe("SOCIAL_SESSION");
    expect(room.participants).toEqual(["host-1", "p-1", "p-2"]);
    expect(room.title).toBe("Kèo giao lưu Cầu Giấy T6");
    expect(created[0].writeAllowed).toBe(true);

    const presented = await service.present("p-1", [room]);
    expectValid(socialValidator("Conversation"), presented[0]);
    expect(toConversationView(room).title).toBe("Kèo giao lưu Cầu Giấy T6");
  });

  it("rejects non-members with CONVERSATION_FORBIDDEN and fails closed when Core is unavailable", async () => {
    const { service } = setup({
      id: SESSION_ID,
      title: "Kèo giao lưu",
      hostUserId: "host-1",
      status: "OPEN",
      memberUserIds: ["host-1", "p-1"],
    });
    await expect(service.openSocialSession("outsider", SESSION_ID)).rejects.toMatchObject({
      code: "CONVERSATION_FORBIDDEN",
    });

    const { service: downService } = setup(new BookingCoreUnavailable("timeout"));
    await expect(downService.openSocialSession("p-1", SESSION_ID)).rejects.toMatchObject({
      code: "BOOKING_CORE_UNAVAILABLE",
    });
  });

  it("locks group chat to read-only once SocialSession becomes COMPLETED or CANCELLED", async () => {
    const existing: ConversationDoc = {
      id: "c0000000-0000-4000-8000-000000000099",
      type: "SOCIAL_SESSION",
      contextId: SESSION_ID,
      title: "Kèo cũ",
      participants: ["host-1", "p-1"],
      pairKey: `session:${SESSION_ID}`,
      sellerUserId: "host-1",
      buyerUserId: null,
      writeAllowed: true,
      postStatus: null,
      postStatusCheckedAt: new Date(0),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const { service, realtime, model } = setup({
      id: SESSION_ID,
      title: "Kèo cũ",
      hostUserId: "host-1",
      status: "COMPLETED",
      memberUserIds: ["host-1", "p-1"],
    });

    await expect(service.ensureWritable(existing)).rejects.toMatchObject({
      code: "CONVERSATION_READ_ONLY",
    });
    expect(model.updateOne).toHaveBeenCalled();
    expect(realtime.conversationUpdated).toHaveBeenCalledWith({
      id: existing.id,
      participants: existing.participants,
      writeAllowed: false,
    });
  });
});
