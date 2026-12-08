# social-service

Kết bạn (`Friendship`), tìm bạn bè theo tên (Meilisearch) và chat 1-1 realtime (`PRIVATE` giữa bạn bè, `PASS_BOOKING` giữa người bán và người hỏi mua một bài pass). NestJS 11 + MongoDB + Socket.IO. Cổng `3004`.

- Contract REST: [`contracts/social/openapi.json`](../../contracts/social/openapi.json) (base `http://social-service:3004/api/v1`, Gateway `/api/social/*`).
- Contract socket: [`contracts/sockets/social-event.schema.json`](../../contracts/sockets/social-event.schema.json).
- Event: [`contracts/events/domain-event.schema.json`](../../contracts/events/domain-event.schema.json).
- Quyết định: [ADR-005](../../docs/week-5/adr/ADR-005.md), [kế hoạch M5 D8](../../docs/planning/M5_PORT_PASS_SOCIAL_NOTIFICATION.md).

## Chạy

```bash
pnpm install                      # ở gốc repo
cp services/social-service/.env.example services/social-service/.env
pnpm --filter @badminton/social-service dev
docker build -f services/social-service/Dockerfile .   # từ gốc repo
```

Kiểm tra (trong `services/social-service`): `pnpm lint`, `pnpm typecheck`, `pnpm test:unit`, `pnpm test:contract`, `pnpm test:integration` (cần Docker: dùng Testcontainers `mongo:8`, `rabbitmq:3-management-alpine` và `getmeili/meilisearch:v1.10`), `pnpm build`.

## HTTP

