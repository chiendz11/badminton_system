# notification-service

Trạng thái: **chạy được** (NestJS 11 + MongoDB + RabbitMQ + SMTP). Cổng `3006`. Package `@badminton/notification-service`.

DRI: Người 3. Service nhận domain event, tạo thông báo in-app, gửi email cho thông báo `URGENT`, và quản lý retry/DLQ. Service **không** quyết định nghiệp vụ booking hay payment. Lỗi ở đây không bao giờ làm hỏng giao dịch của service nguồn, vì service nguồn đã commit và phát event qua outbox trước đó.

Chuẩn: [`contracts/notification/openapi.json`](../../contracts/notification/openapi.json), [`contracts/sockets/notification-event.schema.json`](../../contracts/sockets/notification-event.schema.json), [`contracts/events/domain-event.schema.json`](../../contracts/events/domain-event.schema.json), [`docs/services/notification-service.md`](../../docs/services/notification-service.md).

## Chạy

```bash
pnpm install                       # ở gốc repo
cp services/notification-service/.env.example services/notification-service/.env
pnpm --filter @badminton/notification-service dev
```

Kiểm tra (trong `services/notification-service`): `pnpm lint`, `pnpm typecheck`, `pnpm test:unit`, `pnpm test:contract`, `pnpm test:integration` (cần Docker: Mongo 8, RabbitMQ, Mailpit qua Testcontainers; Identity giả bằng HTTP server trong test), `pnpm build`. Image: `docker build -f services/notification-service/Dockerfile .` từ gốc repo.

## Cây module

```text
src/
  config.ts, config.module.ts    đọc và kiểm env
  events/                        bản sao domain-event.schema.json + AJV (contract test bắt lệch so với contracts/)
  consumers/                     RabbitMQ: topology, consume noAck:false, retry/backoff, DLQ, publish
  notification/                  mapper event → người nhận, repository Mongo, REST, broadcast/urgent
  delivery/                      email dispatcher (SMTP/nodemailer) cho kênh EMAIL
  realtime/                      Socket.IO /notifications: handshake (gateway) + đẩy sự kiện (realtime)
  adapters/                      tra cứu ngoài payload: Identity (super_admin, audience, email), Booking Core
  health/                        /health/live, /health/ready, /metrics
tests/unit | tests/contract | tests/integration
```

## Mô hình dữ liệu (MongoDB `badminton_notification`)

| Collection | Vai trò |
| --- | --- |
| `notifications` | Một bản ghi cho mỗi `(eventId, recipientUserId, channel)`, unique index. `channel` = `IN_APP` hoặc `EMAIL`. `_id` là UUID tất định suy từ khóa này, nên ghi lại cùng event không sinh bản ghi mới. Bản `EMAIL` có `deliveryStatus` `PENDING → SENT / FAILED / SKIPPED`. Xoá là xoá mềm: bản `IN_APP` được đặt `deletedAt` và biến khỏi danh sách, số chưa đọc, read/read-all; bản ghi vẫn nằm đó để unique key chặn event giao lại tạo lại thông báo đã xoá. Bản `EMAIL` không bị ảnh hưởng. |
| `inbox_events` | Unique `(consumer, eventId)`. Được ghi **sau** notification và **trước** ACK. |
| `delivery_attempts` | Lịch sử thử: `INBOX` (retry/DLQ của consumer) và `EMAIL` (từng lần gửi SMTP). |
| `broadcast_campaigns` | Yêu cầu broadcast/urgent theo `(kind, actorUserId, Idempotency-Key)` unique, kèm hash body và phản hồi đã trả. |
| `pass_post_projections` | `postId → sellerUserId`, học từ `booking.pass-created.v1`, vì `booking.pass-closed.v1` không mang người bán. |

## Consumer RabbitMQ

