import { describe, expect, it } from "vitest";
import { EVENT_TYPES } from "../../src/events/domain-event";
import { MAPPED_EVENT_TYPES, mapEvent, minuteOfDay, shortCode, vnDate, vnTime, vnd } from "../../src/notification/notification-mapper";
import { event, ids, samples } from "../support/events";

const recipients = (drafts: { recipientUserId: string }[]) => drafts.map((d) => d.recipientUserId);

describe("notification mapper", () => {
  it("has a mapping for every event type in the shared schema", () => {
    expect([...MAPPED_EVENT_TYPES].sort()).toEqual([...EVENT_TYPES].sort());
    expect(EVENT_TYPES).toHaveLength(24);
  });

  it("pass-created notifies the seller with a deep link to the post", () => {
    const [draft, ...rest] = mapEvent(samples["booking.pass-created.v1"]());
    expect(rest).toHaveLength(0);
    expect(draft).toMatchObject({
      recipientUserId: "user-seller",
      title: "Đăng tin pass thành công",
      priority: "NORMAL",
      deepLink: { type: "PASS_POST", targetId: ids.post, urlPath: `/pass-market?postId=${ids.post}` },
    });
    // 10:00Z is 17:00 in Asia/Ho_Chi_Minh.
    expect(draft.message).toContain("17:00 ngày 08/12/2026");
  });

  it("pass-interest-added notifies only the seller", () => {
    const drafts = mapEvent(samples["booking.pass-interest-added.v1"]());
    expect(recipients(drafts)).toEqual(["user-seller"]);
    expect(drafts[0].title).toBe("Có người quan tâm tin pass");
  });

  it("pass-transferred notifies both seller and buyer with different messages", () => {
    const drafts = mapEvent(samples["booking.pass-transferred.v1"]());
    expect(recipients(drafts)).toEqual(["user-seller", "user-buyer"]);
    expect(drafts[0]).toMatchObject({ title: "Chuyển nhượng sân thành công", priority: "HIGH" });
    expect(drafts[1]).toMatchObject({
      title: "Bạn đã nhận sân chuyển nhượng",
      priority: "HIGH",
      deepLink: { type: "BOOKING", targetId: ids.booking, urlPath: "/my-bookings" },
    });
  });

  it("pass-closed uses the seller resolved from the projection", () => {
    const expired = mapEvent(samples["booking.pass-closed.v1"](), { passPostSellerUserId: "user-seller" });
    expect(expired).toHaveLength(1);
    expect(expired[0]).toMatchObject({ recipientUserId: "user-seller", title: "Tin pass đã hết hạn" });
    const cancelled = mapEvent(event("booking.pass-closed.v1", { postId: ids.post, status: "CANCELLED" }), {
      passPostSellerUserId: "user-seller",
    });
    expect(cancelled[0].title).toBe("Tin pass đã được gỡ");
    expect(mapEvent(samples["booking.pass-closed.v1"]())).toEqual([]);
  });

  it("payment-reconciliation is URGENT for the payer and every super admin", () => {
    const drafts = mapEvent(samples["booking.payment-reconciliation.v1"](), { superAdminUserIds: ["admin-1", "admin-2"] });
    expect(recipients(drafts)).toEqual(["user-1", "admin-1", "admin-2"]);
    expect(drafts.every((d) => d.priority === "URGENT")).toBe(true);
    expect(drafts[0].message).toContain("150.000 đ");
    // The admin copy names the booking by its short code; raw UUIDs stay in the deep link only.
    expect(drafts[1].message).toContain("#000002");
    expect(drafts[1].deepLink).toEqual({ type: "PAYMENT", targetId: ids.payment });
  });

  const reconcile = (reason: string, extra: Record<string, unknown> = {}) =>
    mapEvent(
      event("booking.payment-reconciliation.v1", {
        paymentAttemptId: ids.payment,
        bookingId: ids.booking,
        userId: "user-1",
        amount: 150000,
        reason,
        ...extra,
      }),
      { superAdminUserIds: ["admin-1"] },
    );
  const UUID_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

  it.each([
    [
      "Amount mismatch: expected 150000 VND, received 100000 VND",
      "Số tiền nhận được (100.000 đ) không khớp số tiền cần thanh toán (150.000 đ).",
    ],
    [
      "Additional payment for an attempt that already succeeded",
      "Giao dịch này đã được thanh toán trước đó, khoản tiền nhận thêm cần được kiểm tra.",
    ],
    ["Payment received for an attempt marked FAILED", "Tiền về sau khi giao dịch đã được ghi nhận là thất bại."],
    ["Additional payment for an attempt under reconciliation", "Nhận thêm tiền cho giao dịch đang được đối soát."],
    ["Payment received after the checkout attempt expired", "Tiền về sau khi phiên thanh toán đã hết hạn."],
    [
      "Payment received for a booking that is no longer CONFIRMED",
      "Tiền về khi lịch đặt sân không còn hiệu lực (có thể đã bị huỷ).",
    ],
    ["Payment received for a booking that is already paid", "Lịch đặt sân này đã được thanh toán trước đó."],
  ])("payment-reconciliation explains %j in Vietnamese to payer and admins", (reason, vietnamese) => {
    const [payer, admin] = reconcile(reason);
    for (const draft of [payer, admin]) {
      expect(draft.message).toContain(`Lý do: ${vietnamese}`);
      expect(draft.message).not.toContain(reason);
      expect(draft.message).not.toMatch(UUID_TEXT);
    }
    expect(payer.message).toContain("#000002");
  });

  it("payment-reconciliation hides an unknown reason behind a generic sentence", () => {
    const [payer, admin] = reconcile("Some new provider quirk", { bookingId: undefined });
    expect(payer.message).toContain("Lý do: Thanh toán cần được kiểm tra lại.");
    expect(admin.message).toContain("Lý do: Thanh toán cần được kiểm tra lại.");
    for (const draft of [payer, admin]) {
      expect(draft.message).not.toContain("quirk");
      expect(draft.message).not.toMatch(UUID_TEXT);
    }
  });

  it("payment-succeeded tells only the payer, with the amount and a short booking code", () => {
    const drafts = mapEvent(samples["booking.payment-succeeded.v1"]());
    expect(drafts).toEqual([
      {
        recipientUserId: "user-payer",
        title: "Thanh toán thành công",
        message: "Bạn đã thanh toán 180.000 đ cho lịch đặt sân #000002. Hẹn gặp bạn ở sân!",
        priority: "NORMAL",
        deepLink: { type: "BOOKING", targetId: ids.booking, urlPath: "/my-bookings" },
      },
    ]);
    // Not URGENT, so no email copy is created (D10).
    expect(drafts.some((d) => d.priority === "URGENT")).toBe(false);
    // Same rule as the gateway's orderId (booking.id.slice(-6).toUpperCase()) shown on the web.
    expect(shortCode("0b0e1f2a-0000-4000-8000-00000000abc1")).toBe("#00ABC1");
  });

  it("message-created skips the sender and duplicates", () => {
    const drafts = mapEvent(
      event("social.message-created.v1", {
        conversationId: ids.conversation,
        messageId: ids.message,
        senderUserId: "user-a",
        recipientUserIds: ["user-b", "user-a", "user-b"],
      }),
    );
    expect(recipients(drafts)).toEqual(["user-b"]);
    expect(drafts[0]).toMatchObject({ title: "Tin nhắn mới", deepLink: { type: "CONVERSATION", targetId: ids.conversation } });
  });

  it("friendship requested goes to the target, accepted goes to the requester", () => {
    expect(recipients(mapEvent(samples["social.friendship-requested.v1"]()))).toEqual(["user-b"]);
    expect(recipients(mapEvent(samples["social.friendship-accepted.v1"]()))).toEqual(["user-a"]);
    expect(mapEvent(samples["social.friendship-requested.v1"]())[0].title).toBe("Lời mời kết bạn");
  });

  it("reminder formats the slot time and raises T-2h to HIGH", () => {
    const [soon] = mapEvent(samples["booking.reminder.v1"]());
    expect(soon).toMatchObject({ recipientUserId: "user-1", priority: "HIGH", title: "Sắp đến giờ chơi" });
    expect(soon.message).toContain("18:30 ngày 08/12/2026");
    const [tomorrow] = mapEvent(
      event("booking.reminder.v1", {
        bookingId: ids.booking,
        centerId: ids.center,
        userId: "user-1",
        date: "2026-12-08",
        startMinute: 360,
        reminderWindow: "T-24h",
      }),
    );
    expect(tomorrow.priority).toBe("NORMAL");
    expect(tomorrow.message).toContain("Chợ Pass");
  });

  it("series-confirmed sends one summary notification", () => {
    const drafts = mapEvent(samples["booking.series-confirmed.v1"]());
    expect(drafts).toHaveLength(1);
    expect(drafts[0].message).toBe("Lịch cố định gồm 8 buổi từ 10/12/2026 đến 28/01/2027 đã được xác nhận.");
  });

  it("super-admin events produce nothing when no super admin is known", () => {
    expect(mapEvent(samples["content.news-submitted.v1"]())).toEqual([]);
    expect(recipients(mapEvent(samples["content.review-reported.v1"](), { superAdminUserIds: ["admin-1"] }))).toEqual([
      "admin-1",
    ]);
  });

  it("manager events go to the payload managerId", () => {
    for (const type of [
      "booking.center-assigned.v1",
      "contract.status-changed.v1",
      "contract.expiry-reminder.v1",
      "commerce.low-stock-alert.v1",
      "content.review-created.v1",
    ])
      expect(recipients(mapEvent(samples[type]()))).toEqual(["manager-1"]);
    expect(mapEvent(samples["contract.expiry-reminder.v1"]())[0].priority).toBe("URGENT");
    expect(mapEvent(samples["content.review-created.v1"]())[0].priority).toBe("HIGH");
  });

  it("review-moderated informs author and reporter", () => {
    expect(recipients(mapEvent(samples["content.review-moderated.v1"]()))).toEqual(["user-1", "manager-1"]);
  });

  it("locked account is URGENT so it also goes by email", () => {
    const [draft] = mapEvent(samples["identity.user-updated.v1"]());
    expect(draft).toMatchObject({ recipientUserId: "user-1", priority: "URGENT", title: "Tài khoản đã bị khóa" });
  });

  it("broadcast and urgent fan out to resolved recipients", () => {
    const broadcast = mapEvent(samples["notification.broadcast.v1"](), { audienceUserIds: ["u1", "u2"] });
    expect(recipients(broadcast)).toEqual(["u1", "u2"]);
    expect(broadcast[0].title).toBe("Bảo trì hệ thống");
    const urgent = mapEvent(samples["notification.urgent.v1"](), { urgentRecipientUserIds: ["u3"] });
    expect(urgent[0]).toMatchObject({ recipientUserId: "u3", priority: "URGENT" });
  });

  it("sale-created has no account to notify", () => {
    expect(mapEvent(samples["commerce.sale-created.v1"]())).toEqual([]);
  });

  it("formats dates, times and money for Vietnamese readers", () => {
    expect(vnDate("2026-01-05")).toBe("05/01/2026");
    expect(vnDate("2026-12-31T18:00:00Z")).toBe("01/01/2027");
    expect(vnTime("2026-12-31T18:05:00Z")).toBe("01:05");
    expect(minuteOfDay(65)).toBe("01:05");
    expect(vnd(1250000)).toBe("1.250.000 đ");
  });
});