| Method | Path (sau `/api/v1`) | Quy tắc |
| --- | --- | --- |
| GET | `/friendships` | Quan hệ của chính actor (cả hai chiều), cursor `{items,nextCursor}`. Mỗi mục có `requesterDisplayName`, `targetDisplayName` (xem "Tên hiển thị") |
| POST | `/friendships` | `Idempotency-Key` bắt buộc. `targetUserId` phải là UUID của Identity (trim, so sánh chữ thường; sai định dạng → `400 VALIDATION_FAILED`; id của chính mình dù viết hoa → `400 SELF_FRIENDSHIP`). Người nhận phải có trong chỉ mục `users` và `isActive` → không có/bị khóa → `404 USER_NOT_FOUND`; chỉ mục (Meilisearch) lỗi/không cấu hình → **`503 DIRECTORY_UNAVAILABLE`, không lưu gì** (đóng an toàn: thà không gửi được lời mời còn hơn tạo lời mời tới id ma). Mỗi người tối đa **100** lời mời mình gửi còn `PENDING`; quá → `429 TOO_MANY_PENDING_REQUESTS` `details {limit}` (gửi lặp lời mời đang có không tính). Lặp lại lời mời của chính mình trả lời mời cũ; quan hệ khác đã tồn tại → `409 FRIENDSHIP_EXISTS` kèm `details {friendshipId,status}` |
| PUT | `/friendships/{id}/accept` | Chỉ target; idempotent; requester → 403, người ngoài → 404. Cập nhật có điều kiện `status=PENDING`: lời mời bị requester huỷ giữa lúc đọc và ghi → `404 FRIENDSHIP_NOT_FOUND`, đổi sang trạng thái khác → `409 FRIENDSHIP_STATE_CHANGED`. Mở lại phòng PRIVATE của cặp (`writeAllowed=true`, phát `conversationUpdated`) |
| PUT | `/friendships/{id}/decline` | `Idempotency-Key` bắt buộc. Chỉ target, chỉ khi `PENDING` → `204`; requester → `403 FRIENDSHIP_DECLINE_FORBIDDEN`, người ngoài/id lạ → `404`, đã `ACCEPTED` → `409 FRIENDSHIP_NOT_PENDING`; requester vừa huỷ lời mời → `404` (không trả `204`). Lời mời bị **xoá** (không giữ `REJECTED`) nên hai bên gửi lại được |
| DELETE | `/friendships/{id}` | `Idempotency-Key` bắt buộc → `204`. `PENDING`: chỉ requester huỷ lời mời (target → `403 FRIENDSHIP_CANCEL_FORBIDDEN`, dùng decline). `ACCEPTED`: hai bên đều huỷ kết bạn được; phòng PRIVATE chuyển `writeAllowed=false` và phát `conversationUpdated`. Người ngoài/id lạ → `404`; trạng thái vừa đổi → `409 FRIENDSHIP_STATE_CHANGED` |
| PUT | `/directory/me` | Đưa chính actor vào chỉ mục tìm bạn bè từ token (`sub`, `name`, `role`); không body; idempotent → `204`. Meilisearch lỗi → `503 DIRECTORY_UNAVAILABLE` |
| GET | `/users/search?q=&limit=` | `q` bỏ ký tự điều khiển rồi trim: 2–100 ký tự **và có ít nhất 2 chữ cái/chữ số** (`\p{L}`/`\p{N}`) — `..`, `!!`, `@@` → `400 VALIDATION_FAILED` (Meilisearch coi truy vấn không có từ nào là "khớp tất cả", sẽ trả cả danh bạ), `limit` 1–20 (mặc định 10). Loại chính mình và người bị khóa. Trả `{items:[{userId, displayName, friendStatus, friendshipId?}]}`. Meilisearch lỗi → `503 DIRECTORY_UNAVAILABLE` |
| GET | `/conversations` | Chỉ phòng actor là thành viên, sắp theo `updatedAt` giảm dần. Mỗi phòng có `members [{userId, displayName}]`, `unreadCount` (tin của người khác sau cursor đọc của mình) và `lastMessage {id, senderUserId, body ≤120 ký tự, createdAt}` hoặc `null` |
| GET | `/conversations/unread-count` | `{unreadCount, conversationsWithUnread}` trên mọi phòng của actor (badge Header) |
| POST | `/conversations` | `Idempotency-Key` bắt buộc. `PRIVATE {peerUserId}`: phải là bạn bè `ACCEPTED`. `PASS_BOOKING {postId}`: xem bên dưới. Phòng đã có thì trả lại đúng phòng đó |
| GET | `/conversations/{id}/messages` | Thành viên; mới nhất trước, `nextCursor` lùi về quá khứ |
| POST | `/conversations/{id}/messages` | Thành viên + được ghi; sender lấy từ token; dedupe `clientMessageId`. `content` 1–4000 **code point** (emoji = 1, giống `maxLength` của JSON Schema), phải có ít nhất một ký tự không phải khoảng trắng → chỉ khoảng trắng → `400 VALIDATION_FAILED`. Lưu **nguyên văn** (không trim). Socket `sendMessage` dùng đúng hàm này (`isValidMessageContent`) |
| PUT | `/conversations/{id}/read` | Thành viên; `messageId` phải thuộc phòng; cursor chỉ tiến → `204` |
| GET | `/health/live`, `/health/ready` | `ready` ping Mongo, lỗi → 503. **Không** phụ thuộc Meilisearch (xem mục Tìm bạn bè) |
| GET | `/metrics` (không có prefix) | Prometheus; cần `Authorization: Bearer $METRICS_TOKEN` nếu đặt biến này |

Lỗi luôn theo `contracts/shared/error.schema.json`: `{code, message, requestId, details?}`. Có `helmet`, `ValidationPipe(whitelist, forbidNonWhitelisted, transform)`, `X-Request-Id`. Lỗi 4xx không phải của Nest (body-parser: body quá giới hạn 100 kB → `413 PAYLOAD_TOO_LARGE`, JSON hỏng → `400 VALIDATION_FAILED`, charset lạ → `415 UNSUPPORTED_MEDIA_TYPE`) giữ nguyên mã 4xx với thông điệp chung; lỗi khác vẫn là `500 INTERNAL_ERROR`.

**Không lộ phòng của người khác:** id phòng không tồn tại và phòng mình không thuộc về đều trả cùng `403 CONVERSATION_FORBIDDEN`.

## Socket.IO

Namespace `/social`, path `/socket.io`.

