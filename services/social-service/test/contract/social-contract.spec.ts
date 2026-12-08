import { ArgumentsHost } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { AppError } from "../../src/common/http/app-error";
import { ApiExceptionFilter } from "../../src/common/http/api-exception.filter";
import { page } from "../../src/common/http/cursor";
import { Telemetry } from "../../src/common/observability/telemetry";
import { toConversationView } from "../../src/conversation/conversation.service";
import { DirectoryService } from "../../src/directory/directory.service";
import { buildEnvelope, parseBookingPassEvent, parseIdentityUserUpdated, SOCIAL_EVENT_TYPES } from "../../src/events/envelope";
import { toFriendshipView } from "../../src/friendship/friendship.service";
import { RealtimeHub } from "../../src/gateway/realtime";
import { parseClientEvent, type ClientEventName } from "../../src/gateway/socket-payloads";
import { isValidMessageContent } from "../../src/message/message.dto";
import { toMessageView } from "../../src/message/message.view";
import type { ConversationDoc, FriendshipDoc, MessageDoc } from "../../src/persistence/schemas";
import {
  clientEvent,
  domainEventExamples,
  expectValid,
  serverEvent,
  socketExamples,
  socialOpenApi,
  socialValidator,
  validateDomainEvent,
  validateError,
  validateSocketEvent,
} from "../support/contracts";