- Exchange topic `RABBITMQ_EXCHANGE` (mặc định `badminton.events`, durable). Queue durable `RABBITMQ_QUEUE` (mặc định `notification-service.events`) bind đủ **24 routing key** (= `type`) lấy thẳng từ schema.
- Queue chính có `x-dead-letter-exchange=notification.dlx`, khóa `notification.dlq`. DLQ là `notification.dlq` (durable).
- `noAck:false`, `prefetch=RABBITMQ_PREFETCH`. Thứ tự xử lý: parse → AJV theo schema → bỏ qua nếu inbox đã có → tra người nhận → ghi notification (bỏ qua trùng khóa) → ghi inbox → ACK.
- Sai JSON, sai schema hoặc type lạ: `nack(msg,false,false)` ngay, vào DLQ. Tăng `notification_dead_lettered_total{reason="invalid_schema"}`.
- Lỗi tạm thời (Mongo, Booking Core, Identity, chưa có bài pass trong projection): thử lại tại chỗ với backoff `CONSUMER_RETRY_BASE_MS·2^(n-1)`. Mỗi lần ghi `DeliveryAttempt`. Quá `CONSUMER_MAX_ATTEMPTS` thì vào DLQ với `reason="retry_exhausted"`.
- Mất kết nối thì tự kết nối lại với backoff, tối đa 30 giây. `/health/ready` trả 503 khi kênh consumer chưa mở.

## Event → người nhận

Ưu tiên `URGENT` sinh thêm bản `EMAIL` (D10). Deep link `urlPath` chỉ ghi khi route web đã có hoặc đã được kế hoạch cố định (`/my-bookings`, `/pass-market`, `/profile`). Các trường hợp khác chỉ có `type` + `targetId`.

| Event | Người nhận | Priority |
| --- | --- | --- |
| `booking.pass-created.v1` | `sellerUserId` | NORMAL |
| `booking.pass-interest-added.v1` | `sellerUserId` | NORMAL |
| `booking.pass-transferred.v1` | `fromUserId` **và** `toUserId` (hai nội dung khác nhau) | HIGH |
| `booking.pass-closed.v1` | người bán, tra từ `pass_post_projections` | NORMAL |
| `booking.payment-reconciliation.v1` | `userId` + mọi super_admin (adapter `SuperAdminDirectory`). `reason` (tiếng Anh, từ `decidePayment` của booking-core) được dịch sang tiếng Việt; lý do lạ thành "Thanh toán cần được kiểm tra lại.". Câu chữ không chứa UUID, chỉ mã đơn ngắn; `paymentAttemptId` ở deep link | URGENT |
| `booking.payment-succeeded.v1` | `userId` (người trả). Tiêu đề "Thanh toán thành công", nội dung có số tiền (`180.000 đ`) và mã booking ngắn (`#C3D4E5`: 6 ký tự cuối của booking id viết hoa, trùng `orderId` web hiển thị), deep link `/my-bookings` | NORMAL |
| `booking.reminder.v1` | `userId` | T-2h HIGH, T-24h NORMAL |
| `booking.series-confirmed.v1` | `recipientUserId`, gom thành 1 thông báo | NORMAL |
| `booking.center-assigned.v1` | `managerId` | HIGH |
| `social.message-created.v1` | `recipientUserIds` trừ người gửi | NORMAL |
| `social.friendship-requested.v1` | `targetUserId` | NORMAL |
| `social.friendship-accepted.v1` | `requesterUserId` | NORMAL |
| `content.news-submitted.v1` | mọi super_admin (adapter `SuperAdminDirectory`) | NORMAL |
| `content.news-publication-changed.v1` | `authorUserId` | NORMAL |
| `content.review-reported.v1` | mọi super_admin (adapter `SuperAdminDirectory`) | HIGH |
| `content.review-moderated.v1` | `authorUserId` + `reporterUserId` (nếu có) | NORMAL |
| `content.review-created.v1` | `managerId` | ≤2★ HIGH, còn lại NORMAL |
| `contract.status-changed.v1` | `managerId` | ACTIVE NORMAL, còn lại HIGH |
| `contract.expiry-reminder.v1` | `managerId` | 1 ngày URGENT, 3 HIGH, 7 NORMAL |
| `commerce.low-stock-alert.v1` | `managerId` | HIGH |
| `identity.user-updated.v1` | `userId` | bị khóa URGENT, còn lại HIGH |
| `commerce.sale-created.v1` | không ai (payload không có tài khoản khách) | — |
| `notification.broadcast.v1` | user đang hoạt động theo `targetAudience` (adapter `AudienceDirectory`): ALL = mọi role, MANAGERS = `center_manager`, PLAYERS = `user` | theo payload |
| `notification.urgent.v1` | khách có booking CONFIRMED tại cơ sở trong ngày (Booking Core) | URGENT |