- Handshake: token ở `handshake.auth.accessToken` (RS256, kiểm `iss/aud/exp` qua JWKS). Token đặt trên query string → từ chối. `Origin` phải nằm trong `SOCKET_ALLOWED_ORIGINS` (thiếu Origin cũng bị từ chối). Namespace mặc định `/` bị đóng.
- Token hết hạn khi đang kết nối: server gửi `error {code: TOKEN_EXPIRED}` rồi ngắt; client phải reconnect với token mới (handshake kiểm lại từ đầu, phòng phải join lại → membership kiểm lại).
- Client → server: `joinConversation`, `leaveConversation`, `sendMessage`, `markRead`. Payload kiểm chặt theo schema (trường lạ như `senderUserId` → `VALIDATION_FAILED`). Mỗi action kiểm membership trong Mongo, không tin room đã join.
- Server → client: `messageAck` (cho socket gửi, sau khi đã lưu Mongo), `newMessage` (room của phòng chat **và** room riêng của từng thành viên, để danh sách/badge chưa đọc cập nhật cả khi chưa mở phòng; mỗi socket nhận một lần), `readReceipt` (như `newMessage`, chỉ khi cursor thật sự tiến), `conversationUpdated` (room riêng của từng thành viên), `error {code, requestId}`.
- Một replica. Redis adapter để scale ngang chưa làm (ngoài phạm vi M5).

## PASS_BOOKING

- `contextId = postId`. Phòng unique theo `(type, contextId, cặp thành viên đã sắp xếp)`; một bài có thể có nhiều người hỏi mua, mỗi người một phòng.
- Mở phòng: nếu người gọi đã có phòng với bài này → trả lại (kể cả khi bài đã đóng, phòng ở chế độ chỉ đọc). Nếu chưa → gọi Core `GET /internal/booking/pass-posts/{postId}` bằng token client-credentials (audience `badminton-booking-core-api`, scope `booking:pass-posts:read`). Seller lấy từ Core, buyer = người gọi. Seller tự mở → `400 SELF_CONVERSATION`; bài không `ACTIVE` → `409 PASS_POST_NOT_ACTIVE`; không có → `404`; Core lỗi/timeout/trả sai dạng → `503 BOOKING_CORE_UNAVAILABLE` (fail-closed).
- Khóa ghi: consume `booking.pass-transferred.v1` và `booking.pass-closed.v1` từ exchange `badminton.events` (queue `social-service.booking-events`) → mọi phòng của `postId` chuyển `writeAllowed=false` (không bao giờ mở lại) và phát `conversationUpdated`. Dedupe bằng inbox unique `(consumer, eventId)`. Envelope sai dạng bị ack và bỏ qua; lỗi tạm (Mongo) → nack để broker giao lại.
- Phòng mất event vẫn an toàn: trạng thái `ACTIVE` từ Core chỉ được tin trong `PASS_STATUS_TTL_MS` (mặc định 60 s). Quá hạn thì lần gửi tiếp theo hỏi lại Core; Core không trả lời → 503, bài đã đóng → khóa phòng và `403 CONVERSATION_READ_ONLY`.

## Tìm bạn bè (Meilisearch)

Chỉ mục được nạp từ ba nguồn: **đồng bộ toàn bộ từ Identity** (API M2M liệt kê người dùng kèm tên), **token của chính người dùng** (`PUT /directory/me`) và event `identity.user-updated.v1`:

