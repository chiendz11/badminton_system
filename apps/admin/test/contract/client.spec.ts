import { describe, it, expect, beforeEach } from "vitest";
import http from "../../src/shared/api/http.js";
import {
  getAllBookingsForAdmin,
  createFixedBookings,
  getAvailableCourts,
} from "../../src/features/booking/api/booking_service/rest/booking.api.js";
import {
  getAllCentersGQL,
  updateCenterGQL,
} from "../../src/features/centers/api/center_service/graphql/center.api.js";
import {
  deleteNotification,
  deleteReadNotifications,
  getUnreadCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  sendBroadcastNotification,
  sendUrgentNotification,
} from "../../src/shared/api/notifications.js";
const requests: any[] = [];
beforeEach(() => {
  requests.length = 0;
  http.defaults.adapter = async (config: any) => {
    requests.push(config);
    return {
      status: 200,
      statusText: "OK",
      headers: {},
      config,
      data:
        config.url === "/graphql"
          ? { data: { centers: [] } }
          : { success: true, data: [], totalPages: 1 },
    };
  };
});
describe("upstream admin API contracts", () => {
  it("keeps admin booking filters and their original response envelope", async () => {
    const filters = { centerId: "center-1", type: "monthly", page: 2 };
    expect(await getAllBookingsForAdmin(filters)).toEqual({
      success: true,
      data: [],
      totalPages: 1,
    });
    expect(requests[0].url).toBe("/api/booking/bookings");
    expect(requests[0].params).toEqual(filters);
  });
  it("preserves fixed-booking and availability payloads in hours", async () => {
    const payload = {
      userId: "user-1",
      centerId: "center-1",
      type: "fixed",
      bookings: [
        { date: "2030-01-07", courtId: "court-1", timeslots: [17, 18] },
      ],
    };
    await createFixedBookings(payload);
    await getAvailableCourts({
      centerId: "center-1",
      startDate: "2030-01-07",
      daysOfWeek: [1, 3],
      timeslots: ["17:00", "18:00"],
    });
    expect(requests.map((r) => r.url)).toEqual([
      "/api/booking/create-fixed-bookings",
      "/api/booking/check-available-courts",
    ]);
    expect(JSON.parse(requests[0].data)).toEqual(payload);
    expect(JSON.parse(requests[1].data).timeslots).toEqual(["17:00", "18:00"]);
  });
  it("keeps the original centre GraphQL query through the gateway", async () => {
    await getAllCentersGQL();
    expect(requests[0].url).toBe("/graphql");
    expect(requests).toHaveLength(1);
  });
  it("updates centre data without sending absent media fields that would clear stored metadata", async () => {
    await updateCenterGQL("center-1", { name: "Tên mới", totalCourts: 4 });
    expect(requests[0].url).toBe("/graphql");
    const payload = JSON.parse(requests[0].data);
    expect(payload.variables).toMatchObject({
      centerId: "center-1",
      data: { name: "Tên mới", totalCourts: 4 },
    });
    expect(payload.variables.data).not.toHaveProperty("logoFileId");
    expect(payload.variables.data).not.toHaveProperty("imageFileIds");
  });
  it("calls exact gateway notification routes and forwards Idempotency-Key", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    await listNotifications({ unread: true, cursor: "c1", limit: 20 });
    await getUnreadCount();
    await markNotificationRead(id);
    await markAllNotificationsRead();
    await deleteNotification(id);
    await deleteReadNotifications();
    await sendBroadcastNotification(
      {
        title: "Bảo trì",
        message: "Bảo trì 1h",
        targetAudience: "ALL",
        priority: "NORMAL",
      },
      "idem-broadcast-1",
    );
    await sendUrgentNotification(
      {
        centerId: id,
        date: "2026-12-10",
        title: "Cúp điện",
        message: "Đóng sân hôm nay",
        actionRequired: "NOTICE_ONLY",
      },
      "idem-urgent-1",
    );

    expect(requests.map((r) => [r.method?.toUpperCase(), r.url])).toEqual([
      ["GET", "/api/notifications"],
      ["GET", "/api/notifications/unread-count"],
      ["PUT", `/api/notifications/${id}/read`],
      ["PUT", "/api/notifications/read-all"],
      ["DELETE", `/api/notifications/${id}`],
      ["DELETE", "/api/notifications"],
      ["POST", "/api/notifications/broadcast"],
      ["POST", "/api/notifications/urgent"],
    ]);
    expect(requests[0].params).toEqual({
      unread: "true",
      cursor: "c1",
      limit: 20,
    });
    expect(requests[5].params).toEqual({ read: "true" });
    expect(requests[6].headers["Idempotency-Key"]).toBe("idem-broadcast-1");
    expect(requests[7].headers["Idempotency-Key"]).toBe("idem-urgent-1");
  });
});
