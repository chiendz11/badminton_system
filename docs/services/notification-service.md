# Notification Service (`services/notification-service`) — Đặc tả & Hướng dẫn Triển khai Đồng bộ

| Thuộc tính | Giá trị |
| :--- | :--- |
| **DRI / Owner** | Người 3 — Social Realtime · Notification |
| **Thư mục mục tiêu** | [`services/notification-service/`](../../services/notification-service/README.md) *(Dùng kebab-case, KHÔNG dùng `services/notification_service`)* |
| **CI Component** | `@badminton/notification-service` (`notification_service` khi bật trong `.github/ci/components.yml`) |
| **Port / DB** | Port `3006` · **MongoDB 8 (`badminton_notification`)** + **RabbitMQ** + **Mailpit SMTP (`mailpit:1025`)** |
| **Contract & Specs** | [contracts/notification/openapi.json](../../contracts/notification/openapi.json) · [contracts/sockets/notification-event.schema.json](../../contracts/sockets/notification-event.schema.json) · [contracts/events/domain-event.schema.json](../../contracts/events/domain-event.schema.json) · [W04-N3](../week-4/W04-N3_social-notification.md) · [W05-N3](../week-5/W05-N3_social-events.md) |
| **Trạng thái hiện tại** | **Đã triển khai**: consumer + REST + email URGENT + đẩy realtime qua Socket.IO (`/notifications`, path `/notification-socket`). Người nhận super_admin, người nhận broadcast và địa chỉ email lấy từ Identity qua M2M (`/internal/identity/users`, `/internal/identity/users/{userId}/contact`). Xem [README service](../../services/notification-service/README.md). |

---

## 1. Phạm vi & Nguyên tắc Thiết kế

`notification-service` là trung tâm nhận sự kiện bất đồng bộ từ toàn hệ thống, sinh thông báo trong ứng dụng (**in-app** bắt buộc) và gửi email khẩn cấp qua **SMTP/`Mailpit`**.

> **Nguyên tắc vàng:**
> - **Không quyết định nghiệp vụ gốc:** Lỗi ở Notification **không bao giờ** làm rollback giao dịch đặt sân, chuyển nhượng Pass hay bán hàng.
> - **At-least-once + Idempotent Consumer:** RabbitMQ có thể giao trùng tin nhắn → bắt buộc dedupe bằng unique key **`(eventId, recipientUserId, channel)`**.
> - **Outbox Relay từ Producer:** Khi tích hợp với `booking-core`, cần bổ sung worker đọc bảng `OutboxEvent` (PostgreSQL) đẩy sang RabbitMQ, giữ nguyên `event.id` qua mọi lần retry.

---

## 2. Danh mục Đầy đủ Sự kiện Toàn hệ thống cần Xử lý

