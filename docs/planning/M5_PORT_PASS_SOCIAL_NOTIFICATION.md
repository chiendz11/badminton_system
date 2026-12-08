# Kế hoạch port Chợ Pass · PayOS · Chat 1-1 · Notification sang repo mới

Phạm vi: các task W08-N2, W09-N2, W10-N2 của Thành viên 5 (xem `docs/planning/ke_hoach_badminton_de_hieu.csv`).
Nguồn kế thừa: repo cũ `Badminton_manager_microservices` @ `484d381` (`BM/services/booking_service`, `social_service`, `notification_service`, `Frontend/src`).

## 1. Nguyên tắc port

Code cũ là **bản nháp nghiệp vụ, không phải code để chép**. Nó thiếu transaction, thiếu kiểm quyền và không idempotent. Repo mới đã có contract chi tiết hơn. Vì vậy:

- **Contract trong `contracts/` là chuẩn.** Code cũ chỉ dùng để tham khảo luồng UX và câu chữ tiếng Việt.
- Pass và Payment là **module bên trong `booking-core`** (ADR-004), viết bằng Prisma/Postgres và theo khuôn `modules/bookings` (`BookingTransactions.run` + advisory lock + outbox trong cùng tx).
- Social và Notification là **service NestJS + Mongo mới**, theo khuôn `services/content-service` (Mongo, JWT) và `services/booking-core` (health/metrics, helmet, ValidationPipe).
- Event đi qua outbox → RabbitMQ topic `badminton.events`, với routing key = `type`. Envelope phải đúng `contracts/events/domain-event.schema.json`.
- Giữ nguyên luật **Strict No-Cancel 403**: không route nào được hủy booking CONFIRMED.

## 2. Quyết định nghiệp vụ dùng khi port

| # | Quyết định | Lý do |
|---|---|---|
| D1 | Trạng thái PassPost là `ACTIVE → SOLD / CANCELLED / EXPIRED` theo contract. **Không** thêm `PASS_PENDING/PASS_CLAIMED` vào Booking. | Contract, ADR-004 và event `pass-closed` đều dùng bộ này. |
| D2 | Chuyển nhượng do **người bán** chọn một người đã bấm quan tâm (`POST /pass-posts/{id}/transfer {receiverUserId}`). Tiền giữa người bán và người mua tự thỏa thuận ngoài hệ thống. | Giống luồng cũ và contract. Escrow nằm ngoài phạm vi. |
| D3 | Cổng `PAYMENT_NOT_SETTLED` trong pass-eligibility **chưa bật**. | ADR-004: chỉ bật sau khi cutover payment. |
| D4 | Chủ hiện tại của booking lưu ở cột mới `Booking.ownerUserId` (backfill từ `Reservation.userId`). Mọi chỗ đọc "booking của tôi" và kiểm chủ dùng cột này. `Reservation.userId` giữ nguyên là người tạo, để không phá idempotency. | Transfer không được đổi bản ghi reservation gốc. |
| D5 | Mỗi booking chỉ có tối đa một bài **ACTIVE** (partial unique index). Bài CANCELLED/EXPIRED không chặn việc đăng lại. | Sửa bug cũ: unique cứng gây lỗi 500. |
| D6 | `expiresAt` = giờ bắt đầu slot sớm nhất − 60 phút, **tính theo giờ VN** (`Asia/Ho_Chi_Minh`). Có worker quét bài quá hạn → EXPIRED + `booking.pass-closed.v1`. | Sửa bug cũ dùng TZ của server và job không có handler. |
| D7 | Thanh toán PayOS chỉ áp dụng cho **booking của chính mình** (`/payments/checkout {bookingId}`), số tiền do server tính. Webhook PayOS raw được xác minh chữ ký trong booking-core, rồi đi qua cùng luồng xử lý với `verified-events`. | SYSTEM_CONTRACTS §Payment. |
| D8 | Chat có hai loại: `PASS_BOOKING` (mở từ bài pass, cặp seller/buyer là unique, khóa ghi khi bài SOLD/CANCELLED/EXPIRED) và `PRIVATE` (giữa bạn bè, có friendship như code cũ). | Contract social + ADR-005. |
| D9 | Thông báo trên web **đẩy realtime** qua Socket.IO namespace `/notifications`, path `/notification-socket` (`contracts/sockets/notification-event.schema.json`): `notification.created` sau khi lưu bản IN_APP, `notification.read-state` khi kết nối và sau read/read-all. Chuông cập nhật badge tức thì kèm toast (URGENT nổi bật); trang `/notifications` chèn mới lên đầu. **Poll `GET /notifications/unread-count` chỉ là dự phòng**: một lần khi mở, sau đó 2 phút/lần và chỉ khi socket mất kết nối. | Poll 30 giây chậm và tốn request. Path riêng để không đụng `/socket.io` của social. Đẩy là best effort sau khi lưu, nên không ảnh hưởng ACK của consumer. |
| D10 | Email chỉ gửi cho thông báo `URGENT` (qua Mailpit SMTP khi chạy local). | W10-N2 DoD. |

