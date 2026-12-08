# Social Service (`services/social-service`) — Đặc tả & Hướng dẫn Triển khai Đồng bộ

| Thuộc tính | Giá trị |
| :--- | :--- |
| **DRI / Owner** | Người 3 — Social Realtime · Notification |
| **Thư mục mục tiêu** | [`services/social-service/`](../../services/social-service/README.md) |
| **CI Component** | `@badminton/social-service` (`social_service` khi bật trong `.github/ci/components.yml`) |
| **Port / DB** | Port `3004` · **MongoDB 8** (lịch sử bền vững) + **Redis 7** (Socket.IO fan-out adapter) |
| **Contract & ADR** | [contracts/social/openapi.json](../../contracts/social/openapi.json) · [contracts/sockets/social-event.schema.json](../../contracts/sockets/social-event.schema.json) · [ADR-005](../week-5/adr/ADR-005.md) · [W04-N3](../week-4/W04-N3_social-notification.md) |
| **Trạng thái hiện tại** | **Đã triển khai** trên nhánh `feat/m5-social-service` (REST + Socket.IO + consumer/outbox RabbitMQ); chi tiết ở [README của service](../../services/social-service/README.md) |

---

## 1. Phạm vi & Nguyên tắc Bảo mật Cốt lõi (`ADR-005`)

`social-service` quản lý kết bạn (`Friendship`) và trò chuyện realtime 1-1 (`PRIVATE` và **`PASS_BOOKING`** — đàm phán mua/nhượng slot trên Chợ Pass Sân). **Chủ quyền đổi chủ Booking vẫn thuộc `booking-core`**, Social không tự sửa quyền booking.

**Ba lỗi nghiêm trọng ở bản legacy bắt buộc phải tránh:**
1. **Không bao giờ nhận `senderId` / `userId` từ body hay Socket payload client:** Mọi danh tính `senderUserId` phải trích từ JWT Bearer token đã verify.
2. **Không cho đoán `roomId` (`conversationId`) để join/đọc lén:** Cả REST lẫn Socket.IO `joinConversation` / `sendMessage` phải kiểm tra `actor` thuộc `participantPair` (trả `403`, không lộ tên hay unread của phòng người khác).
3. **Không truyền token trên URL query string khi bắt tay Socket.IO:** Dùng `socket.handshake.auth.accessToken` + kiểm tra `Origin` allowlist.

---

## 2. Mô hình Dữ liệu MongoDB & Vòng đời `PASS_BOOKING`

| Collection | Trường & Unique Index bắt buộc | Quy tắc |
| :--- | :--- | :--- |
| `Friendship` | `id` (UUID), `requesterId`, `targetId`, `status` (`PENDING\|ACCEPTED`), unique sorted pair. | Không tự kết bạn với chính mình (id so sánh chữ thường); người nhận phải là UUID có trong chỉ mục `users` và đang active (`404 USER_NOT_FOUND`; chỉ mục lỗi → `503 DIRECTORY_UNAVAILABLE`, không lưu); tối đa 100 lời mời đang chờ do một người gửi (`429 TOO_MANY_PENDING_REQUESTS`); chỉ `targetId` được `accept` (idempotent, có điều kiện `PENDING`: lời mời vừa bị huỷ → `404`). |
| `Conversation` | `id` (UUID), `type` (`PRIVATE\|PASS_BOOKING`), `contextId` (`postId` khi pass, `null` khi private), `participants` (2 userId sắp xếp thứ tự), `writeAllowed` (`boolean`), `postStatus`. Unique `(type, contextId, participants)` cho `PASS_BOOKING` (**không** unique chỉ theo `contextId` vì 1 bài pass có thể có nhiều buyer hỏi mua). | Tạo `PASS_BOOKING`: gọi HTTP `booking-core` kiểm tra bài pass đang `ACTIVE`, lấy `sellerUserId` từ Core (không lấy từ client), derive buyer = caller, chống seller tự chat với chính mình. |
| `Message` | `id` (UUID), `conversationId`, `senderUserId`, `clientMessageId`, `content` (`1..4000` code point Unicode — emoji tính 1 — plain text, phải có ít nhất một ký tự không phải khoảng trắng; lưu nguyên văn, escape chống XSS khi render; REST, socket và ô soạn tin trên web cùng một cách đếm), `createdAt`. **Unique `(conversationId, senderUserId, clientMessageId)`**, index `(conversationId, createdAt, id)` cho cursor pagination. | **Persist vào MongoDB trước rồi mới ACK/emit.** Replay cùng `clientMessageId` trả về cùng `messageId` (`CH-04`), khác nội dung trả `409`. |
| `ReadCursor` | `(conversationId, userId)` → `lastReadMessageId` | Monotonic forward-only (chỉ tiến tới tin mới hơn trong cùng phòng). |

---

## 3. REST APIs & Socket.IO Protocol (`contracts/social` & `contracts/sockets`)