const ID = (n: number) => `a1104000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = new Date("2026-12-07T10:00:00Z");

const friendship: FriendshipDoc = {
  id: ID(1),
  requesterUserId: "alice",
  targetUserId: "bob",
  pairKey: '["alice","bob"]',
  status: "PENDING",
  createdAt: now,
  updatedAt: now,
};
const privateConversation: ConversationDoc = {
  id: ID(2),
  type: "PRIVATE",
  contextId: null,
  participants: ["alice", "bob"],
  pairKey: '["alice","bob"]',
  sellerUserId: null,
  buyerUserId: null,
  writeAllowed: true,
  postStatus: null,
  postStatusCheckedAt: null,
  createdAt: now,
  updatedAt: now,
};
const passConversation: ConversationDoc = {
  ...privateConversation,
  id: ID(3),
  type: "PASS_BOOKING",
  contextId: ID(4),
  sellerUserId: "bob",
  buyerUserId: "alice",
  writeAllowed: false,
  postStatus: "SOLD",
};
const message: MessageDoc = {
  id: ID(5),
  conversationId: ID(2),
  senderUserId: "alice",
  clientMessageId: "client-0001",
  content: "Mình quan tâm sân này",
  createdAt: now,
};

describe("REST responses match contracts/social/openapi.json", () => {
  it("contract server is the provider base used by the service", () => {
    expect(socialOpenApi.servers[0].url).toBe("http://social-service:3004/api/v1");
  });

  it("Friendship and FriendshipPage", () => {
    expectValid(socialValidator("Friendship"), toFriendshipView(friendship));
    const listed = page([friendship, { ...friendship, id: ID(6) }], 1, (f) => ({ at: f.createdAt, id: f.id }));
    expectValid(socialValidator("FriendshipPage"), {
      items: listed.items.map((doc) => toFriendshipView(doc)),
      nextCursor: listed.nextCursor,
    });
  });

  it("Conversation (PRIVATE omits contextId, PASS_BOOKING carries postId) and ConversationPage", () => {
    expectValid(socialValidator("Conversation"), toConversationView(privateConversation));
    expect(toConversationView(privateConversation)).not.toHaveProperty("contextId");
    expectValid(socialValidator("Conversation"), toConversationView(passConversation));
    expectValid(socialValidator("ConversationPage"), {
      items: [toConversationView(privateConversation), toConversationView(passConversation)],
      nextCursor: "abc",
    });
  });

  it("Friendship carries display names (null when unknown) and Conversation members/unread/lastMessage", () => {
    const named = toFriendshipView(friendship, new Map([["alice", "Nguyễn Thị Alice"]]));
    expect(named).toMatchObject({ requesterDisplayName: "Nguyễn Thị Alice", targetDisplayName: null });
    expectValid(socialValidator("Friendship"), named);
    const view = toConversationView(privateConversation, {
      names: new Map([["bob", "Trần Bob"]]),
      summary: { unreadCount: 3, lastMessage: { ...message, content: "x".repeat(500) } },
    });
    expectValid(socialValidator("Conversation"), view);
    expect(view.lastMessage?.body).toHaveLength(120);
    expect(view.members).toEqual([
      { userId: "alice", displayName: null },
      { userId: "bob", displayName: "Trần Bob" },
    ]);
    expectValid(socialValidator("UnreadCount"), { unreadCount: 3, conversationsWithUnread: 1 });
  });

  it("decline, remove and unread-count are implemented, authenticated and exposed through the gateway", () => {
    const decline = socialOpenApi.paths["/friendships/{friendshipId}/decline"].put;
    const remove = socialOpenApi.paths["/friendships/{friendshipId}"].delete;
    const unread = socialOpenApi.paths["/conversations/unread-count"].get;
    expect(decline["x-gateway-path"]).toBe("/api/social/friendships/{friendshipId}/decline");
    expect(remove["x-gateway-path"]).toBe("/api/social/friendships/{friendshipId}");
    expect(unread["x-gateway-path"]).toBe("/api/social/conversations/unread-count");
    for (const op of [decline, remove, unread]) {
      expect(op["x-implementation-status"]).toBe("implemented");
      expect(op.security).toEqual([{ BearerAuth: [] }]);
    }
    for (const op of [decline, remove]) {
      expect(Object.keys(op.responses)).toContain("204");
      expect(op.parameters).toContainEqual({ $ref: "#/components/parameters/IdempotencyKey" });
    }
    expect(unread.responses["200"].content["application/json"].schema).toEqual({ $ref: "#/components/schemas/UnreadCount" });
  });

  it("Message and MessagePage", () => {
    expectValid(socialValidator("Message"), toMessageView(message));
    expectValid(socialValidator("MessagePage"), { items: [toMessageView(message)], nextCursor: null });
  });

  it("UserSearchPage built by DirectoryService for every friendStatus", async () => {
    const hits = ["none", "bob", "carol", "dave"].map((userId) => ({ userId, displayName: "Nguyễn " + userId }));
    const rows = [
      { ...friendship, id: ID(11), requesterUserId: "alice", targetUserId: "bob", pairKey: '["alice","bob"]', status: "ACCEPTED" },
      { ...friendship, id: ID(12), requesterUserId: "alice", targetUserId: "carol", pairKey: '["alice","carol"]' },
      { ...friendship, id: ID(13), requesterUserId: "dave", targetUserId: "alice", pairKey: '["alice","dave"]' },
    ];
    const directory = { enabled: true, search: async () => hits } as never;
    const model = { find: () => ({ lean: async () => rows }) } as never;
    const page = await new DirectoryService(directory, model, new Telemetry()).search("alice", "ng", 10);
    expect(page.items.map((item) => item.friendStatus)).toEqual(["NONE", "FRIENDS", "REQUESTED", "INCOMING"]);
    expectValid(socialValidator("UserSearchPage"), page);
    for (const item of page.items) expectValid(socialValidator("UserSearchResult"), item);
  });

  it("directory paths are implemented, authenticated and exposed through the gateway", () => {
    const put = socialOpenApi.paths["/directory/me"].put;
    const get = socialOpenApi.paths["/users/search"].get;
    expect(put["x-gateway-path"]).toBe("/api/social/directory/me");
    expect(get["x-gateway-path"]).toBe("/api/social/users/search");
    for (const op of [put, get]) {
      expect(op["x-implementation-status"]).toBe("implemented");
      expect(op.security).toEqual([{ BearerAuth: [] }]);
      expect(op.responses["503"]).toBeDefined();
    }
    expect(put.requestBody).toBeUndefined();
    expect(Object.keys(put.responses)).toContain("204");
    const q = get.parameters.find((p: { name?: string }) => p.name === "q");
    const limit = get.parameters.find((p: { name?: string }) => p.name === "limit");
    expect(q.schema).toMatchObject({ minLength: 2, maxLength: 100 });
    expect(limit.schema).toMatchObject({ minimum: 1, maximum: 20, default: 10 });
  });

  it("friend requests name an Identity UUID and document the new refusals", () => {
    const request = socialValidator("FriendshipRequest");
    expect(request({ targetUserId: ID(9) })).toBe(true);
    expect(request({ targetUserId: "bob" })).toBe(false);
    const op = socialOpenApi.paths["/friendships"].post;
    for (const code of ["USER_NOT_FOUND", "TOO_MANY_PENDING_REQUESTS", "DIRECTORY_UNAVAILABLE"])
      expect(op.description).toContain(code);
    expect(op.responses["429"]).toBeDefined();
    expect(socialOpenApi.paths["/users/search"].get.description).toContain("letters or digits");
    expect(socialOpenApi.paths["/conversations/{conversationId}/messages"].post.responses["413"]).toBeDefined();
  });

  it("Health", () => {
    expectValid(socialValidator("Health"), { status: "live" });
    expectValid(socialValidator("Health"), { status: "ready" });
  });

  it("errors follow contracts/shared/error.schema.json", () => {
    let status = 0;
    let body: unknown;
    const res = { status: (s: number) => ((status = s), res), json: (b: unknown) => (body = b) };
    const host = {
      switchToHttp: () => ({ getRequest: () => ({ requestId: "req-12345678" }), getResponse: () => res }),
    } as unknown as ArgumentsHost;
    const filter = new ApiExceptionFilter(new Telemetry());
    filter.catch(new AppError(409, "FRIENDSHIP_EXISTS", "exists", { friendshipId: ID(1), status: "PENDING" }), host);
    expect(status).toBe(409);
    expectValid(validateError, body);
    filter.catch(new Error("boom"), host);
    expect(status).toBe(500);
    expectValid(validateError, body);
    expect(JSON.stringify(body)).not.toContain("boom");
  });
});

describe("Socket.IO payloads match contracts/sockets/social-event.schema.json", () => {
  it("published examples stay valid/invalid", () => {
    for (const sample of socketExamples.valid) expectValid(validateSocketEvent, sample);
    for (const sample of socketExamples.invalid) expect(validateSocketEvent(sample)).toBe(false);
  });

  it("client payload parser agrees with the schema on the published examples", () => {
    for (const sample of socketExamples.valid)
      expect(parseClientEvent(sample.event as ClientEventName, sample.payload)).toBeDefined();
    for (const sample of socketExamples.invalid)
      expect(parseClientEvent(sample.event as ClientEventName, sample.payload)).toBeUndefined();
    for (const [event, payload] of [
      ["joinConversation", { conversationId: ID(2) }],
      ["leaveConversation", { conversationId: ID(2) }],
      ["markRead", { conversationId: ID(2), messageId: ID(5) }],
    ] as const) {
      expectValid(validateSocketEvent, clientEvent(event, payload));
      expect(parseClientEvent(event, payload)).toBeDefined();
    }
  });

  it("sendMessage content: schema, socket parser and REST DTO agree (whitespace-only refused, code points counted)", () => {
    const cases: [string, boolean][] = [
      ["hi", true],
      ["  hi  ", true],
      ["😀".repeat(4000), true],
      ["x".repeat(4001), false],
      ["😀".repeat(4001), false],
      ["", false],
      ["   ", false],
      ["\n\t", false],
      ["\u00a0\u3000", false],
    ];
    const rest = socialValidator("MessageCreate");
    for (const [content, ok] of cases) {
      const payload = { conversationId: ID(2), clientMessageId: "message-0001", content };
      expect(validateSocketEvent(clientEvent("sendMessage", payload)), JSON.stringify(content)).toBe(ok);
      expect(parseClientEvent("sendMessage", payload) !== undefined, JSON.stringify(content)).toBe(ok);
      expect(rest({ clientMessageId: "message-0001", content }), JSON.stringify(content)).toBe(ok);
      expect(isValidMessageContent(content), JSON.stringify(content)).toBe(ok);
    }
  });

  it("server→client events emitted by the realtime hub are valid", () => {
    const emitted: { event: string; payload: unknown }[] = [];
    const namespace = { to: () => ({ emit: (event: string, payload: unknown) => emitted.push({ event, payload }) }) };
    const hub = new RealtimeHub();
    hub.attach(namespace as never);
    hub.newMessage(message, ["alice", "bob"]);
    hub.readReceipt(ID(2), ["alice", "bob"], "bob", ID(5));
    hub.conversationUpdated({ id: ID(3), participants: ["alice", "bob"], writeAllowed: false });
    expect(emitted.map((e) => e.event)).toEqual(["newMessage", "readReceipt", "conversationUpdated"]);
    for (const e of emitted) expectValid(validateSocketEvent, serverEvent(e.event, e.payload));
  });

  it("messageAck and error payload shapes", () => {
    expectValid(validateSocketEvent, serverEvent("messageAck", { messageId: ID(5), clientMessageId: "client-0001", conversationId: ID(2) }));
    expectValid(validateSocketEvent, serverEvent("error", { code: "CONVERSATION_FORBIDDEN", requestId: ID(9) }));
  });
});

describe("domain events match contracts/events/domain-event.schema.json", () => {
  it.each([
    [SOCIAL_EVENT_TYPES.messageCreated, ID(2), { conversationId: ID(2), messageId: ID(5), senderUserId: "alice", recipientUserIds: ["bob"] }],
    [SOCIAL_EVENT_TYPES.friendshipRequested, ID(1), { friendshipId: ID(1), requesterUserId: "alice", targetUserId: "bob" }],
    [SOCIAL_EVENT_TYPES.friendshipAccepted, ID(1), { friendshipId: ID(1), requesterUserId: "alice", targetUserId: "bob" }],
  ])("%s envelope produced by social-service", (type, aggregateId, payload) => {
    expectValid(validateDomainEvent, buildEnvelope({ type, aggregateId, correlationId: "req-1", payload }));
  });

  it("consumer accepts every valid booking pass example and the schema-valid shapes it builds on", () => {
    const passExamples = domainEventExamples.valid.filter((e: { type: string }) =>
      ["booking.pass-transferred.v1", "booking.pass-closed.v1"].includes(e.type),
    );
    expect(passExamples.length).toBeGreaterThan(0);
    for (const example of passExamples) expect(parseBookingPassEvent(example)).toBeDefined();
    const closed = {
      ...passExamples[0],
      type: "booking.pass-closed.v1",
      payload: { postId: ID(4), status: "CANCELLED" },
    };
    expectValid(validateDomainEvent, closed);
    expect(parseBookingPassEvent(closed)).toMatchObject({ status: "CANCELLED" });
    for (const example of domainEventExamples.invalid)
      if (String(example.type).startsWith("booking.pass-")) expect(parseBookingPassEvent(example)).toBeUndefined();
  });

  it("identity.user-updated.v1: the parser accepts exactly the schema shape Identity publishes", () => {
    const event = {
      id: ID(20),
      type: "identity.user-updated.v1",
      aggregateId: ID(21),
      createdAt: now.toISOString(),
      schemaVersion: 1,
      producer: "identity-service",
      correlationId: "req-20",
      payload: { userId: ID(21), isActive: false, role: "center_manager", version: 7 },
    };
    expectValid(validateDomainEvent, event);
    expect(parseIdentityUserUpdated(event)).toMatchObject({ userId: ID(21), isActive: false, version: 7 });
    const withName = { ...event, payload: { ...event.payload, name: "x" } };
    expect(validateDomainEvent(withName)).toBe(false);
    expect(parseIdentityUserUpdated(withName)).toBeUndefined();
  });
});