### A. Sự kiện từ RabbitMQ (Domain Events v1)
| Event Type | Producer | Người nhận | Ghi chú xử lý |
| :--- | :--- | :--- | :--- |
| `booking.series-confirmed.v1` | `booking-core` | Chủ lịch cố định | Gom chuỗi 1–60 ngày thành **1 thông báo tổng hợp** (chống spam). |
| `booking.reminder.v1` | `booking-core` | Chủ booking (`T-24h` / `T-2h`) | Nhắc trước giờ chơi (kèm link tới Chợ Pass Sân nếu bận). |
| `booking.center-assigned.v1` | `booking-core` | `center_manager` | Báo khi `super_admin` bàn giao cơ sở mới (`DRAFT`) hoặc tạm dừng cơ sở. |
| `booking.pass-created.v1` | `booking-core` | `sellerUserId` *(tùy policy)* | Xác nhận bài pass đã lên sàn. |
| `booking.pass-interest-added.v1` | `booking-core` | `sellerUserId` | Báo có người chơi (`buyerUserId`) quan tâm bài nhượng. |
| `booking.pass-transferred.v1` | `booking-core` | `fromUserId` & `toUserId` | Báo hoàn tất chuyển nhượng vé giữa người bán và người mua. |
| `booking.pass-closed.v1` | `booking-core` | `sellerUserId` | Báo bài pass đã đóng (`CANCELLED` hoặc `EXPIRED`). |
| `social.message-created.v1` | `social-service` | `recipientUserIds` | Báo tin nhắn mới (tôn trọng mute/online state nếu có). |
| `social.friendship-requested.v1` *(Nên có nếu bật Kết bạn)* | `social-service` | `targetUserId` | Báo có người chơi (`requesterUserId`) gửi lời mời kết bạn. |
| `social.friendship-accepted.v1` *(Nên có nếu bật Kết bạn)* | `social-service` | `requesterUserId` | Báo lời mời kết bạn đã được `targetUserId` chấp nhận. |
| `content.news-submitted.v1` | `content-service` | **`super_admin`** | Báo có đề xuất Sự kiện/Giải đấu CLB mới chờ duyệt (`UC-07`). |
| `content.news-publication-changed.v1` | `content-service` | `authorUserId` (`center_manager`) | Báo kết quả duyệt (`PUBLISHED` / `REJECTED` / `ARCHIVED`). |
| `content.review-reported.v1` | `content-service` | **`super_admin`** | Báo có khiếu nại đánh giá xấu cần kiểm duyệt (`UC-08`). |
| `content.review-moderated.v1` *(Nên có)* | `content-service` | `reporterUserId` (`center_manager`) / `authorUserId` | Báo kết quả xử lý kiểm duyệt review (`HIDDEN` hoặc `PUBLISHED` kèm `reason`). |
| `content.review-created.v1` *(Tùy chọn)* | `content-service` | `managerId` (`center_manager`) | Báo khi cơ sở nhận đánh giá mới (ưu tiên cảnh báo đánh giá sao thấp 1–2★ để kịp phản hồi). |
| `contract.status-changed.v1` | `commerce-service` | `managerId` (`center_manager`) | Thông báo khi hợp đồng B2B SaaS chuyển trạng thái (`ACTIVE`/`EXPIRED`/`SUSPENDED`). |
| `contract.expiry-reminder.v1` *(Nên có)* | `commerce-service` | `managerId` (`center_manager`) | Scheduler nhắc sắp hết hạn hợp đồng SaaS trước **7 / 3 / 1 ngày** (gửi `URGENT` + email Mailpit khi còn 1 ngày). |
| `commerce.sale-created.v1` | `commerce-service` | Tùy chọn | Biên nhận POS nếu gắn tài khoản khách. |
| `commerce.low-stock-alert.v1` *(Tùy chọn)* | `commerce-service` | `managerId` (`center_manager`) | Cảnh báo mặt hàng POS giảm xuống dưới ngưỡng tồn kho tối thiểu sau khi bán. |
| `booking.payment-reconciliation.v1` *(Bắt buộc khi bật PayOS)* | `booking-core` | `userId` & **`super_admin`** | Phát khi webhook PayOS trả về sau lúc hold đã `EXPIRED` hoặc lệch số tiền, báo khẩn để đối soát/hoàn tiền. `reason` tiếng Anh của booking-core không bao giờ hiện nguyên văn: các lý do đã biết được dịch sang tiếng Việt (lệch số tiền, trả thêm cho giao dịch đã thành công/đang đối soát, tiền về sau khi giao dịch thất bại/hết hạn, booking không còn hiệu lực/đã thanh toán), lý do lạ thành "Thanh toán cần được kiểm tra lại." Câu chữ gửi `super_admin` không chứa UUID, chỉ có mã đơn ngắn; id giao dịch nằm ở deep link. |
| `booking.payment-succeeded.v1` | `booking-core` | `userId` (người trả) | Phát một lần khi attempt PayOS `PENDING` → `SUCCEEDED` và booking chuyển `PAID`. Thông báo "Thanh toán thành công" (`NORMAL`, có số tiền và mã booking ngắn, deep link `/my-bookings`), không gửi email. |

