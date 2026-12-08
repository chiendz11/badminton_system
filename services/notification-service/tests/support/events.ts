import { randomUUID } from "node:crypto";
import type { DomainEvent } from "../../src/events/domain-event";

const PRODUCER: Record<string, string> = {
  booking: "booking-core",
  social: "social-service",
  content: "content-service",
  commerce: "commerce-service",
  contract: "commerce-service",
  identity: "identity-service",
  notification: "notification-service",
};

export const ids = {
  post: "a1104000-0000-4000-8000-000000000004",
  booking: "a1104000-0000-4000-8000-000000000002",
  transfer: "a1104000-0000-4000-8000-000000000003",
  center: "a1104000-0000-4000-8000-000000000020",
  conversation: "a1104000-0000-4000-8000-000000000040",
  message: "a1104000-0000-4000-8000-000000000041",
  friendship: "a1104000-0000-4000-8000-000000000050",
  series: "a1104000-0000-4000-8000-000000000060",
  payment: "a1104000-0000-4000-8000-000000000070",
};

export function event(type: string, payload: Record<string, unknown>, overrides: Partial<DomainEvent> = {}): DomainEvent {
  return {
    id: randomUUID(),
    type,
    aggregateId: randomUUID(),
    createdAt: "2026-12-07T08:00:00.000Z",
    schemaVersion: 1,
    producer: PRODUCER[type.split(".")[0]],
    correlationId: "req-test",
    payload,
    ...overrides,
  };
}

