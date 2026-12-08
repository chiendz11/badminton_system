import "reflect-metadata";
import { NotFoundException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { describe, expect, it, vi } from "vitest";
import { ApiExceptionFilter } from "../../src/common/http/api-exception.filter";
import { Telemetry } from "../../src/common/telemetry";
import { BroadcastNotificationRequest, UrgentNotificationRequest } from "../../src/notification/notification.dto";
import { NotificationsService } from "../../src/notification/notifications.service";
import { NotificationRealtime } from "../../src/realtime/notification-realtime";

const ID = "a1104000-0000-4000-8000-0000000000ab";
const USER = "user-1";

function fakeModel(row: { _id: string; isRead: boolean; priority: string } | null) {
  const chain = (value: unknown) => {
    const query = { select: () => query, limit: () => query, lean: async () => value };
    return query;
  };
  return {
    findOne: vi.fn(() => chain(row)),
    updateOne: vi.fn(async () => ({ modifiedCount: 1 })),
    updateMany: vi.fn(async () => ({ modifiedCount: 2 })),
  };
}

function service(model: ReturnType<typeof fakeModel>) {
  const realtime = new NotificationRealtime({} as never, new Telemetry());
  const notifyReadState = vi.spyOn(realtime, "notifyReadState").mockResolvedValue();
  const notifyDeleted = vi.spyOn(realtime, "notifyDeleted").mockResolvedValue();
  return { svc: new NotificationsService(model as never, realtime), notifyReadState, notifyDeleted };
}

describe("campaign bodies", () => {
  const errors = (cls: new () => object, body: Record<string, unknown>) =>
    validateSync(plainToInstance(cls, body)).map((e) => e.property);
  const urgent = { centerId: "a1104000-0000-4000-8000-000000000020", date: "2026-12-09", title: "Mất điện", message: "Sân 2 tạm dừng" };

  it("rejects a title or message made only of whitespace", () => {
    expect(errors(UrgentNotificationRequest, urgent)).toEqual([]);
    expect(errors(UrgentNotificationRequest, { ...urgent, title: "   " })).toEqual(["title"]);
    expect(errors(UrgentNotificationRequest, { ...urgent, message: "\n\t " })).toEqual(["message"]);
    expect(errors(BroadcastNotificationRequest, { title: " ", message: "x" })).toEqual(["title"]);
    expect(errors(BroadcastNotificationRequest, { title: "x", message: "    " })).toEqual(["message"]);
  });

  it("trims title and message and applies the length limits to the trimmed text", () => {
    const body = plainToInstance(BroadcastNotificationRequest, { title: `  ${"a".repeat(200)}  `, message: " Nội dung " });
    expect(validateSync(body)).toEqual([]);
    expect(body.title).toBe("a".repeat(200));
    expect(body.message).toBe("Nội dung");
    expect(errors(BroadcastNotificationRequest, { title: "a".repeat(201), message: "x" })).toEqual(["title"]);
  });

  it("lower-cases center and court ids", () => {
    const body = plainToInstance(UrgentNotificationRequest, {
      ...urgent,
      centerId: urgent.centerId.toUpperCase(),
      courtIds: ["A1104000-0000-4000-8000-0000000000CC"],
    });
    expect(validateSync(body)).toEqual([]);
    expect(body.centerId).toBe(urgent.centerId);
    expect(body.courtIds).toEqual(["a1104000-0000-4000-8000-0000000000cc"]);
  });
});

describe("notification ids in the path", () => {
  it("finds, reads and deletes a notification addressed by an upper-case UUID", async () => {
    const read = fakeModel({ _id: ID, isRead: false, priority: "NORMAL" });
    const reader = service(read);
    await reader.svc.markRead(USER, ID.toUpperCase());
    expect(read.findOne).toHaveBeenCalledWith(expect.objectContaining({ _id: ID }));
    expect(read.updateOne).toHaveBeenCalledWith(expect.objectContaining({ _id: ID }), expect.anything());

    const removed = fakeModel({ _id: ID, isRead: true, priority: "NORMAL" });
    const remover = service(removed);
    await remover.svc.remove(USER, ID.toUpperCase());
    expect(removed.findOne).toHaveBeenCalledWith(expect.objectContaining({ _id: ID }));
    expect(remover.notifyDeleted).toHaveBeenCalledWith(USER, [ID]);
  });

  it("still answers 404 for an unknown id", async () => {
    await expect(service(fakeModel(null)).svc.markRead(USER, ID.toUpperCase())).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe("notification.read-state says what changed", () => {
  it("names the notification read by PUT /{id}/read, and all=true after read-all", async () => {
    const one = service(fakeModel({ _id: ID, isRead: false, priority: "URGENT" }));
    await one.svc.markRead(USER, ID);
    expect(one.notifyReadState).toHaveBeenCalledWith(USER, { notificationIds: [ID] });

    const all = service(fakeModel(null));
    await all.svc.markAllRead(USER);
    expect(all.notifyReadState).toHaveBeenCalledWith(USER, { all: true });
  });

  it("emits the change next to the totals", async () => {
    const realtime = new NotificationRealtime({} as never, new Telemetry());
    vi.spyOn(realtime, "counts").mockResolvedValue({ unreadCount: 1, urgentUnreadCount: 0 });
    const emitted: unknown[] = [];
    realtime.attach({
      adapter: { rooms: new Map([["user:user-1", new Set(["s1"])]]) },
      to: () => ({ emit: (_event: string, payload: unknown) => emitted.push(payload) }),
    } as never);
    await realtime.notifyReadState(USER, { notificationIds: [ID] });
    await realtime.notifyReadState(USER, { all: true });
    await realtime.notifyReadState(USER);
    expect(emitted).toEqual([
      { unreadCount: 1, urgentUnreadCount: 0, notificationIds: [ID] },
      { unreadCount: 1, urgentUnreadCount: 0, all: true },
      { unreadCount: 1, urgentUnreadCount: 0 },
    ]);
  });
});

describe("ApiExceptionFilter", () => {
  function run(error: unknown) {
    const res = { status: vi.fn(), json: vi.fn() };
    res.status.mockReturnValue(res);
    const host = {
      switchToHttp: () => ({ getRequest: () => ({ requestId: "r-1" }), getResponse: () => res }),
    };
    new ApiExceptionFilter(new Telemetry()).catch(error, host as never);
    return { status: res.status.mock.calls[0][0], body: res.json.mock.calls[0][0] };
  }

  it("keeps the 4xx status of body-parser errors instead of answering 500", () => {
    const tooLarge = Object.assign(new Error("request entity too large"), {
      status: 413,
      statusCode: 413,
      expose: true,
      type: "entity.too.large",
    });
    expect(run(tooLarge)).toEqual({
      status: 413,
      body: { code: "PAYLOAD_TOO_LARGE", message: "Dữ liệu gửi lên quá lớn", requestId: "r-1" },
    });
    const malformed = Object.assign(new SyntaxError("Unexpected token"), { statusCode: 400, type: "entity.parse.failed" });
    expect(run(malformed)).toMatchObject({ status: 400, body: { code: "VALIDATION_ERROR" } });
  });

  it("still hides unknown and 5xx errors behind INTERNAL_ERROR", () => {
    expect(run(new Error("boom"))).toMatchObject({ status: 500, body: { code: "INTERNAL_ERROR" } });
    expect(run(Object.assign(new Error("x"), { status: 502 }))).toMatchObject({ status: 500 });
  });
});
