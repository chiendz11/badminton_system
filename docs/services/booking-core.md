# Booking Core: kiến trúc và cách chạy

## Nguồn chuyển đổi

Đã tham khảo repo `chiendz11/Badminton_manager_microservices`, nhánh `master`, commit `484d381e873f513ed4faa4413407502112f4885d`:

| Nguồn cũ                                                                      | Nơi triển khai mới                                                                                    |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `BM/services/center_service`: center/court/pricing, ownership                 | `services/booking-core/src/modules/{centers,courts,pricing}` và Prisma                                |
| `BM/services/booking_service`: daily/fixed booking, hold, giờ trống, discount | `src/modules/{availability,reservations,bookings}`, `src/common/domain`, `packages/booking-contracts` |
| `Frontend/src/pages/Booking.jsx`, `components/bookingTable.jsx`               | `apps/web/src/features/{centers,booking}`                                                     |
| `Admin/src/pages/CreateFixedBooking.jsx` và quản lý center/court              | `apps/admin/src/features/{centers,booking}`                                                           |

Backend được viết lại theo Nest/Prisma/TypeScript, giữ nghiệp vụ liên quan, không sao chép cả microservice tree. Web/Admin lấy lại JSX/CSS/ảnh và client từ repo gốc theo LEGACY_UI.md. Không di chuyển dữ liệu MongoDB hoặc thông tin khách hàng thật. Seed là dữ liệu tổng hợp. Repo cũ và các thay đổi local của nó được giữ nguyên.

Các slot vẫn là một giờ, giờ Việt Nam UTC+7. API dùng phút từ đầu ngày (`300` = 05:00, `1020` = 17:00), khoảng giá `[startMinute,endMinute)` và UUID mới. Payload Mongo/ObjectId và hour arrays cũ không tương thích trực tiếp. Giới hạn đặt trước 90 ngày; fixed tối đa 60 ngày có lịch; giữ chỗ tối đa 5 yêu cầu/người, TTL mặc định 300 giây (30–900), luôn cắt ở thời điểm bắt đầu slot đầu tiên.

Giảm giá kế thừa: loyalty >=2000 điểm giảm 5%, >=4000 giảm 10%; đặt >=2 sân thêm 5%. Backend tính VND và snapshot base/discount/total, không tin giá do browser gửi. Loyalty lấy từ claim đã ký bởi Identity; lịch cố định tạo hộ khách chưa tra điểm của khách khác, nên hiện chỉ áp dụng giảm nhiều sân cho trường hợp này. Cần ghép Identity lookup nếu muốn giữ cả discount loyalty khi quản lý đặt hộ; không cho client tự khai báo điểm.

Cấu trúc hiện tại và quy tắc thêm tính năng được mô tả trong [ARCHITECTURE.md](ARCHITECTURE.md).

## Transaction boundary

`Center`, `Court`, `PricingBand`, `Reservation`, `SlotAllocation`, `Booking`, `BookingSeries`, `PassPost`, `PassInterest`, `PassInterestNotice`, `PassTransfer`, `PaymentAttempt`, `PaymentProviderEvent`, `OutboxEvent` cùng nằm trong PostgreSQL. SlotAllocation giữ cả hold và booking confirmed. Các mutation dùng advisory lock theo center; khóa actor giới hạn hold và khóa idempotency chống retry tạo trùng. SQL `slot_no_overlap` dùng GiST exclusion để bảo vệ invariant cả khi ghi ngoài application. Database cần quyền tạo extension `btree_gist` trong migration đầu tiên.

