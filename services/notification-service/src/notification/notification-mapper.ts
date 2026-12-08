import type { DomainEvent } from "../events/domain-event";

export type Priority = "NORMAL" | "HIGH" | "URGENT";
export interface DeepLink {
  type: string;
  targetId: string;
  urlPath?: string;
}
export interface NotificationDraft {
  recipientUserId: string;
  title: string;
  message: string;
  priority: Priority;
  deepLink?: DeepLink;
}

/**
 * Recipients that are not carried in the event payload and must be looked up
 * before mapping. The resolver fills only what the event type needs.
 */
export interface RecipientContext {
  superAdminUserIds?: string[];
  passPostSellerUserId?: string;
  audienceUserIds?: string[];
  urgentRecipientUserIds?: string[];
}

const TIME_ZONE = "Asia/Ho_Chi_Minh";

function clip(value: string, max: number) {
  return value.length > max ? value.slice(0, max - 1) + "…" : value;
}

/** DD/MM/YYYY for a calendar date (YYYY-MM-DD) or an instant shown in Vietnam time. */
export function vnDate(value: string): string {
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (plain) return `${plain[3]}/${plain[2]}/${plain[1]}`;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(value));
  return parts;
}

export function vnTime(value: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(value));
}

export function minuteOfDay(minute: number): string {
  const h = Math.floor(minute / 60) % 24;
  const m = minute % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function vnd(amount: number): string {
  return amount.toLocaleString("vi-VN") + " đ";
}

/**
 * Short booking code, the same one the web shows: the gateway's
 * `orderId = booking.id.slice(-6).toUpperCase()` with a leading "#".
 */
export function shortCode(id: string): string {
  return "#" + id.slice(-6).toUpperCase();
}

const UNKNOWN_RECONCILIATION_REASON = "Thanh toán cần được kiểm tra lại.";
/** Fixed reasons written by booking-core (common/domain/payment.ts, decidePayment). */
const RECONCILIATION_REASONS: Record<string, string> = {
  "Additional payment for an attempt that already succeeded":
    "Giao dịch này đã được thanh toán trước đó, khoản tiền nhận thêm cần được kiểm tra.",
  "Payment received for an attempt marked FAILED": "Tiền về sau khi giao dịch đã được ghi nhận là thất bại.",
  "Additional payment for an attempt under reconciliation": "Nhận thêm tiền cho giao dịch đang được đối soát.",
  "Payment received after the checkout attempt expired": "Tiền về sau khi phiên thanh toán đã hết hạn.",
  "Payment received for a booking that is no longer CONFIRMED":
    "Tiền về khi lịch đặt sân không còn hiệu lực (có thể đã bị huỷ).",
  "Payment received for a booking that is already paid": "Lịch đặt sân này đã được thanh toán trước đó.",
};
const AMOUNT_MISMATCH = /^Amount mismatch: expected (\d+) VND, received (\d+) VND$/;

/**
 * Vietnamese text for a reconciliation reason. booking-core writes English reasons for operators;
 * users (in-app and email) only ever see this translation, and an unknown reason becomes a generic
 * sentence so new or free-form text never leaks through.
 */
export function reconciliationReason(reason: unknown): string {
  if (typeof reason !== "string") return UNKNOWN_RECONCILIATION_REASON;
  const mismatch = AMOUNT_MISMATCH.exec(reason.trim());
  if (mismatch)
    return `Số tiền nhận được (${vnd(Number(mismatch[2]))}) không khớp số tiền cần thanh toán (${vnd(Number(mismatch[1]))}).`;
  return RECONCILIATION_REASONS[reason.trim()] ?? UNKNOWN_RECONCILIATION_REASON;
}

const ROLE_LABEL: Record<string, string> = {
  user: "người chơi",
  center_manager: "quản lý cơ sở",
  super_admin: "quản trị hệ thống",
};

const MY_BOOKINGS = "/my-bookings";
const passMarket = (postId: string) => `/pass-market?postId=${encodeURIComponent(postId)}`;

type Payload = Record<string, any>;
type Mapper = (p: Payload, ctx: RecipientContext, event: DomainEvent) => NotificationDraft[];

function toAll(
  userIds: string[] | undefined,
  build: (userId: string) => Omit<NotificationDraft, "recipientUserId">,
): NotificationDraft[] {
  return (userIds ?? []).map((recipientUserId) => ({ recipientUserId, ...build(recipientUserId) }));
}

const MAPPERS: Record<string, Mapper> = {
  "booking.pass-created.v1": (p) => [
    {
      recipientUserId: p.sellerUserId,
      title: "Đăng tin pass thành công",
      message: `Tin pass sân của bạn đã lên Chợ Pass. Tin sẽ tự hết hạn lúc ${vnTime(p.expiresAt)} ngày ${vnDate(p.expiresAt)} nếu chưa có người nhận.`,
      priority: "NORMAL",
      deepLink: { type: "PASS_POST", targetId: p.postId, urlPath: passMarket(p.postId) },
    },
  ],
  "booking.pass-interest-added.v1": (p) => [
    {
      recipientUserId: p.sellerUserId,
      title: "Có người quan tâm tin pass",
      message: "Một người chơi đang quan tâm đến tin pass sân của bạn. Nhấn để xem và liên hệ ngay!",
      priority: "NORMAL",
      deepLink: { type: "PASS_POST", targetId: p.postId, urlPath: passMarket(p.postId) },
    },
  ],
  "booking.pass-transferred.v1": (p) => [
    {
      recipientUserId: p.fromUserId,
      title: "Chuyển nhượng sân thành công",
      message: "Bạn đã pass sân thành công cho người chơi khác. Lịch đặt sân này không còn thuộc về bạn.",
      priority: "HIGH",
      deepLink: { type: "PASS_POST", targetId: p.postId, urlPath: passMarket(p.postId) },
    },
    {
      recipientUserId: p.toUserId,
      title: "Bạn đã nhận sân chuyển nhượng",
      message: "Bạn đã nhận sân chuyển nhượng thành công. Lịch đặt sân đã có trong mục Lịch đặt của tôi.",
      priority: "HIGH",
      deepLink: { type: "BOOKING", targetId: p.bookingId, urlPath: MY_BOOKINGS },
    },
  ],
  "booking.pass-closed.v1": (p, ctx) =>
    ctx.passPostSellerUserId
      ? [
          p.status === "EXPIRED"
            ? {
                recipientUserId: ctx.passPostSellerUserId,
                title: "Tin pass đã hết hạn",
                message: "Tin pass sân của bạn đã hết hạn mà chưa có người nhận. Lịch đặt sân vẫn thuộc về bạn.",
                priority: "NORMAL",
                deepLink: { type: "PASS_POST", targetId: p.postId, urlPath: passMarket(p.postId) },
              }
            : {
                recipientUserId: ctx.passPostSellerUserId,
                title: "Tin pass đã được gỡ",
                message: "Tin pass sân của bạn đã được gỡ khỏi Chợ Pass.",
                priority: "NORMAL",
                deepLink: { type: "PASS_POST", targetId: p.postId, urlPath: passMarket(p.postId) },
              },
        ]
      : [],
  "booking.payment-reconciliation.v1": (p, ctx) => {
    const reason = reconciliationReason(p.reason);
    const order = p.bookingId ? ` cho đơn ${shortCode(p.bookingId)}` : "";
    return [
      {
        recipientUserId: p.userId,
        title: "Thanh toán cần đối soát",
        message: clip(
          `Khoản thanh toán ${vnd(p.amount)}${order} của bạn cần được đối soát. Bộ phận vận hành sẽ kiểm tra và hoàn tiền nếu cần. Lý do: ${reason}`,
          2000,
        ),
        priority: "URGENT",
        deepLink: { type: "PAYMENT", targetId: p.paymentAttemptId, urlPath: MY_BOOKINGS },
      },
      // Ids stay in the deep link; the text names the booking by its short code only.
      ...toAll(ctx.superAdminUserIds, () => ({
        title: "Giao dịch PayOS cần đối soát",
        message: clip(`Một giao dịch PayOS ${vnd(p.amount)}${order} cần đối soát. Lý do: ${reason}`, 2000),
        priority: "URGENT" as const,
        deepLink: { type: "PAYMENT", targetId: p.paymentAttemptId },
      })),
    ];
  },
  "booking.payment-succeeded.v1": (p) => [
    {
      recipientUserId: p.userId,
      title: "Thanh toán thành công",
      message: `Bạn đã thanh toán ${vnd(p.amount)} cho lịch đặt sân ${shortCode(p.bookingId)}. Hẹn gặp bạn ở sân!`,
      priority: "NORMAL",
      deepLink: { type: "BOOKING", targetId: p.bookingId, urlPath: MY_BOOKINGS },
    },
  ],
  "social.message-created.v1": (p) =>
    (p.recipientUserIds as string[])
      .filter((id) => id !== p.senderUserId)
      .map((recipientUserId) => ({
        recipientUserId,
        title: "Tin nhắn mới",
        message: "Bạn có tin nhắn mới. Nhấn để mở cuộc trò chuyện.",
        priority: "NORMAL" as const,
        deepLink: { type: "CONVERSATION", targetId: p.conversationId },
      })),
  "social.friendship-requested.v1": (p) => [
    {
      recipientUserId: p.targetUserId,
      title: "Lời mời kết bạn",
      message: "Một người chơi đã gửi lời mời kết bạn cho bạn.",
      priority: "NORMAL",
      deepLink: { type: "FRIENDSHIP", targetId: p.friendshipId },
    },
  ],
  "social.friendship-accepted.v1": (p) => [
    {
      recipientUserId: p.requesterUserId,
      title: "Lời mời kết bạn đã được chấp nhận",
      message: "Một người chơi đã chấp nhận lời mời kết bạn của bạn!",
      priority: "NORMAL",
      deepLink: { type: "FRIENDSHIP", targetId: p.friendshipId },
    },
  ],
  "booking.reminder.v1": (p) => {
    const when = `${minuteOfDay(p.startMinute)} ngày ${vnDate(p.date)}`;
    return [
      p.reminderWindow === "T-2h"
        ? {
            recipientUserId: p.userId,
            title: "Sắp đến giờ chơi",
            message: `Lịch chơi của bạn bắt đầu lúc ${when}. Hẹn gặp bạn ở sân!`,
            priority: "HIGH",
            deepLink: { type: "BOOKING", targetId: p.bookingId, urlPath: MY_BOOKINGS },
          }
        : {
            recipientUserId: p.userId,
            title: "Nhắc lịch chơi ngày mai",
            message: `Bạn có lịch chơi lúc ${when}. Nếu bận, hãy đăng tin lên Chợ Pass để nhượng lại sân.`,
            priority: "NORMAL",
            deepLink: { type: "BOOKING", targetId: p.bookingId, urlPath: MY_BOOKINGS },
          },
    ];
  },
  "booking.series-confirmed.v1": (p) => [
    {
      recipientUserId: p.recipientUserId,
      title: "Đặt lịch cố định thành công",
      message: `Lịch cố định gồm ${p.totalOccurrences} buổi từ ${vnDate(p.startDate)} đến ${vnDate(p.endDate)} đã được xác nhận.`,
      priority: "NORMAL",
      deepLink: { type: "BOOKING_SERIES", targetId: p.seriesId, urlPath: MY_BOOKINGS },
    },
  ],
  "booking.center-assigned.v1": (p) => [
    p.isActive
      ? {
          recipientUserId: p.managerId,
          title: "Bạn được giao quản lý cơ sở",
          message: clip(`Bạn đã được giao quản lý cơ sở ${p.centerName}.`, 2000),
          priority: "HIGH",
          deepLink: { type: "CENTER", targetId: p.centerId },
        }
      : {
          recipientUserId: p.managerId,
          title: "Cơ sở tạm dừng hoạt động",
          message: clip(`Cơ sở ${p.centerName} đã được tạm dừng hoạt động.`, 2000),
          priority: "HIGH",
          deepLink: { type: "CENTER", targetId: p.centerId },
        },
  ],
  "identity.user-updated.v1": (p) => [
    p.isActive
      ? {
          recipientUserId: p.userId,
          title: "Tài khoản đã được cập nhật",
          message: `Tài khoản của bạn đang hoạt động với vai trò ${ROLE_LABEL[p.role] ?? p.role}.`,
          priority: "HIGH",
          deepLink: { type: "ACCOUNT", targetId: p.userId, urlPath: "/profile" },
        }
      : {
          recipientUserId: p.userId,
          title: "Tài khoản đã bị khóa",
          message: "Tài khoản của bạn đã bị khóa. Vui lòng liên hệ bộ phận hỗ trợ nếu cần giải đáp.",
          priority: "URGENT",
          deepLink: { type: "ACCOUNT", targetId: p.userId },
        },
  ],
  // POS receipts have no customer account in the payload; nothing to deliver.
  "commerce.sale-created.v1": () => [],
  "notification.broadcast.v1": (p, ctx) =>
    toAll(ctx.audienceUserIds, () => ({
      title: clip(p.title, 200),
      message: clip(p.message, 2000),
      priority: p.priority,
      deepLink: { type: "BROADCAST", targetId: p.broadcastId },
    })),
  "notification.urgent.v1": (p, ctx) =>
    toAll(ctx.urgentRecipientUserIds, () => ({
      title: clip(p.title, 200),
      message: clip(p.message, 2000),
      priority: "URGENT" as const,
      deepLink: { type: "CENTER", targetId: p.centerId, urlPath: MY_BOOKINGS },
    })),
  "contract.status-changed.v1": (p) => {
    const label: Record<string, string> = {
      ACTIVE: "đã được kích hoạt",
      EXPIRED: "đã hết hạn",
      SUSPENDED: "đã bị tạm ngưng",
    };
    return [
      {
        recipientUserId: p.managerId,
        title: `Hợp đồng SaaS ${label[p.status]}`,
        message: clip(`Hợp đồng SaaS của cơ sở ${label[p.status]}. Lý do: ${p.reason}`, 2000),
        priority: p.status === "ACTIVE" ? "NORMAL" : "HIGH",
        deepLink: { type: "CONTRACT", targetId: p.contractId },
      },
    ];
  },
  "contract.expiry-reminder.v1": (p) => [
    {
      recipientUserId: p.managerId,
      title: "Hợp đồng SaaS sắp hết hạn",
      message: `Hợp đồng SaaS của cơ sở sẽ hết hạn sau ${p.daysRemaining} ngày (ngày ${vnDate(p.endDate)}). Vui lòng gia hạn để không gián đoạn dịch vụ.`,
      priority: p.daysRemaining === 1 ? "URGENT" : p.daysRemaining === 3 ? "HIGH" : "NORMAL",
      deepLink: { type: "CONTRACT", targetId: p.contractId },
    },
  ],
  "commerce.low-stock-alert.v1": (p) => [
    {
      recipientUserId: p.managerId,
      title: "Sắp hết hàng tồn kho",
      message: `Một mặt hàng POS chỉ còn ${p.currentStock} sản phẩm, dưới ngưỡng tối thiểu ${p.threshold}.`,
      priority: "HIGH",
      deepLink: { type: "PRODUCT", targetId: p.productId },
    },
  ],
  "content.news-submitted.v1": (p, ctx) =>
    toAll(ctx.superAdminUserIds, () => ({
      title: "Có sự kiện CLB chờ duyệt",
      message: clip(`Bài "${p.title}" vừa được gửi và đang chờ duyệt.`, 2000),
      priority: "NORMAL" as const,
      deepLink: { type: "NEWS", targetId: p.newsId },
    })),
  "content.news-publication-changed.v1": (p) => {
    const reason = p.reason ? ` Lý do: ${p.reason}` : "";
    const text: Record<string, [string, string]> = {
      PUBLISHED: ["Bài viết đã được duyệt", "Bài viết của bạn đã được duyệt và hiển thị công khai."],
      REJECTED: ["Bài viết bị từ chối", "Bài viết của bạn chưa được duyệt." + reason],
      ARCHIVED: ["Bài viết đã được lưu trữ", "Bài viết của bạn đã được chuyển vào lưu trữ." + reason],
    };
    const [title, message] = text[p.status];
    return [
      {
        recipientUserId: p.authorUserId,
        title,
        message: clip(message, 2000),
        priority: "NORMAL",
        deepLink: { type: "NEWS", targetId: p.newsId },
      },
    ];
  },
  "content.review-reported.v1": (p, ctx) =>
    toAll(ctx.superAdminUserIds, () => ({
      title: "Có khiếu nại đánh giá cần kiểm duyệt",
      message: clip(`Một đánh giá vừa bị báo cáo. Lý do: ${p.reason}`, 2000),
      priority: "HIGH" as const,
      deepLink: { type: "REVIEW", targetId: p.reviewId },
    })),
  "content.review-moderated.v1": (p) => {
    const hidden = p.status === "HIDDEN";
    const drafts: NotificationDraft[] = [
      {
        recipientUserId: p.authorUserId,
        title: "Kết quả kiểm duyệt đánh giá",
        message: clip(
          (hidden
            ? "Đánh giá của bạn đã bị ẩn sau khi kiểm duyệt."
            : "Đánh giá của bạn vẫn được hiển thị sau khi kiểm duyệt.") + ` Lý do: ${p.reason}`,
          2000,
        ),
        priority: "NORMAL",
        deepLink: { type: "REVIEW", targetId: p.reviewId },
      },
    ];
    if (p.reporterUserId)
      drafts.push({
        recipientUserId: p.reporterUserId,
        title: "Khiếu nại đánh giá đã được xử lý",
        message: clip(
          (hidden ? "Đánh giá bạn báo cáo đã bị ẩn." : "Đánh giá bạn báo cáo vẫn được giữ lại.") +
            ` Lý do: ${p.reason}`,
          2000,
        ),
        priority: "NORMAL",
        deepLink: { type: "REVIEW", targetId: p.reviewId },
      });
    return drafts;
  },
  "content.review-created.v1": (p) => [
    p.score <= 2
      ? {
          recipientUserId: p.managerId,
          title: "Cơ sở nhận đánh giá thấp",
          message: `Cơ sở của bạn vừa nhận đánh giá ${p.score}★. Hãy phản hồi sớm để giữ chân khách hàng.`,
          priority: "HIGH",
          deepLink: { type: "REVIEW", targetId: p.reviewId },
        }
      : {
          recipientUserId: p.managerId,
          title: "Cơ sở nhận đánh giá mới",
          message: `Cơ sở của bạn vừa nhận đánh giá ${p.score}★.`,
          priority: "NORMAL",
          deepLink: { type: "REVIEW", targetId: p.reviewId },
        },
  ],
};

export const MAPPED_EVENT_TYPES = Object.keys(MAPPERS);

/**
 * Pure mapping from a validated event to in-app notification drafts.
 * Duplicate recipients are collapsed (first draft wins) so the unique key
 * (eventId, recipientUserId, channel) never collides inside one event.
 */
export function mapEvent(event: DomainEvent, ctx: RecipientContext = {}): NotificationDraft[] {
  const mapper = MAPPERS[event.type];
  if (!mapper) return [];
  const seen = new Set<string>();
  return mapper(event.payload as Payload, ctx, event).filter((draft) => {
    if (!draft.recipientUserId || seen.has(draft.recipientUserId)) return false;
    seen.add(draft.recipientUserId);
    return true;
  });
}