Mã đơn ngắn trong mọi câu chữ là `#` + 6 ký tự cuối của booking id viết hoa, trùng `orderId` gateway trả cho web (`booking.id.slice(-6).toUpperCase()`).

Không có thông báo riêng khi đặt sân thành công: `booking.confirmed.v1` không có trong `contracts/events/domain-event.schema.json` và mapper, nên service không tiêu thụ event này. Lịch đặt trả qua PayOS được báo bằng `booking.payment-succeeded.v1`.
| `identity.user-updated.v1` *(Dùng lại qua Email/Mailpit)* | `identity` | `userId` | Khi tài khoản bị khóa/mở khóa (`isActive`) hoặc đổi vai trò (`role`), ưu tiên gửi qua Email/SMTP vì user bị Ban không còn phiên in-app. |

### B. Thông báo Chủ động từ Admin / Quản lý Sân (REST → Internal Event)
- **`notification.broadcast.v1`** (`POST /notifications/broadcast` — chỉ `super_admin`): phát toàn sàn theo `targetAudience` (`ALL` | `MANAGERS` | `PLAYERS`) và `priority`. Người nhận là user đang hoạt động lấy từ Identity `GET /internal/identity/users?isActive=true[&role=]` (ALL = mọi role, MANAGERS = `center_manager`, PLAYERS = `user`), duyệt hết các trang.
- **`notification.urgent.v1`** (`POST /notifications/urgent` — `center_manager` đúng cơ sở hoặc `super_admin`): cảnh báo sự cố khẩn tại sân (mất điện, dột mưa, đổi sân) tới toàn bộ khách có lịch hôm đó.

---

## 3. REST APIs & Tối ưu Kiến trúc ([contracts/notification/openapi.json](../../contracts/notification/openapi.json))

| Endpoint Native (`/api/v1/...`) | Gateway Path | Đặc tả & Tối ưu |
| :--- | :--- | :--- |
| `GET /notifications?unread=&cursor=&limit=` | `/api/notifications` | Chỉ trả thông báo của chính caller (`recipientUserId = actor.userId`, không admin bypass). Hỗ trợ các trường tối ưu `title`, `priority`, `deepLink` (`type`, `targetId`, `urlPath`), `readAt`. |
| `GET /notifications/unread-count` | `/api/notifications/unread-count` | Trả `{ unreadCount, urgentUnreadCount }` gọn nhẹ cho badge chuông trên Web/Admin. Web gọi khi mở trang; poll 2 phút/lần chỉ khi socket mất kết nối (mục 5). |
| `PUT /notifications/{notificationId}/read` | `/api/notifications/{notificationId}/read` | Chỉ owner được sửa (`isRead = true`, set `readAt`), idempotent (`204`). |
| `PUT /notifications/read-all` | `/api/notifications/read-all` | Đánh dấu đọc tất cả cho `actor.userId`, idempotent (`204`). |
| `DELETE /notifications/{notificationId}` | `/api/notifications/{notificationId}` | Chỉ người nhận, `204`. Xoá mềm (`deletedAt`) để event giao lại không tạo lại thông báo. Không thấy, của người khác hoặc đã xoá trả `404`. Thông báo `URGENT` chưa đọc trả `409 URGENT_UNREAD`. |
| `DELETE /notifications?read=true` | `/api/notifications?read=true` | Xoá mọi thông báo đã đọc của caller, trả `{deletedCount}`. Bắt buộc `read=true` để không xoá nhầm cả hộp thư. |
| `POST /notifications/broadcast` | `/api/notifications/broadcast` | `super_admin` + `Idempotency-Key`. Trả `202 QUEUED` ngay, đưa `BroadcastCampaign` vào queue worker chia batch theo page thay vì insert đồng bộ hàng nghìn user vào MongoDB trong 1 request. |
| `POST /notifications/urgent` | `/api/notifications/urgent` | `center_manager` (phải kiểm tra ownership `centerId` ở `booking-core`) + `Idempotency-Key`. Kích hoạt cả **in-app (`URGENT`)** lẫn **Email fallback qua `Mailpit`/SMTP** (`MAILPIT_SMTP_HOST=mailpit:1025`). |
| `GET /health/live`, `GET /health/ready`, `GET /metrics` | Internal only | `/health/ready` kiểm tra cả MongoDB + RabbitMQ channel; `/metrics` đo backlog, DLQ count, rate lỗi delivery. |