Reservation đi từ `HELD` sang `CONFIRMED`, `CANCELLED` hoặc `EXPIRED`. Confirm quá hạn trả 410 sau khi đã commit cleanup; worker chạy mỗi 15 giây. Khách hàng có thể hủy giữ chỗ tạm thời (chưa thanh toán) thông qua `DELETE /api/v1/reservations/:id` để giải phóng slot ngay lập tức. Với booking đã `CONFIRMED`, theo đúng thiết kế legacy repo và quy định bảo vệ giao dịch: **tuyệt đối không hỗ trợ hủy đối với bất kỳ vai trò nào (kể cả user, center_manager hay super_admin)** do hệ thống không có nghiệp vụ hoàn tiền (refund); bất kỳ request nào gửi tới `POST /api/v1/bookings/:id/cancel` đều bị chặn với mã HTTP 403 Forbidden. Khách hàng không có nhu cầu sử dụng bắt buộc phải sang nhượng qua **Chợ Pass Sân (Pass Marketplace)**. Đặt cố định tạo tất cả occurrence trong một transaction; xung đột bất kỳ ngày nào trả 409 và hoàn tác cả chuỗi. Giá đã chốt không đổi khi quản lý sửa bảng giá. Tạm đóng sân/trung tâm bị từ chối khi còn allocation tương lai.

`booking.confirmed.v1` (đơn đặt sân thường), `booking.series-confirmed.v1` (chuỗi lịch cố định 1–60 ngày), `booking.center-assigned.v1` (gán/đổi quản lý hoặc trạng thái hoạt động cơ sở) và `booking.reminder.v1` (nhắc lịch `T-24h` / `T-2h` ghi nhận qua `BookingReminder` chống trùng) được ghi vào `OutboxEvent` cùng transaction. `OutboxRelayWorker` đọc các dòng chưa publish khi có `RABBITMQ_URL` và đẩy qua RabbitMQ topic exchange `badminton.events` (mặc định) với publisher confirm, giữ nguyên `event.id` qua retry; `booking.cancelled.v1` vẫn giữ trong schema baseline nhưng đã deprecated do khóa hủy booking đã xác nhận.

