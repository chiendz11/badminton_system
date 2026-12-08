import "reflect-metadata";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { describe, expect, it, vi } from "vitest";
import { Telemetry } from "../../src/common/telemetry";
import { DeleteNotificationsQuery } from "../../src/notification/notification.dto";
import { DELETE_BATCH, NotificationsService } from "../../src/notification/notifications.service";
import { NotificationRealtime } from "../../src/realtime/notification-realtime";

const ID = "a1104000-0000-4000-8000-000000000001";
const USER = "user-1";

type Row = { _id: string; isRead: boolean; priority: "NORMAL" | "HIGH" | "URGENT" };

/** Minimal chainable stand-in for the Mongoose calls the service makes. */
function fakeModel(options: { row?: Row | null; modified?: number; pages?: string[][] }) {
  const pages = [...(options.pages ?? [])];
  const chain = (value: unknown) => {
    const query = { select: () => query, limit: () => query, lean: async () => value };
    return query;
  };
  return {
    findOne: vi.fn(() => chain(options.row ?? null)),
    find: vi.fn(() => chain((pages.shift() ?? []).map((_id) => ({ _id })))),
    updateOne: vi.fn(async () => ({ modifiedCount: options.modified ?? 1 })),
    updateMany: vi.fn(async (filter: { _id: { $in: string[] } }) => ({ modifiedCount: filter._id.$in.length })),
  };
}

function service(model: ReturnType<typeof fakeModel>) {
  const realtime = new NotificationRealtime({} as never, new Telemetry());
  const notifyDeleted = vi.spyOn(realtime, "notifyDeleted").mockResolvedValue();
  return { svc: new NotificationsService(model as never, realtime), notifyDeleted };
}

describe("DELETE /notifications/{id}", () => {
  it("soft-deletes the actor's own row and pushes notification.deleted", async () => {
    const model = fakeModel({ row: { _id: ID, isRead: false, priority: "NORMAL" } });
    const { svc, notifyDeleted } = service(model);
    await svc.remove(USER, ID);
    expect(model.findOne).toHaveBeenCalledWith({ _id: ID, recipientUserId: USER, channel: "IN_APP", deletedAt: null });
    const [filter, update] = model.updateOne.mock.calls[0] as unknown as [Record<string, unknown>, { $set: { deletedAt: Date } }];
    expect(filter).toMatchObject({ _id: ID, recipientUserId: USER, deletedAt: null });
    expect(update.$set.deletedAt).toBeInstanceOf(Date);
    expect(notifyDeleted).toHaveBeenCalledWith(USER, [ID]);
  });

  it("answers 404 for a row the actor cannot see (someone else's, unknown or already deleted)", async () => {
    const { svc, notifyDeleted } = service(fakeModel({ row: null }));
    await expect(svc.remove(USER, ID)).rejects.toBeInstanceOf(NotFoundException);
    expect(notifyDeleted).not.toHaveBeenCalled();
  });

  it("answers 404 when a concurrent delete won the race", async () => {
    const { svc, notifyDeleted } = service(fakeModel({ row: { _id: ID, isRead: true, priority: "NORMAL" }, modified: 0 }));
    await expect(svc.remove(USER, ID)).rejects.toBeInstanceOf(NotFoundException);
    expect(notifyDeleted).not.toHaveBeenCalled();
  });

  it("refuses an unread URGENT notification with 409 URGENT_UNREAD, but deletes it once read", async () => {
    const unread = fakeModel({ row: { _id: ID, isRead: false, priority: "URGENT" } });
    const first = service(unread);
    const error = await first.svc.remove(USER, ID).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({ code: "URGENT_UNREAD" });
    expect(unread.updateOne).not.toHaveBeenCalled();

    const read = fakeModel({ row: { _id: ID, isRead: true, priority: "URGENT" } });
    await service(read).svc.remove(USER, ID);
    expect(read.updateOne).toHaveBeenCalledTimes(1);
  });

  it("rejects a non-UUID id with 400", async () => {
    await expect(service(fakeModel({})).svc.remove(USER, "nope")).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe("DELETE /notifications?read=true", () => {
  it("deletes read rows page by page and pushes one notification.deleted per page", async () => {
    const full = Array.from({ length: DELETE_BATCH }, (_, i) => `id-${i}`);
    const model = fakeModel({ pages: [full, ["last-1", "last-2"]] });
    const { svc, notifyDeleted } = service(model);
    expect(await svc.removeRead(USER)).toEqual({ deletedCount: DELETE_BATCH + 2 });
    expect(model.find).toHaveBeenCalledWith({ recipientUserId: USER, channel: "IN_APP", deletedAt: null, isRead: true });
    expect(notifyDeleted.mock.calls.map(([, ids]) => ids.length)).toEqual([DELETE_BATCH, 2]);
  });

  it("is a no-op with nothing read", async () => {
    const { svc, notifyDeleted } = service(fakeModel({ pages: [] }));
    expect(await svc.removeRead(USER)).toEqual({ deletedCount: 0 });
    expect(notifyDeleted).not.toHaveBeenCalled();
  });

  it("requires read=true in the query", () => {
    const errors = (query: Record<string, unknown>) =>
      validateSync(plainToInstance(DeleteNotificationsQuery, query)).length;
    expect(errors({ read: "true" })).toBe(0);
    expect(errors({})).toBeGreaterThan(0);
    expect(errors({ read: "false" })).toBeGreaterThan(0);
    expect(errors({ read: "yes" })).toBeGreaterThan(0);
  });
});

describe("NotificationRealtime.notifyDeleted", () => {
  it("emits notification.deleted then notification.read-state to the user's room only when online", async () => {
    const telemetry = new Telemetry();
    const realtime = new NotificationRealtime({} as never, telemetry);
    vi.spyOn(realtime, "counts").mockResolvedValue({ unreadCount: 1, urgentUnreadCount: 0 });
    const emitted: Array<[string, string, unknown]> = [];
    const namespace = {
      adapter: { rooms: new Map([["user:user-1", new Set(["s1"])]]) },
      to: (room: string) => ({ emit: (event: string, payload: unknown) => emitted.push([room, event, payload]) }),
    };
    realtime.attach(namespace as never);
    await realtime.notifyDeleted(USER, [ID]);
    await realtime.notifyDeleted("offline-user", [ID]);
    await realtime.notifyDeleted(USER, []);
    expect(emitted).toEqual([
      ["user:user-1", "notification.deleted", { ids: [ID] }],
      ["user:user-1", "notification.read-state", { unreadCount: 1, urgentUnreadCount: 0 }],
    ]);
  });
});