## 3. Chia việc (mỗi luồng một nhánh con, merge vào `feat/m5-pass-social-notification`)

| Luồng | Nhánh | Phạm vi | Phụ thuộc |
|---|---|---|---|
| **A. Pass core** | `feat/m5-pass-core` | `services/booking-core`: Prisma model + migration (`PassPost`, `PassInterest`, `PassTransfer`, `Booking.ownerUserId`), module `pass-posts` với đủ endpoint contract, pass-eligibility, worker hết hạn, 4 event `booking.pass-*`, endpoint internal cho Social, scope M2M mới, integration test (concurrency transfer). | — |
| **B. Payment core** | `feat/m5-payment-core` | `services/booking-core`: `PaymentAttempt` + migration, adapter PayOS (`@payos/node`, có cổng giả để test), `/payments/checkout`, `/payments/{id}`, `/internal/booking/payments/verified-events`, webhook raw PayOS, event `booking.payment-reconciliation.v1`, test idempotent. | Sau A (cùng schema Prisma) |
| **C. Social service** | `feat/m5-social-service` | `services/social-service` từ đầu: REST theo `contracts/social/openapi.json`, Socket.IO `/social` theo `contracts/sockets/social-event.schema.json`, JWT handshake, PASS_BOOKING gọi Core internal, consume `booking.pass-transferred/closed` → khóa ghi, phát `social.message-created.v1` và `social.friendship-*`. | Interface của A (mục 4) |
| **D. Notification service** | `feat/m5-notification-service` | `services/notification-service` từ đầu: consumer `badminton.events` (dedupe, retry, DLQ `notification.dlq`), map event → người nhận, REST theo `contracts/notification/openapi.json`, email URGENT qua SMTP. | — |
| **E. Hạ tầng** | trên nhánh tích hợp | `compose.yml` (redis, social, notification, booking-core dùng chung RabbitMQ), route gateway `/api/social`, `/api/notifications`, `/api/booking/pass-posts|payments`, webhook PayOS public, `.github/ci/components.yml`, proxy `/socket.io` (social) và `/notification-socket` (notification) ở web vite/nginx. | Sau A, C, D |
| **F. Web UI** | `feat/m5-web-ui` | `apps/web`: trang `/pass-market` (chợ + tin của tôi + người quan tâm + chuyển nhượng), modal Đăng pass từ `/my-bookings`, nút Nhắn tin → chat, trang chat, chuông thông báo, trang thanh toán PayOS. Port UX và câu chữ từ `Frontend/src` cũ. | Sau E |

Đợt 1 chạy song song **A, C, D**. Đợt 2 gồm **B**, sau đó **E**, rồi **F**.

## 4. Interface giữa các luồng (cố định trước để làm song song)

- **Core → Social, internal:** `GET /internal/booking/pass-posts/{postId}` → `{id, bookingId, sellerUserId, status, expiresAt}`. Guard `InternalTokenGuard` + scope `booking:pass-posts:read`, audience `badminton-booking-core-api`. Luồng A thêm scope vào `packages/auth-contracts/src/m2m.ts`, client `social-service` vào `M2M_CLIENTS_JSON`, và endpoint này vào `contracts/booking/openapi.json`.
- **Event Social nghe:** `booking.pass-transferred.v1` `{transferId, postId, bookingId, fromUserId, toUserId}`, `booking.pass-closed.v1` `{postId, status}`. Bài sang SOLD do transfer chỉ phát `pass-transferred`, không phát thêm `pass-closed`.
- **Notification nghe:** cả 23 event type trong `domain-event.schema.json`. Bảng người nhận theo `docs/services/notification-service.md`.
- **Cổng nội bộ:** social `3004`, notification `3006` (theo `servers` trong contract).
- **Env RabbitMQ:** `RABBITMQ_URL`, `RABBITMQ_EXCHANGE=badminton.events` (giống booking-core).

## 5. Tiêu chí xong (lấy từ DoD của W08–W10)

- Người lạ đọc hoặc ghi phòng chat của người khác → bị từ chối (REST 403, socket `error`).
- Bắn cùng một event 2 lần → chỉ có 1 thông báo theo `(eventId, recipientUserId, channel)`.
- Bắn lại webhook PayOS → không nhân đôi giao dịch, không cộng tiền hai lần.
- A đăng pass, B bấm Nhắn tin → mở đúng phòng 1-1. Gọi lại thì trả về đúng phòng đó.
- Hai request transfer chạy đồng thời → chỉ 1 thành công, request còn lại 409. Cả người bán và người mua đều nhận thông báo.
- Mỗi service mới đạt đủ `lint`, `typecheck`, `test:unit`, `test:contract`, `test:integration`, `build` theo `check_node_contract.mjs`.

## 6. Không làm trong đợt này

Escrow giữa người mua và người bán, refund, broadcast/urgent trên Admin UI, Redis adapter cho Socket.IO khi chạy nhiều replica, triển khai AWS (W12).