### REST APIs (`/api/v1/...` → qua Gateway `/api/social/...` để không trùng `/api/conversations` của AI)
- `GET /friendships`, `POST /friendships`, `PUT /friendships/{friendshipId}/accept`
- `PUT /directory/me` (đưa chính mình vào chỉ mục tìm bạn bè từ JWT), `GET /users/search?q=&limit=` (Meilisearch, kèm `friendStatus`; `q` phải có ít nhất 2 chữ cái/chữ số, chỉ có dấu câu → `400`). Tìm được **mọi người dùng active có tên trong Identity**, kể cả người chưa từng mở web: chỉ mục được đồng bộ từ Identity (xem mục 5) — chi tiết ở `services/social-service/README.md`
- `GET /conversations`, `POST /conversations`
- `GET /conversations/{conversationId}/messages`, `POST /conversations/{conversationId}/messages`
- `PUT /conversations/{conversationId}/read`
- `GET /health/live`, `GET /health/ready` (kiểm tra Mongo + Redis/RabbitMQ nếu bật), `GET /metrics`

### Socket.IO Protocol (path `/socket.io`, namespace **`/social`**)
| Hướng | Tên Event | Quy tắc thực thi |
| :--- | :--- | :--- |
| **Handshake** | `auth.accessToken` | Verify JWT (`iss/aud/exp`) + `Origin` header. Hết hạn/thu hồi phải từ chối reconnect. |
| **Client → Server** | `joinConversation` | Kiểm membership + trạng thái phòng; fail-closed nếu không xác minh được quyền. |
| **Client → Server** | `sendMessage` | Kiểm membership + `writeAllowed` (nếu cache hết hạn, verify lại Core xem bài pass còn `ACTIVE`); persist Mongo → ghi `Outbox` / phát `social.message-created.v1` → `messageAck`. |
| **Client → Server** | `markRead`, `leaveConversation` | Kiểm `messageId` thuộc đúng `conversationId`; cập nhật `lastReadMessageId` monotonic. |
| **Server → Client** | `messageAck`, `newMessage`, `readReceipt`, `conversationUpdated`, `error` | `error` chỉ trả `{ code, message, requestId }`, tuyệt đối không lộ token hay stacktrace. |

---

## 4. Đồng bộ Sự kiện RabbitMQ & Giao thông Ingress

- **Consume từ `booking-core`:**
  - `identity.user-updated.v1` (từ Identity): cập nhật `isActive`/`role` trong chỉ mục tìm bạn bè, người bị khóa biến mất khỏi kết quả tìm.
  - `booking.pass-transferred.v1` và `booking.pass-closed.v1` (`CANCELLED` / `EXPIRED`): chuyển các conversation của `postId` tương ứng sang **`writeAllowed: false` (read-only)** và emit `conversationUpdated` cho các socket đang mở (lưu ý: `fail-closed` khi cache quá hạn — tức mất event cũng không cho gửi tin mới vào bài pass đã đóng).
- **Produce sang `notification-service`:**
  - `social.message-created.v1` chứa `conversationId`, `messageId`, `senderUserId`, `recipientUserIds`.
- **Nginx / Ingress Gateway:** Đường `/socket.io` (upgrade WebSocket) phải cho phép đi trực tiếp tới `social-service` với timeout WebSocket phù hợp trong `badminton-gitops` (`nginx-ingress` annotations), còn REST `/api/social/*` đi qua `services/api-gateway`.
- **Redis Pub/Sub Adapter:** Chỉ dùng để fan-out event realtime giữa nhiều Pod `social-service` — khi rớt mạng/reconnect, client luôn lấy lại lịch sử bằng REST cursor từ MongoDB.

---

## 5. Đồng bộ danh bạ tìm bạn bè từ Identity

- **Nguồn:** `GET /internal/identity/users?cursor=&limit=500` (Identity, `IDENTITY_INTERNAL_URL`), M2M audience `badminton-identity-api`, scope `identity:users:directory-read`, client `social-service`. Trả `{userId, displayName, role, isActive}`, không có email. Social duyệt hết trang theo `nextCursor`, dừng với lỗi nếu cursor lặp lại hoặc quá 2000 trang.
- **Khi chạy:** tự động lúc khởi động nếu index rỗng; định kỳ mỗi `DIRECTORY_SYNC_INTERVAL_MS` (mặc định 6 giờ, `0` tắt) vì Identity không phát event đổi tên hay đăng ký mới; thủ công bằng `pnpm --filter @badminton/social-service directory:reindex` (image: `node dist/directory/reindex.js`, in JSON thống kê). Chạy nền, không chồng nhau, lỗi Identity/Meilisearch chỉ ghi log `directory.sync.failed` + metric `social_directory_sync_runs_total{outcome="failed"}`, không làm service sập.
- **Quy tắc ghi:** upsert theo lô mỗi trang. Tài liệu được ghi (bởi `PUT /directory/me` hay event `identity.user-updated.v1`) **sau** thời điểm đọc trang thì giữ nguyên; còn lại Identity thắng cho `displayName`/`role`/`isActive`, tên `null` không xóa tên đang có. `identityVersion` không bao giờ bị đồng bộ ghi, nên thứ tự event vẫn được giữ. Người inactive bị ẩn; người không còn trong danh sách của Identity bị đặt `isActive: false` (chỉ khi đã đọc hết danh sách). Chạy lại không nhân đôi (khóa chính = `userId`).
