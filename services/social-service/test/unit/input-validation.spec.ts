import { ArgumentsHost } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { describe, expect, it, vi } from "vitest";
import { ApiExceptionFilter } from "../../src/common/http/api-exception.filter";
import { Telemetry } from "../../src/common/observability/telemetry";
import { UserSearchQueryDto } from "../../src/directory/directory.controller";
import { FriendshipRequestDto } from "../../src/friendship/friendship.dto";
import { parseClientEvent } from "../../src/gateway/socket-payloads";
import { MessageCreateDto } from "../../src/message/message.dto";

function check<T extends object>(cls: new () => T, plain: Record<string, unknown>) {
  const instance = plainToInstance(cls, plain);
  return { instance, errors: validateSync(instance, { whitelist: true, forbidNonWhitelisted: true }) };
}

const conversationId = "a1104000-0000-4000-8000-000000000005";

describe("GET /users/search q", () => {
  it.each(["..", "!!", "@@", "\0\0", " . ", "a.", "-_", "\u0007a\u0007", "%%%%"])("rejects %j: fewer than 2 letters/digits", (q) => {
    expect(check(UserSearchQueryDto, { q }).errors).not.toHaveLength(0);
  });

  it.each([
    ["an", "an"],
    ["  Nguyễn ", "Nguyễn"],
    ["a1", "a1"],
    ["An\u0000h", "Anh"],
    ["李明", "李明"],
  ])("accepts %j as %j (control characters removed, trimmed)", (q, expected) => {
    const { instance, errors } = check(UserSearchQueryDto, { q });
    expect(errors).toHaveLength(0);
    expect(instance.q).toBe(expected);
  });
});

describe("POST /friendships targetUserId", () => {
  const id = "5f0c7a52-1b7e-4c3a-9d2e-0a1b2c3d4e5f";

  it("accepts an Identity UUID, trimmed and lower-cased", () => {
    const { instance, errors } = check(FriendshipRequestDto, { targetUserId: `  ${id.toUpperCase()} ` });
    expect(errors).toHaveLength(0);
    expect(instance.targetUserId).toBe(id);
  });

  it.each(["bob", "", "   ", "5f0c7a52-1b7e-4c3a-9d2e", 42, null])("rejects %j", (targetUserId) => {
    expect(check(FriendshipRequestDto, { targetUserId }).errors).not.toHaveLength(0);
  });
});

describe("message content: same rule on REST and socket", () => {
  const emoji = "😀"; // one code point, two UTF-16 units
  const cases: [string, string, boolean][] = [
    ["plain text", "hi", true],
    ["text with surrounding spaces (stored as sent)", "  hi  ", true],
    ["4000 emoji (8000 UTF-16 units)", emoji.repeat(4000), true],
    ["4000 ASCII", "x".repeat(4000), true],
    ["4001 ASCII", "x".repeat(4001), false],
    ["4001 emoji", emoji.repeat(4001), false],
    ["empty", "", false],
    ["spaces only", "   ", false],
    ["newlines and tabs only", "\n\t\r\n", false],
    ["NBSP / ideographic space only", " 　", false],
  ];

  it.each(cases)("REST: %s", (_name, content, ok) => {
    const { errors } = check(MessageCreateDto, { clientMessageId: "message-0001", content });
    expect(errors.length === 0).toBe(ok);
  });

  it.each(cases)("socket: %s", (_name, content, ok) => {
    const parsed = parseClientEvent("sendMessage", { conversationId, clientMessageId: "message-0001", content });
    expect(parsed !== undefined).toBe(ok);
    if (ok) expect(parsed).toMatchObject({ payload: { content } });
  });
});

describe("ApiExceptionFilter for non-Nest errors", () => {
  function render(error: unknown) {
    const res = { status: vi.fn(), json: vi.fn() };
    res.status.mockReturnValue(res);
    const host = {
      switchToHttp: () => ({ getRequest: () => ({ requestId: "req-1" }), getResponse: () => res }),
    } as unknown as ArgumentsHost;
    new ApiExceptionFilter(new Telemetry()).catch(error, host);
    return { status: res.status.mock.calls[0][0], body: res.json.mock.calls[0][0] };
  }

  it("keeps a 4xx status from body-parser (413 too large) with a stable code", () => {
    const tooLarge = Object.assign(new Error("request entity too large"), {
      status: 413,
      statusCode: 413,
      expose: true,
      type: "entity.too.large",
    });
    expect(render(tooLarge)).toEqual({
      status: 413,
      body: { code: "PAYLOAD_TOO_LARGE", message: expect.any(String), requestId: "req-1" },
    });
  });

  it("maps a malformed JSON body to 400 VALIDATION_FAILED", () => {
    const parse = Object.assign(new SyntaxError("Unexpected token"), { status: 400, statusCode: 400, type: "entity.parse.failed" });
    expect(render(parse)).toMatchObject({ status: 400, body: { code: "VALIDATION_FAILED" } });
  });

  it("still hides 5xx and unknown errors as 500 INTERNAL_ERROR", () => {
    expect(render(new Error("boom"))).toMatchObject({ status: 500, body: { code: "INTERNAL_ERROR" } });
    expect(render(Object.assign(new Error("x"), { status: 502 }))).toMatchObject({ status: 500 });
    expect(render(Object.assign(new Error("x"), { status: "413" }))).toMatchObject({ status: 500 });
  });
});