## Adapter tra cứu

Identity được dùng khi đặt `IDENTITY_INTERNAL_URL` cùng bộ M2M (`IDENTITY_TOKEN_URL`, `M2M_CLIENT_ID`, `M2M_CLIENT_SECRET`). Một token audience `badminton-identity-api`, scope `identity:users:contact-read identity:users:directory-read`, dùng chung cho cả ba adapter Identity. Client `notification-service` phải có hai scope này trong `M2M_CLIENTS_JSON` của Identity (compose đã cấp).

| Adapter | Khi Identity đã cấu hình | Khi chưa cấu hình |
| --- | --- | --- |
| `CenterDirectory` | (Không dùng Identity.) `BookingCoreCenterDirectory` gọi `GET /internal/booking/centers/{id}/ownership` và `/customers?date=` bằng M2M audience `badminton-booking-core-api`, scope `booking:centers:ownership:read booking:centers:customers:read`. | Thiếu `BOOKING_CORE_INTERNAL_URL` hoặc M2M thì `POST /notifications/urgent` trả 501, event `notification.urgent.v1` từ nguồn khác vào DLQ. |
| `SuperAdminDirectory` | `GET /internal/identity/users?role=super_admin&isActive=true`, duyệt hết trang, cache `IDENTITY_CACHE_TTL_SECONDS` (mặc định 60 giây). `SUPER_ADMIN_USER_IDS` bị bỏ qua (log cảnh báo nếu vẫn đặt). | Dùng danh sách tĩnh `SUPER_ADMIN_USER_IDS`. Để trống thì event kiểm duyệt/đối soát vẫn được ACK và `notification_unresolved_recipients_total` tăng. |
| `AudienceDirectory` | `GET /internal/identity/users?isActive=true[&role=]` theo `targetAudience`, duyệt hết các trang (500 user/trang), không cache. Consumer ghi notification theo lô 500 bản. | `POST /notifications/broadcast` trả 501. Event broadcast từ nguồn khác vào DLQ để phát lại sau. |
| `EmailDirectory` | `GET /internal/identity/users/{id}/contact`, cache cùng TTL. Có email và `isVerified=true` thì gửi qua SMTP. Tài khoản đã khóa vẫn nhận email (thông báo "Tài khoản đã bị khóa" là URGENT). | Mọi bản `EMAIL` thành `SKIPPED` với `NO_EMAIL_ADDRESS`. |

Thứ tự ưu tiên người nhận super_admin: Identity (khi đã cấu hình) → `SUPER_ADMIN_USER_IDS` → không ai.

Lý do `SKIPPED` của bản `EMAIL` (ghi ở `lastError` và `delivery_attempts.error`): `USER_NOT_FOUND` (Identity trả 404/400), `EMAIL_NOT_VERIFIED` (`isVerified=false`), `NO_EMAIL_ADDRESS` (chưa cấu hình Identity hoặc không có địa chỉ). Identity lỗi tạm thời (5xx, timeout, không lấy được token) thì consumer retry/backoff rồi DLQ, còn email dispatcher thử lại theo `EMAIL_MAX_ATTEMPTS`.

Email chỉ gửi cho thông báo `URGENT` (D10), không mở rộng cho mức khác.

## REST (`/api/v1`, JWT RS256 qua JWKS)