---

## 4. Mô hình Retry & Dead-Letter Queue (DLQ)

1. Bắt buộc `noAck: false` trên RabbitMQ consumer.
2. **ACK** chỉ khi đã ghi bền vững `InboxEvent` + `Notification` vào MongoDB.
3. Lỗi tạm thời (timeout SMTP/DB) → **retry có exponential backoff** (tối đa `N` lần cấu hình) ghi vết vào `DeliveryAttempt`.
4. Vượt ngưỡng retry hoặc payload hỏng (không khớp `domain-event.schema.json`) → **`channel.nack(msg, false, false)`** đẩy sang **DLQ (`notification.dlq`)**, tăng Prometheus counter để Alertmanager cảnh báo.

---

## 5. Đẩy realtime (Socket.IO)

Badge chuông và trang `/notifications` cập nhật qua socket; poll `GET /notifications/unread-count` chỉ còn là dự phòng (D9).

| Hạng mục | Quy định |
| :--- | :--- |
| Namespace / path | `/notifications` trên path `/notification-socket`. Không dùng `/socket.io` vì path đó thuộc `social-service` sau cùng origin web. |
| Handshake | Token chỉ ở `handshake.auth.accessToken`; token trên query bị từ chối. Origin phải nằm trong `SOCKET_ALLOWED_ORIGINS` (khớp tuyệt đối, không có `*`). JWT kiểm bằng verifier RS256 của service. |
| Phòng | `user:<userId>` lấy từ token. Client không gửi sự kiện nào sau handshake. |
| `notification.created` | `{notification, unreadCount, urgentUnreadCount}` tới người nhận, sau khi lưu bản IN_APP (consumer, broadcast, urgent). `notification` đúng schema `Notification` của REST. Event giao lại không đẩy lặp. |
| `notification.read-state` | `{unreadCount, urgentUnreadCount}` khi kết nối, sau `PUT read` (khi đổi trạng thái, kèm `notificationIds: [id]`) và `PUT read-all` (kèm `all: true`), tới mọi tab của người đó. Tab khác đánh dấu đúng các dòng đó là đã đọc (tab "Chưa đọc" bỏ chúng ra), kể cả thông báo URGENT. |
| `notification.deleted` | `{ids}` (tối đa 500 id mỗi lần) tới mọi tab của người đó sau khi xoá, ngay sau là `notification.read-state`. |
| `error` | `{code: "TOKEN_EXPIRED", requestId}` khi token hết hạn, rồi server ngắt; client làm mới phiên và nối lại. |
| Độ bền | Đẩy là best effort sau khi đã lưu, không chờ, tự bắt lỗi (log + `notification_realtime_emit_failures_total`). Không bao giờ làm hỏng persist hay ACK. |
| Proxy | Web image: nginx `location /notification-socket/` → `$NOTIFICATION_URL` (Upgrade/Connection). Vite dev: `/notification-socket` (ws) → `DEV_NOTIFICATION_URL`, mặc định `http://localhost:3006`. Gateway không proxy WebSocket. |
| Mở rộng | Hiện chạy một replica. Nhiều replica cần Socket.IO Redis adapter cho namespace (chưa làm). |

Contract: [`contracts/sockets/notification-event.schema.json`](../../contracts/sockets/notification-event.schema.json) (ví dụ ở `notification-event.schema.examples.json`).