/** One schema-valid sample per event type in contracts/events/domain-event.schema.json. */
export const samples: Record<string, () => DomainEvent> = {
  "booking.pass-created.v1": () =>
    event("booking.pass-created.v1", {
      postId: ids.post,
      bookingId: ids.booking,
      sellerUserId: "user-seller",
      expiresAt: "2026-12-08T10:00:00.000Z",
    }),
  "booking.pass-interest-added.v1": () =>
    event("booking.pass-interest-added.v1", { postId: ids.post, sellerUserId: "user-seller", buyerUserId: "user-buyer" }),
  "booking.pass-transferred.v1": () =>
    event("booking.pass-transferred.v1", {
      transferId: ids.transfer,
      postId: ids.post,
      bookingId: ids.booking,
      fromUserId: "user-seller",
      toUserId: "user-buyer",
    }),
  "booking.pass-closed.v1": () => event("booking.pass-closed.v1", { postId: ids.post, status: "EXPIRED" }),
  "identity.user-updated.v1": () =>
    event("identity.user-updated.v1", { userId: "user-1", isActive: false, role: "user", version: 2 }),
  "commerce.sale-created.v1": () =>
    event("commerce.sale-created.v1", { saleId: randomUUID(), centerId: ids.center, totalAmount: 50000, currency: "VND" }),
  "social.message-created.v1": () =>
    event("social.message-created.v1", {
      conversationId: ids.conversation,
      messageId: ids.message,
      senderUserId: "user-a",
      recipientUserIds: ["user-b", "user-a"],
    }),
  "notification.broadcast.v1": () =>
    event("notification.broadcast.v1", {
      broadcastId: randomUUID(),
      title: "Bảo trì hệ thống",
      message: "Hệ thống bảo trì từ 0h đến 2h.",
      targetAudience: "ALL",
      priority: "NORMAL",
    }),
  "notification.urgent.v1": () =>
    event("notification.urgent.v1", {
      urgentId: randomUUID(),
      centerId: ids.center,
      date: "2026-12-07",
      title: "Mất điện",
      message: "Cơ sở mất điện, vui lòng chờ thông báo.",
      impactedBookingsCount: 2,
    }),
  "contract.status-changed.v1": () =>
    event("contract.status-changed.v1", {
      contractId: randomUUID(),
      centerId: ids.center,
      managerId: "manager-1",
      status: "SUSPENDED",
      reason: "Quá hạn thanh toán",
    }),
  "content.news-submitted.v1": () =>
    event("content.news-submitted.v1", {
      newsId: "60d5ec49f1b2c82d88c9f111",
      centerId: ids.center,
      authorUserId: "manager-1",
      title: "Giải Cầu Lông CLB Mùa Đông 2026",
    }),
  "content.news-publication-changed.v1": () =>
    event("content.news-publication-changed.v1", {
      newsId: "60d5ec49f1b2c82d88c9f111",
      authorUserId: "manager-1",
      status: "REJECTED",
      reason: "Thiếu thời gian tổ chức",
    }),
  "content.review-reported.v1": () =>
    event("content.review-reported.v1", {
      reviewId: "60d5ec49f1b2c82d88c9f222",
      centerId: ids.center,
      reporterUserId: "manager-1",
      reason: "Ngôn từ xúc phạm",
    }),
  "booking.center-assigned.v1": () =>
    event("booking.center-assigned.v1", {
      centerId: ids.center,
      centerName: "Sân Cầu Giấy",
      managerId: "manager-1",
      isActive: true,
    }),
  "booking.series-confirmed.v1": () =>
    event("booking.series-confirmed.v1", {
      seriesId: ids.series,
      centerId: ids.center,
      recipientUserId: "user-1",
      totalOccurrences: 8,
      startDate: "2026-12-10",
      endDate: "2027-01-28",
    }),
  "booking.reminder.v1": () =>
    event("booking.reminder.v1", {
      bookingId: ids.booking,
      centerId: ids.center,
      userId: "user-1",
      date: "2026-12-08",
      startMinute: 1110,
      reminderWindow: "T-2h",
    }),
  "social.friendship-requested.v1": () =>
    event("social.friendship-requested.v1", {
      friendshipId: ids.friendship,
      requesterUserId: "user-a",
      targetUserId: "user-b",
    }),
  "social.friendship-accepted.v1": () =>
    event("social.friendship-accepted.v1", {
      friendshipId: ids.friendship,
      requesterUserId: "user-a",
      targetUserId: "user-b",
    }),
  "content.review-moderated.v1": () =>
    event("content.review-moderated.v1", {
      reviewId: "60d5ec49f1b2c82d88c9f222",
      centerId: ids.center,
      reporterUserId: "manager-1",
      authorUserId: "user-1",
      status: "HIDDEN",
      reason: "Vi phạm tiêu chuẩn cộng đồng",
    }),
  "content.review-created.v1": () =>
    event("content.review-created.v1", {
      reviewId: "60d5ec49f1b2c82d88c9f222",
      centerId: ids.center,
      managerId: "manager-1",
      authorUserId: "user-1",
      score: 1,
    }),
  "contract.expiry-reminder.v1": () =>
    event("contract.expiry-reminder.v1", {
      contractId: randomUUID(),
      centerId: ids.center,
      managerId: "manager-1",
      daysRemaining: 1,
      endDate: "2026-12-08",
    }),
  "commerce.low-stock-alert.v1": () =>
    event("commerce.low-stock-alert.v1", {
      productId: randomUUID(),
      centerId: ids.center,
      managerId: "manager-1",
      currentStock: 2,
      threshold: 5,
    }),
  "booking.payment-succeeded.v1": () =>
    event(
      "booking.payment-succeeded.v1",
      {
        paymentAttemptId: ids.payment,
        bookingId: ids.booking,
        userId: "user-payer",
        amount: 180000,
        currency: "VND",
        paidAt: "2026-12-07T08:00:00.000Z",
      },
      { aggregateId: ids.payment },
    ),
  "booking.payment-reconciliation.v1": () =>
    event("booking.payment-reconciliation.v1", {
      paymentAttemptId: ids.payment,
      bookingId: ids.booking,
      userId: "user-1",
      amount: 150000,
      reason: "Webhook đến sau khi hold đã hết hạn",
    }),
};