- Index `MEILI_USERS_INDEX` (mặc định `users`), khóa chính `id`. Tài liệu: `{id, displayName, role, isActive, identityVersion?, updatedAt}`. Không lưu email, SĐT. Settings: `searchableAttributes [displayName]`, `filterableAttributes [isActive, id]`. Index và settings được tạo khi khởi động (không chặn khởi động nếu Meilisearch chưa lên) và lại trước lần gọi đầu tiên.
- `PUT /directory/me`: web gọi một lần mỗi phiên sau khi đăng nhập/refresh. Người mới → `isActive: true`, `role` từ token. Người đã có → chỉ cập nhật `displayName`; `isActive`/`role` thuộc về Identity, nên người đã bị khóa mà vẫn cầm token cũ cũng không tự mở khóa được. Lệnh chờ Meilisearch index xong mới trả `204`.
- `identity.user-updated.v1` (cùng queue `RABBITMQ_QUEUE`, thêm binding) cập nhật `isActive`/`role`. Bỏ qua bản có `version` không mới hơn `identityVersion` đã áp dụng (event đến lệch thứ tự). Event của người chưa có trong chỉ mục tạo tài liệu không có `displayName` (không ai tìm thấy) để giữ trạng thái khóa; lần đồng bộ kế tiếp điền tên. Dedupe inbox `(social-service.user-directory, eventId)`. Meilisearch lỗi → nack để broker giao lại.
- `GET /users/search`: Meilisearch lọc `isActive = true`, bỏ chính mình, rồi tính `friendStatus` từ `friendships` trong Mongo: `NONE`, `FRIENDS` (ACCEPTED), `REQUESTED` (mình gửi, đang chờ), `INCOMING` (người kia gửi mình). Cặp có quan hệ `REJECTED`/`BLOCKED` bị ẩn. Tìm không dấu (vd `nguyen` khớp `Nguyễn`) và chịu lỗi gõ nhờ Meilisearch.
- **Meilisearch lỗi/không cấu hình:** hai endpoint trên trả `503 DIRECTORY_UNAVAILABLE`; mọi REST/socket khác và `/health/ready` vẫn chạy bình thường (chọn không đưa Meilisearch vào readiness để tìm kiếm hỏng không kéo chat sập).

### Đồng bộ danh bạ từ Identity

Nguồn: `GET /internal/identity/users?cursor=&limit=500` của Identity (`IDENTITY_INTERNAL_URL`), M2M audience `badminton-identity-api`, scope `identity:users:directory-read` (token lấy bằng `createM2mTokenClient`, cùng bộ `IDENTITY_TOKEN_URL`/`M2M_CLIENT_ID`/`M2M_CLIENT_SECRET` với client Core; 401 thì tạo token source mới và thử lại một lần). Không lọc `isActive`, để người bị khóa cũng về và được ẩn. Duyệt hết trang theo `nextCursor`; Identity trả lại cursor đã dùng hoặc quá 2000 trang thì dừng với lỗi (không lặp vô hạn). Code: `src/directory/user-directory-source.ts`, `directory-snapshot.ts`, `reindex.ts`, `directory-sync.service.ts`.

Một lần đồng bộ: (1) tạo index + settings; (2) mỗi trang đọc các tài liệu đang có bằng một lệnh `getDocuments` lọc `id IN [...]` rồi ghi một lô `updateDocuments` (merge từng phần); (3) khi đã đọc **hết** danh sách, đặt `isActive: false` cho tài liệu còn active mà Identity không liệt kê và được ghi trước lúc bắt đầu lần đồng bộ. Lỗi giữa chừng thì dừng, không quét bước (3); các trang đã ghi vẫn đúng. Chạy lại bao nhiêu lần cũng không nhân đôi (khóa chính `id` = `userId`).

Quy tắc ghi mỗi người (`planSnapshotWrite`):

| Trường hợp | Kết quả (thống kê) |
| :--- | :--- |
| Chưa có tài liệu, active, có tên | tạo `{displayName, role, isActive: true}` (`created`) |
| Chưa có tài liệu, inactive | không tạo (`skipped_inactive`) |
| Chưa có tài liệu, Identity không có tên (`null`/rỗng) | không tạo, không có gì để tìm (`skipped_no_name`) |
| Có tài liệu, `updatedAt` **sau** thời điểm đọc trang | giữ nguyên: `PUT /directory/me` hoặc event đã ghi sau khi Identity trả lời, mới hơn dữ liệu đang cầm (`skipped_newer`) |
| Có tài liệu cũ hơn | Identity thắng cho `displayName`, `role`, `isActive` (`updated`/`unchanged`). Tên `null` từ Identity **không xóa** tên đang có |
| `userId` không hợp lệ làm id Meilisearch | bỏ qua (`invalid_id`) |

`identityVersion` **không bao giờ bị ghi** bởi đồng bộ (danh sách của Identity không có version), nên version của event cuối cùng được giữ và event cũ giao lại vẫn bị bỏ qua. `updatedAt` của tài liệu đồng bộ là **thời điểm đọc trang**, không phải lúc ghi, để so sánh với các lần ghi trực tiếp ở trên.