| Method & path | Quyền | Ghi chú |
| --- | --- | --- |
| `GET /notifications?unread&cursor&limit` | actor | Chỉ kênh IN_APP của actor. Sắp xếp mới nhất trước. Cursor mờ. `limit` 1–100, mặc định 20. |
| `GET /notifications/unread-count` | actor | `{unreadCount, urgentUnreadCount}`. Web gọi một lần khi mở, sau đó chỉ poll 2 phút/lần khi socket mất kết nối (D9). |
| `PUT /notifications/{id}/read` | người nhận | 204, idempotent. Thông báo của người khác trả 404. |
| `PUT /notifications/read-all` | actor | 204, idempotent. |
| `DELETE /notifications/{id}` | người nhận | 204, xoá mềm. Thông báo của người khác, id lạ và thông báo đã xoá đều trả 404 (xoá lần hai = 404, cùng quy ước "không thấy thì 404" như `PUT read`; web coi 404 là đã xoá). Thông báo `URGENT` chưa đọc trả 409 `URGENT_UNREAD`: phải mở đọc rồi mới xoá được, để cảnh báo khẩn không bị gạt đi khi chưa xem. |
| `DELETE /notifications?read=true` | actor | 200 `{deletedCount}`. Xoá mềm mọi thông báo đã đọc của actor (từng trang 500 bản); thông báo chưa đọc, kể cả URGENT, giữ nguyên. Thiếu `read=true` trả 400 để không bao giờ lỡ xoá sạch hộp thư. Gọi lại trả `deletedCount: 0`. |
| `POST /notifications/broadcast` | `super_admin` + `Idempotency-Key` | 202 `QUEUED` (replay trả trạng thái hiện tại). Cùng key khác body trả 409. Chưa cấu hình Identity thì 501. |
| `POST /notifications/urgent` | `center_manager` của cơ sở hoặc `super_admin` + `Idempotency-Key` | 200 `DELIVERED`. Ownership kiểm qua Booking Core. Trả 404 nếu không có cơ sở, 503 nếu Core lỗi. `courtIds` được lưu nhưng không dùng để lọc, vì Core chưa có bộ lọc theo sân. |
| `GET /health/live`, `/health/ready`, `/metrics` | mạng nội bộ | `/metrics` cần `Bearer METRICS_TOKEN` nếu biến này được đặt. |

Lỗi theo `contracts/shared/error.schema.json` (`code`, `message`, `requestId`, `details?`). `X-Request-Id` được trả lại trên mọi phản hồi. Lỗi ngoài Nest có `status`/`statusCode` 4xx giữ đúng mã: body quá 100 kB trả 413 `PAYLOAD_TOO_LARGE`, JSON hỏng trả 400 `VALIDATION_ERROR`; mọi lỗi khác vẫn là 500 `INTERNAL_ERROR`.

`title`/`message` của broadcast và urgent được cắt khoảng trắng hai đầu trước khi kiểm: chỉ toàn khoảng trắng trả 400, giới hạn độ dài áp lên bản đã cắt. UUID (`notificationId` trên path, `centerId`, `courtIds`) không phân biệt hoa thường; service đổi về chữ thường trước khi tra.

## Realtime (Socket.IO)

Namespace `/notifications`, path `/notification-socket` (không dùng `/socket.io` vì path đó là của social-service sau cùng origin web). Payload theo [`contracts/sockets/notification-event.schema.json`](../../contracts/sockets/notification-event.schema.json).