Các endpoint nội bộ `/internal/booking/centers/:centerId/{ownership,customers,eligibility}` chỉ nhận M2M Bearer JWT với audience `badminton-booking-core-api` và scope riêng theo route. Chúng không đi qua API Gateway. Booking Core dùng client credential riêng để gọi Identity, kiểm tra tài khoản hiện tại và xác minh `managerId`. Xem [scope và cấu hình OAuth 2.0](identity-service.md#8-oauth-20-cho-giao-tiếp-nội-bộ).

## Chợ Pass sân

Module `src/modules/pass-posts` (ADR-004). Contract: các path `/pass-posts*` và `/bookings/{id}/pass-eligibility` trong `contracts/booking/openapi.json`.

- **Chủ booking hiện tại** là `Booking.ownerUserId` (kèm `ownerUserName`). `Reservation.userId` giữ nguyên là người tạo để không phá idempotency của giữ chỗ. Lịch sử cá nhân, xem chi tiết, ẩn lịch sử, nhắc lịch và các endpoint internal `customers`/`eligibility` đều đọc theo `ownerUserId`.
- **Vòng đời bài:** `ACTIVE → SOLD | CANCELLED | EXPIRED`. Mỗi booking có tối đa một bài `ACTIVE` (partial unique index `PassPost_one_active_per_booking`). Bài đã đóng không chặn đăng lại.
- **Hạn bài:** `expiresAt` = giờ bắt đầu slot sớm nhất − 60 phút, tính theo giờ VN (slot là phút từ 0h, ví dụ slot `600` ngày `2030-01-08` hết hạn lúc `2030-01-08T02:00:00Z`). `PassExpiryWorker` quét mỗi `PASS_EXPIRY_POLL_MS` (mặc định 60 giây) và chuyển bài quá hạn sang `EXPIRED`. Trước khi worker chạy, API đã trả trạng thái `EXPIRED` cho bài quá hạn và chặn mọi thao tác ghi.
- **Điều kiện:** đăng bài cần đúng chủ, booking `CONFIRMED`, chưa tới hạn, chưa có bài `ACTIVE`. Quan tâm và bỏ quan tâm đều cần bài còn mở (`ACTIVE`, chưa quá hạn); bài `SOLD`/`CANCELLED`/`EXPIRED` trả 409 cho cả hai, nên danh sách quan tâm của bài đã đóng giữ nguyên. Quan tâm cần người khác người bán. PUT/DELETE quan tâm đều idempotent. `resalePrice` là số nguyên 0..2147483647 (cột int4); gửi `null` cho `resalePrice`/`description` (khi đăng hoặc sửa) trả 400. Chỉ người bán xem được danh sách quan tâm. Chưa bật cổng `PAYMENT_NOT_SETTLED`.
- **Chuyển nhượng:** người bán chọn một người đã quan tâm, tài khoản người nhận phải còn hoạt động theo Identity. Trong một transaction có advisory lock theo trung tâm: CAS bài `ACTIVE`+`version` → `SOLD`, đổi `ownerUserId` có điều kiện, xóa dấu nhắc lịch cũ để chủ mới nhận nhắc, ghi `PassTransfer` và outbox. Cùng transaction đó, dưới advisory lock thanh toán của booking (`payment-booking:{bookingId}`, cùng khoá với checkout và webhook), mọi `PaymentAttempt` `PENDING` của booking (link PayOS người bán đang mở) chuyển `EXPIRED`: chủ mới checkout được ngay, lịch sử người bán không còn `pendingPayment`. Nếu sau đó PayOS báo đã trả cho link cũ, sự kiện rơi vào nhánh đối soát (attempt `REQUIRES_RECONCILIATION`, outbox `booking.payment-reconciliation.v1`), booking không sang `PAID` và không phát `booking.payment-succeeded.v1` cho người bán cũ. Slot không đổi. Hai yêu cầu đồng thời thì chỉ một thành công, yêu cầu còn lại nhận 409. Đăng bài và chuyển nhượng bắt buộc `Idempotency-Key`.
- **Event:** `booking.pass-created.v1`, `booking.pass-interest-added.v1` (chỉ lần đầu một người quan tâm một bài; bảng `PassInterestNotice` ghi người đã được báo, nên bỏ rồi quan tâm lại vẫn lưu trạng thái quan tâm nhưng không phát event lần nữa), `booking.pass-transferred.v1`, `booking.pass-closed.v1` (`CANCELLED`/`EXPIRED`). Bài sang `SOLD` chỉ phát `pass-transferred`.
- **Sửa bài:** `PATCH /pass-posts/{postId}` body `{resalePrice?, description?}` (ít nhất một trường, cùng luật như lúc đăng; `description` rỗng là xoá ghi chú). Chỉ người bán, chỉ khi bài `ACTIVE`; bài đã quá hạn được chuyển `EXPIRED` (phát `pass-closed`) rồi trả 409. Dùng chung advisory lock theo trung tâm và CAS `version` với chuyển nhượng/huỷ, nên sửa không đè lên chuyển nhượng. Có thay đổi thì `version` tăng 1. Không phát event riêng cho việc sửa.
- **View booking của chủ** (`GET /bookings/me`, và `GET /bookings/{id}` khi người gọi là chủ) có thêm `passPost {id, status, resalePrice, interestCount}` (bài mới nhất do chính chủ hiện tại đăng, bài quá hạn báo `EXPIRED`) và `pendingPayment {paymentAttemptId, expiresAt, checkoutUrl}` (link PayOS còn `PENDING`, chưa hết hạn, booking vẫn `UNPAID`). Quản lý trung tâm không nhận hai trường này. Web dùng chúng để hiện trạng thái pass và đếm ngược thanh toán trong lịch sử.
- **Internal cho Social:** `GET /internal/booking/pass-posts/{postId}` trả `{id, bookingId, sellerUserId, status, expiresAt}`, cần M2M scope `booking:pass-posts:read` (client `social-service`).
- Luật Strict No-Cancel không đổi: chủ mới cũng không hủy được booking đã `CONFIRMED`.

## Thanh toán PayOS

Module `src/modules/payments`. Contract: `/payments/checkout`, `/payments/{paymentAttemptId}`, `/payments/payos/webhook`, `/internal/booking/payments/verified-events` trong `contracts/booking/openapi.json`.

- **Gắn vào đâu:** thanh toán cho booking đã `CONFIRMED` của chính chủ hiện tại (`Booking.ownerUserId`). Luồng giữ chỗ → xác nhận, luật Strict No-Cancel và chợ pass không đổi. `Booking.paymentStatus` (`UNPAID`/`PAID`, kèm `paidAt`) tách khỏi `status`: `CONFIRMED` không có nghĩa đã trả tiền (BR-22). API booking trả thêm `paymentStatus`.
- **Checkout:** cần `Idempotency-Key`. Kiểm chủ booking (403), booking `CONFIRMED`, `UNPAID`, chưa tới giờ chơi (409). Số tiền là `Reservation.totalPrice` do Core tính, body chỉ có `bookingId`. Tạo `PaymentAttempt` `PENDING` trong transaction (khóa theo booking, `orderCode` = giây epoch × 1000 + (sequence `PaymentAttempt_orderCode_seq` mod 1000), để các stack dùng chung một kênh PayOS không trùng mã; PayOS báo mã đã tồn tại (code 231) thì đổi mã và thử lại tối đa 3 lần), rồi gọi PayOS **ngoài** transaction và lưu `checkoutUrl`. Hạn = `now + PAYMENT_ATTEMPT_TTL_SECONDS` (mặc định 900, 60–3600), không quá giờ bắt đầu. Cùng key trả lại cùng attempt; key khác mà đang có attempt `PENDING` còn hạn của cùng người thì trả lại attempt đó. Mỗi booking có tối đa một attempt `PENDING` (partial unique index). PayOS lỗi: attempt sang `FAILED`, key được giải phóng để thử lại, trả 503.
- **Cấu hình:** `PAYOS_CLIENT_ID`, `PAYOS_API_KEY`, `PAYOS_CHECKSUM_KEY`, `PAYOS_RETURN_URL`, `PAYOS_CANCEL_URL`. Thiếu một biến thì app vẫn chạy, checkout và webhook trả 503. Adapter dùng `@payos/node` v2 qua token `PAYMENT_PROVIDER`; test thay bằng adapter giả ký/verify bằng chính SDK.
- **Webhook PayOS** `POST /api/v1/payments/payos/webhook`: public, không JWT. Gateway phải route path này trước middleware xác thực (hoặc đi thẳng từ ingress). Chữ ký sai hoặc thiếu trả 400. Chữ ký PayOS chỉ phủ `data`, nên kết quả chỉ lấy từ `data.code` đã ký (`"00"` là đã trả, mã khác là thất bại); `code`/`success`/`desc` ở ngoài bị bỏ qua. Body không phải JSON trả 400 với thông điệp chung, body quá 100 kB trả 413 (áp cho mọi route của Booking Core; filter lỗi chung giữ mã 4xx của lỗi từ body parser thay vì trả 500). Dữ liệu đã xác minh được đổi sang `VerifiedPaymentEvent` (`providerEventId = payos:{orderCode}:{reference}`) rồi đi cùng đường với endpoint internal. Sự kiện hợp lệ, kể cả bản lặp, luôn trả 200 để PayOS không retry. `orderCode` lạ có chữ ký đúng (ví dụ lần PayOS thử webhook) trả 200 `ignored`. Bản lặp cùng `providerEventId` nhưng khác nội dung đã ký giữ kết quả đầu và ghi log cảnh báo `payment.webhook.conflict`.
- **Áp dụng sự kiện:** một transaction: dedupe theo `PaymentProviderEvent.providerEventId` (unique), `PENDING` → `SUCCEEDED`/`FAILED`, `Booking.paymentStatus = PAID`. Đến sau hạn (attempt `EXPIRED` hoặc quá `expiresAt`), lệch tiền/tiền tệ, hay trả thêm cho attempt đã xong → attempt `REQUIRES_RECONCILIATION`, ghi outbox `booking.payment-reconciliation.v1`, **không** đổi booking. Khi attempt chuyển `PENDING` → `SUCCEEDED` và booking vừa được đánh dấu `PAID`, cùng transaction ghi outbox `booking.payment-succeeded.v1` (payload `{paymentAttemptId, bookingId, userId, amount, currency:"VND", paidAt}`, `aggregateId` = `paymentAttemptId`). Bản lặp (cùng `providerEventId`) và mọi nhánh đối soát không phát event này, nên mỗi lần thanh toán thành công có đúng một event. Notification Service dùng nó để báo "Thanh toán thành công" cho người trả.
- **Internal** `POST /internal/booking/payments/verified-events`: M2M scope `booking:payments:write`, chỉ cho adapter tin cậy, không qua gateway. Cùng `providerEventId` khác nội dung trả 409.
- **Xem trạng thái:** `GET /payments/:id` cho người trả, chủ hiện tại, quản lý trung tâm của booking hoặc `super_admin`; người khác nhận 404 giống id không tồn tại (không lộ attempt có tồn tại). Luôn có `expiresAt`. Người trả hoặc chủ hiện tại nhận thêm `booking {id, centerName, date, courts:[{name, slots}], amount}` để trang kết quả hiện chi tiết đơn; quản lý không nhận.
- **Hết hạn:** `GET /payments/:id` báo `EXPIRED` ngay khi quá hạn; `PaymentExpiryWorker` chuyển hẳn sang `EXPIRED` mỗi `PAYMENT_EXPIRY_POLL_MS` (mặc định 60 giây).
- **Nhận webhook thật khi chạy local:** điền `NGROK_AUTHTOKEN` và `NGROK_DOMAIN` (domain cố định của tài khoản ngrok) vào `.env`, rồi chạy `docker compose --profile payos-tunnel up -d`. Tunnel trỏ vào gateway, không trỏ thẳng Core, nên `/internal/*` không ra được internet. Trên dashboard PayOS, đặt webhook URL là `https://<NGROK_DOMAIN>/api/booking/payments/payos/webhook`. Xem request đi qua tunnel ở `http://localhost:4040`.
- **Chưa làm:** hoàn tiền, hủy link PayOS, cổng `PAYMENT_NOT_SETTLED` của chợ pass, màn đối soát.

## Phân quyền và Identity

Backend nhận JWT RS256: `sub`, `role` (`user`, `center_manager`, `super_admin`), `name` tùy chọn, `loyaltyPoints` tùy chọn; kiểm tra chữ ký bằng JWKS của Identity và yêu cầu `exp`, `authVersion`, issuer, audience hợp lệ. Không tin `x-user-id`/role headers. Khách hàng (`user`) chỉ xem được danh sách và chi tiết booking của chính mình, có quyền hủy giữ chỗ `HELD` (`DELETE /reservations/:id`); không có bất kỳ vai trò nào (kể cả quản lý cơ sở hay admin) có quyền hủy booking đã `CONFIRMED`; `center_manager` quản lý trung tâm được gán; `super_admin` tạo trung tâm và quản lý toàn bộ hệ thống.

Ở môi trường development, đăng nhập bằng tài khoản demo đã seed qua Identity. Các route nghiệp vụ xác minh User JWT và kiểm tra quyền tài khoản hiện tại. Các route nội bộ xác minh M2M JWT riêng.

## Chạy bằng Node

Cài và chọn Node 22 bằng công cụ quản lý phiên bản của máy, rồi cài pnpm 10.25.0.

```bash
pnpm install --frozen-lockfile
cp services/booking-core/.env.example services/booking-core/.env
cp services/api-gateway/.env.example services/api-gateway/.env
cp apps/web/.env.example apps/web/.env
cp apps/admin/.env.example apps/admin/.env
docker compose up -d postgres
pnpm --filter @badminton/booking-core prisma:generate
pnpm --filter @badminton/booking-core prisma:migrate:deploy
pnpm --filter @badminton/booking-core seed
pnpm dev:core
```

Chạy thêm `pnpm dev:gateway` (8081), `pnpm dev:web` (5173), `pnpm dev:admin` (5174) ở các terminal riêng. Vite proxy `/api`, `/graphql` và socket đến `DEV_API_GATEWAY_URL` (mặc định 8081). Các màn hình gốc không gọi trực tiếp Booking Core 3000. Shared packages build qua `prepare` khi install; sau khi sửa package dùng `pnpm --filter './packages/**' build`. Seed idempotent, không reset giá/booking đã sửa.

## API chính

Contract: `contracts/booking/openapi.json`; DTO và example schemas đi cùng, event schemas trong `contracts/events`.

| Endpoint                                                                                  | Chức năng                             |
| ----------------------------------------------------------------------------------------- | ------------------------------------- |
| `GET /api/v1/centers`, `GET /api/v1/centers/:id`                                          | Catalogue và tìm kiếm/phân trang      |
| `GET /api/v1/centers/:id/availability?date=YYYY-MM-DD`                                    | Lịch một ngày                         |
| `POST /api/v1/reservations`                                                               | Giữ slot; bắt buộc Idempotency-Key    |
| `POST /api/v1/reservations/:id/confirm`, `DELETE /api/v1/reservations/:id`                | Xác nhận/bỏ hold                      |
| `GET /api/v1/bookings/me`, `GET /api/v1/bookings/me/stats`                                | Lịch sử/thống kê cá nhân              |
| `POST /api/v1/bookings/:id/cancel`                                                        | Không hỗ trợ hủy booking đã xác nhận (từ chối HTTP 403 Forbidden cho mọi vai trò)   |
| `POST /api/v1/availability/fixed`, `POST /api/v1/bookings/fixed`                          | Preview toàn range/tạo lịch cố định   |
| `GET/POST /api/v1/pass-posts`, `GET/PATCH/DELETE /api/v1/pass-posts/:id`                  | Chợ pass: danh sách, đăng, xem, sửa, hủy |
| `PUT/DELETE /api/v1/pass-posts/:id/interest`, `GET .../interests`, `POST .../transfer`    | Quan tâm, danh sách quan tâm, chuyển nhượng |
| `GET /api/v1/bookings/:id/pass-eligibility`                                               | Booking có đăng pass được không       |
| `POST /api/v1/payments/checkout`, `GET /api/v1/payments/:id`                              | Tạo phiên PayOS, xem trạng thái       |
| `POST /api/v1/payments/payos/webhook`                                                     | Webhook PayOS (public, kiểm chữ ký)   |
| `POST/PATCH /api/v1/centers[/:id]`, `POST/PATCH .../courts[/:courtId]`, `PUT .../pricing` | Quản lý centre/court/giá              |
| `GET /api/v1/centers/:id/bookings`                                                        | Lịch của trung tâm, chỉ manager/admin |

Date là lịch VN thực sự tồn tại, body không chấp nhận field thừa. Idempotency-Key 8–128 ký tự chữ/số/underscore/hyphen; replay cùng nội dung trả cùng kết quả, đổi nội dung trả 409. Lỗi có `requestId`, không trả stack/secret. Core nhận external user ID/name khi quản lý tạo lịch cố định; Admin nhận directory từ host. Fixed DTO hỗ trợ `occurrences` với sân/giờ khác nhau theo ngày, tối đa 60 ngày và 8 sân/ngày; toàn chuỗi vẫn một transaction. `GET /api/v1/bookings` là danh sách quản lý theo quyền centre, `GET /api/v1/bookings/:id` kiểm tra owner/manager, `DELETE /api/v1/bookings/:id` chỉ chủ booking được ẩn history, giữ audit/outbox. `GET /api/v1/reservations` chỉ trả hold chưa hết hạn của actor. Migration gateway compatibility thêm centre map/file metadata và hiddenAt; không migrate dữ liệu MongoDB cũ.

## Triển khai tiếp

Compose commit là local development. Để triển khai cần tạo PostgreSQL/secret riêng, chạy migration job, seed chỉ khi cần dữ liệu demo, dùng NODE_ENV=production, đặt IDENTITY_JWKS_URL trỏ tới Identity, issuer/audience đúng, METRICS_TOKEN riêng và CORS_ORIGINS cụ thể. API runtime image chạy user `node`, chỉ mang Prisma Client đã generate; Prisma CLI/npm/yarn không nằm trong runtime image. Migration/seed dùng build target riêng; frontend/admin không có demo auth. Nginx template nhận `API_GATEWAY_URL` khi container start và proxy gateway adapter của workspace; cấu hình runtime upstream riêng theo môi trường.

Không bật lại AI/Identity/Commerce CI cho đến khi có source, lockfile và test thật. Không có escrow, hoàn tiền, tích điểm sau thanh toán hoặc migration dữ liệu cũ trong phạm vi nhánh này.