Chạy khi nào:

- **Tự động khi khởi động nếu index rỗng** (volume Meilisearch mới, đổi `MEILI_USERS_INDEX`): chạy nền, không chặn khởi động hay readiness.
- **Định kỳ** mỗi `DIRECTORY_SYNC_INTERVAL_MS` (mặc định `21600000` = 6 giờ; `0` tắt; tối thiểu `60000`). Identity không phát event khi đổi tên và không báo người mới đăng ký, nên chu kỳ là đường duy nhất đưa tên mới/người mới (chưa mở web) vào chỉ mục; 6 giờ là đủ cho tìm bạn bè và chỉ tốn một lượt quét danh sách (500 người/trang). Nhiều pod thì mỗi pod tự chạy theo lịch của mình; kết quả giống nhau nên chạy trùng chỉ tốn thêm tải.
- **Thủ công:** `pnpm --filter @badminton/social-service directory:reindex` (trong image: `node dist/directory/reindex.js`), in một dòng JSON thống kê: `pages`, `fetched`, `created`, `updated`, `unchanged`, `skipped_newer`, `skipped_inactive`, `skipped_no_name`, `invalid_id`, `deactivatedMissing`, `durationMs`. Lỗi → exit code 1.

Không lần nào chạy chồng lên nhau trong một process. Identity/Meilisearch lỗi chỉ ghi log `directory.sync.failed` và tăng metric, service vẫn chạy; lần định kỳ kế tiếp thử lại. Tắt hẳn khi thiếu `MEILI_URL`, `IDENTITY_INTERNAL_URL` hoặc M2M credentials (log `directory.sync.disabled`). Metric: `social_directory_sync_runs_total{trigger,outcome}` (`startup_empty|interval`, `succeeded|failed|cancelled`), `social_directory_sync_users_total{outcome}`, `social_directory_sync_last_success_timestamp_seconds`, `social_directory_sync_duration_seconds`.

**Khe đua còn lại:** giữa lúc đọc tài liệu đang có và lúc ghi lô (vài chục ms), một event/`PUT /directory/me` chen vào có thể bị lô đè; lần đồng bộ hoặc event kế tiếp sửa lại. `PUT /directory/me` lấy tên từ JWT, nên token phát trước khi đổi tên có thể ghi lại tên cũ đến lần đồng bộ sau. Event khóa tài khoản đến cùng lúc với lần `PUT /directory/me` **đầu tiên** của chính người đó có thể để tài liệu giữ `isActive: true`; lần đồng bộ kế tiếp sửa lại.


## Tên hiển thị, chưa đọc

- Tên lấy từ chỉ mục Meilisearch `users` (một lần `getDocuments` với `id IN [...]` cho cả trang). Meilisearch không cấu hình, lỗi hoặc chậm quá `DISPLAY_NAME_TIMEOUT_MS` (mặc định 1000 ms) → tên `null`, request vẫn `200`.
- `unreadCount`/`lastMessage`: đọc `read_cursors` của actor một lần, rồi hai aggregate trên `messages` (đếm theo phòng; `$sort`+`$group $first` lấy tin cuối) dùng index `(conversationId, createdAt, id)`. Thứ tự "sau cursor" giống `PUT /read`: `createdAt`, rồi `id`.
- Huỷ kết bạn: chặn gửi vẫn dựa trên `areFriends` (nguồn sự thật); `writeAllowed` của phòng PRIVATE chỉ là cờ cho client, được tự sửa khi gửi/mở phòng nếu lệch.

## Tin nhắn và idempotency

- Unique `(conversationId, senderUserId, clientMessageId)`. Gửi lại cùng nội dung → trả đúng tin đã lưu (cùng `messageId`, không phát `newMessage` lần hai); khác nội dung → `409 CLIENT_MESSAGE_ID_CONFLICT` (socket: `error`).
- Thứ tự: lưu Mongo → ghi outbox → cập nhật `updatedAt` của phòng → `newMessage`/`messageAck`.
- `POST /friendships`, `POST /conversations`, `PUT /friendships/{id}/decline`, `DELETE /friendships/{id}`: bản ghi Idempotency-Key theo `(actor, operation, key)`, cùng body → trả lại phản hồi đầu, khác body → `409 IDEMPOTENCY_KEY_REUSED`. Giữ `IDEMPOTENCY_TTL_SECONDS` (mặc định 24 giờ, TTL index). Bản ghi `PENDING` quá 30 giây (tiến trình chết giữa chừng) cho phép thử lại.