- **Handshake.** Token chỉ lấy từ `handshake.auth.accessToken`. Có token trên query (`accessToken`, `token`, `access_token`, `authorization`) thì từ chối. Origin phải khớp tuyệt đối một giá trị trong `SOCKET_ALLOWED_ORIGINS`; không có Origin cũng bị từ chối. Token được kiểm bằng cùng verifier RS256 với REST. Lỗi trả qua `connect_error`: `UNAUTHENTICATED`, `IDENTITY_UNAVAILABLE` (không tải được JWKS), `NAMESPACE_NOT_FOUND` (namespace `/`).
- **Phòng.** Socket vào phòng `user:<userId>` lấy từ token. Client không gửi gì sau handshake; server không lắng nghe sự kiện nào của client.
- **Hết hạn token.** Đến `exp` thì server gửi `error {code: "TOKEN_EXPIRED", requestId}` rồi ngắt. Client làm mới phiên và kết nối lại.
- **Sự kiện server → client.**
  - `notification.read-state {unreadCount, urgentUnreadCount, notificationIds?, all?}`: gửi ngay khi kết nối (để tab vừa nối lại bắt kịp; chỉ có tổng), sau `PUT /notifications/{id}/read` (khi thật sự đổi trạng thái; kèm `notificationIds: [id]`) hoặc `PUT /notifications/read-all` (kèm `all: true`), tới mọi tab của người đó. Sau xoá chỉ có tổng.
  - `notification.deleted {ids}`: sau `DELETE /notifications/{id}` và `DELETE /notifications?read=true` (mỗi trang ≤ 500 id một sự kiện), tới mọi tab của người đó để gỡ khỏi danh sách; theo sau là `notification.read-state` vì xoá thông báo chưa đọc làm đổi tổng.
  - `notification.created {notification, unreadCount, urgentUnreadCount}`: sau khi lưu bản IN_APP, từ consumer (mọi event, gồm broadcast) và từ `POST /notifications/urgent`. `notification` đúng schema `Notification` của REST; tổng chưa đọc tính sau khi lưu. Chỉ đẩy những bản mà lần ghi này thật sự chèn, nên event bị giao lại không đẩy lặp, kể cả khi người dùng đã xoá thông báo đó.
- **Không ảnh hưởng ACK/persist.** Việc đẩy chạy sau khi đã lưu, không được chờ, và tự bắt lỗi (log `notification.realtime.emit_failed` + metric `notification_realtime_emit_failures_total`). Người dùng không online thì không đẩy và không truy vấn đếm. Thông báo luôn nằm trong DB; client mất kết nối sẽ lấy lại qua `read-state` khi nối lại hoặc qua poll dự phòng.
- **Metric.** `notification_socket_connections`, `notification_socket_rejected_total{reason}`, `notification_realtime_emitted_total{event}`, `notification_realtime_emit_failures_total{event}`.
- **Một replica.** Phòng được tra trong bộ nhớ của tiến trình. Chạy nhiều replica phải gắn Socket.IO Redis adapter cho namespace và sửa `online()` để hỏi cả cụm; chưa làm.

Proxy: web image (`apps/web/nginx.conf`) chuyển `location /notification-socket/` tới `$NOTIFICATION_URL` có Upgrade/Connection; Vite dev chuyển `/notification-socket` (ws) tới `DEV_NOTIFICATION_URL` (mặc định `http://localhost:3006`). Gateway không proxy WebSocket.

## Env

Xem [`.env.example`](.env.example). Các biến chính: `PORT`, `MONGODB_URI`, `RABBITMQ_URL`, `RABBITMQ_EXCHANGE`, `RABBITMQ_QUEUE`, `RABBITMQ_DLX`, `RABBITMQ_DLQ`, `RABBITMQ_PREFETCH`, `CONSUMER_MAX_ATTEMPTS`, `CONSUMER_RETRY_BASE_MS`, `IDENTITY_JWKS_URL`, `JWT_ISSUER`, `JWT_AUDIENCE`, `IDENTITY_TOKEN_URL`, `M2M_CLIENT_ID`, `M2M_CLIENT_SECRET`, `BOOKING_CORE_INTERNAL_URL`, `IDENTITY_INTERNAL_URL`, `IDENTITY_CACHE_TTL_SECONDS`, `SUPER_ADMIN_USER_IDS`, `SMTP_HOST`, `SMTP_PORT`, `MAIL_FROM`, `EMAIL_DISPATCH_INTERVAL_MS`, `EMAIL_MAX_ATTEMPTS`, `METRICS_TOKEN`, `CORS_ORIGINS`, `SOCKET_ALLOWED_ORIGINS`.

## Chưa làm trong service này

Compose, route gateway `/api/notifications` và component CI thuộc luồng hạ tầng (E).

Bản ghi đã xoá mềm chưa có hạn dọn (TTL). Nếu thêm TTL theo `deletedAt`, hạn phải dài hơn thời gian một event còn có thể bị giao lại mà không có `inbox_events` tương ứng.