## Event phát ra

`social.message-created.v1` (aggregateId = conversationId, `recipientUserIds` = thành viên trừ người gửi), `social.friendship-requested.v1`, `social.friendship-accepted.v1` (aggregateId = friendshipId). Envelope `schemaVersion: 1`, `producer: social-service`, routing key = `type`, publisher confirm.

**Outbox Mongo, không transaction:** Mongo standalone không có transaction, nên event được upsert vào `outbox_events` ngay sau bản ghi nghiệp vụ với `dedupeKey` ổn định (`message-created:<messageId>`, …). Nếu tiến trình chết giữa hai lần ghi, client gửi lại (cùng `clientMessageId`) sẽ ghi lại outbox mà không nhân đôi. Worker relay đọc outbox mỗi `OUTBOX_POLL_INTERVAL_MS` và chỉ chạy khi có `RABBITMQ_URL`. Giao ít nhất một lần: consumer phải dedupe theo `id`.

## Collection MongoDB

| Collection | Index |
| --- | --- |
| `friendships` | unique `id`, unique `pairKey` (cặp user đã sắp xếp) |
| `conversations` | unique `id`, unique `(type, contextId, pairKey)`, `(participants, updatedAt, id)` |
| `messages` | unique `id`, unique `(conversationId, senderUserId, clientMessageId)`, `(conversationId, createdAt, id)` |
| `read_cursors` | unique `(conversationId, userId)` |
| `outbox_events` | unique `id`, unique `dedupeKey`, `(publishedAt, attempts, createdAt)` |
| `inbox_events` | unique `(consumer, eventId)` (consumer `social-service.pass-lock`, `social-service.user-directory`) |
| `idempotency_records` | unique `(actorUserId, operation, key)`, TTL `createdAt` |

Index được build khi khởi động (`Model.init()`), trước khi nhận request.

## Biến môi trường

Xem [`.env.example`](.env.example). Bắt buộc: `MONGODB_URI`. Production còn bắt buộc `METRICS_TOKEN`, `BOOKING_CORE_INTERNAL_URL`, `IDENTITY_INTERNAL_URL`, bộ `IDENTITY_TOKEN_URL`/`M2M_CLIENT_ID`/`M2M_CLIENT_SECRET`, `RABBITMQ_URL`, `MEILI_URL`, `MEILI_MASTER_KEY` (≥16 ký tự). `SOCKET_ALLOWED_ORIGINS` không được chứa `*`.

## Phụ thuộc luồng khác

- Booking-core cung cấp `GET /internal/booking/pass-posts/{postId}` (scope `booking:pass-posts:read`, audience `badminton-booking-core-api`). Token lấy bằng `createM2mTokenClient` của `@badminton/auth-contracts`; gặp 401 thì bỏ cache bằng cách tạo token source mới rồi thử lại một lần. Client `social-service` có trong `M2M_CLIENTS_JSON` của Identity (`compose.yml`, `services/identity/.env.example`) với hai audience: `badminton-booking-core-api` (`booking:pass-posts:read`) và `badminton-identity-api` (`identity:users:directory-read`, cho đồng bộ danh bạ); mỗi token chỉ xin một audience.
- Hạ tầng (đã nối): service `social` trong `compose.yml` (cổng 3004, Mongo `badminton_social`, RabbitMQ chung, Meilisearch `meilisearch:7700`), Gateway `/api/social/*` → `/api/v1/*`, web proxy `/socket.io` (WebSocket upgrade) thẳng tới service qua Vite (`DEV_SOCIAL_URL`) và nginx (`SOCIAL_URL`). Client nối `io("/social", { path: "/socket.io", auth: { accessToken } })`.
