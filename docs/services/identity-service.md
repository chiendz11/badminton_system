# Identity Service (`services/identity`) — Đặc tả & Hướng dẫn Triển khai Đồng bộ

| Thuộc tính | Giá trị |
| :--- | :--- |
| **DRI / Owner** | Người 4 — Identity · Commerce · Content |
| **Thư mục runtime chính thức** | [`services/identity/`](../../services/identity/README.md) *(Lưu ý: `services/identity-service/` là thư mục skeleton thiết kế W5, không deploy)* |
| **Package / CI Component** | `@badminton/identity` (`identity_service` trong `.github/ci/components.yml`) |
| **Port / DB** | Port runtime `8084` (`3002` trên OpenAPI proposal) · **PostgreSQL 16 + Prisma (`identity` DB)** |
| **Contract & ADR** | [contracts/identity/openapi.json](../../contracts/identity/openapi.json) · [ADR-006](../week-5/adr/ADR-006.md) |
| **Trạng thái hiện tại** | **Implemented & Live** phần Self-serve Auth + Mailpit + Cookie Refresh; đã bổ sung **Profile + Admin User/Manager APIs**, audit và RabbitMQ outbox |

---

## 1. Phạm vi & Trách nhiệm Dữ liệu

`services/identity` là **Nguồn sự thật duy nhất (SSOT)** về tài khoản, mật khẩu, xác thực email, vai trò (`user`, `center_manager`, `super_admin`), phiên đăng nhập (`Session`) và chuỗi xoay vòng `RefreshToken`.

- **Không ai được sửa DB `identity` trực tiếp ngoài `services/identity`.**
- Các service khác (`api-gateway`, `booking-core`, `ai-service`, `content-service`, `commerce-service`, `social-service`, `notification-service`) chỉ xác minh JWT (`iss=badminton-identity`, `aud=badminton-system`, `HS256`) hoặc gọi `/internal/identity/...`.
- **Mô hình Prisma hiện có ([schema.prisma](../../services/identity/prisma/schema.prisma)):**
  - `User` (`id` UUID, `email` unique, `passwordHash`, `role` enum `user|center_manager|super_admin`, `isActive`, `isVerified`)
  - `Profile` (`userId` PK/FK, `name`, `phone`)
  - `EmailVerificationToken` (`tokenHash` SHA-256 `Char(64)`, `expiresAt`, `consumedAt`)
  - `Session` (`id`, `userId`, `expiresAt`, `revokedAt`)
  - `RefreshToken` (`tokenHash` SHA-256 `Char(64)`, `sessionId`, `expiresAt`, `consumedAt`)

---

## 2. API Endpoints & Trạng thái

### Đã hoàn thiện & đang chạy (`implemented`)
| Endpoint native | Qua Gateway | Bảo mật & Quy tắc bắt buộc |
| :--- | :--- | :--- |
| `POST /api/auth/register` | `POST /api/auth/register` | Validate email, `username` (`3..80`), mật khẩu `12..72B` đủ hoa/thường/số/ký tự đặc biệt, không khoảng trắng. Rate limit 10 req/15p. Gửi link `WEB_APP_URL/verify-email?token=...` qua Mailpit SMTP. |
| `POST /api/auth/verify-email` | `POST /api/auth/verify-email` | So SHA-256 `tokenHash`, đánh dấu `consumedAt` & `User.isVerified = true` trong 1 TX. |
| `POST /api/auth/resend-verification` | `POST /api/auth/resend-verification` | Có rate-limit + cooldown, không lộ email đã tồn tại hay chưa. |
| `POST /api/auth/login` | `POST /api/auth/login` | Từ chối nếu `!isVerified` hoặc `!isActive`. Trả `accessToken` JWT (15p) + set cookie `refresh_token` (`HttpOnly; SameSite=Lax; Path=/api/auth`, `Secure` theo `COOKIE_SECURE`). |
| `POST /api/auth/refresh` | `POST /api/auth/refresh` | Xoay vòng refresh token 1-lần; phát hiện reuse → thu hồi toàn bộ `Session`. |
| `POST /api/auth/logout` | `POST /api/auth/logout` | Thu hồi session & xóa cookie `refresh_token` (idempotent). |
| `GET /api/auth/me` | `GET /api/auth/me` | Yêu cầu Bearer JWT hợp lệ. |
| `GET /health`, `GET /health/ready` | Internal only | `/health/ready` kiểm tra DB (`503` an toàn, không lộ DB URL). |

### Hồ sơ và quản trị tài khoản (`implemented`)
| Endpoint | Quyền & Yêu cầu nghiệp vụ |
| :--- | :--- |
| `PATCH /api/v1/me` (`/api/identity/me`) | User tự cập nhật `name`, `phone` trong `Profile`. **Cấm tuyệt đối** nhận `role`, `isActive`, `isVerified` trong body (whitelist DTO). |
| `GET /api/v1/users` | Chỉ **`super_admin`**: lọc danh sách theo `role` (`center_manager`, `user`), `isActive`, tìm theo email/tên (phục vụ Admin chọn gán `managerId` ở `UC-06`). |
| `PATCH /api/v1/users/{userId}/status` | Chỉ **`super_admin`**: khóa/mở khóa tài khoản vi phạm/bot (`isActive: false`, `AD-11`). Khi khóa bắt buộc **revoke tất cả `Session` chưa hết hạn** của user đó và phát `identity.user-updated.v1`. |
| `PUT /api/v1/users/{userId}/role` | Chỉ **`super_admin`**: đổi vai trò kèm audit lý do, chặn tự nâng quyền hoặc hạ quyền chính mình (`self privilege escalation`). |
| `PUT /api/v1/center-assignments` | Chỉ **`super_admin`**: xác minh user tồn tại + đúng role `center_manager`, ghi nhận phân công trung tâm trong `CenterAssignment` (mỗi center một phân công hiện tại). Booking Core tiếp tục sở hữu `Center.managerId`. |
| `GET /internal/identity/users/{userId}` | **Internal only** (không expose qua public ingress): bảo vệ bằng `INTERNAL_SERVICE_TOKEN` hoặc service credential cho Gateway/Core/Social/AI tra cứu. |

---

## 3. Biến Môi trường & Bảo mật Bắt buộc

| Biến môi trường | Yêu cầu đồng bộ với Hạ tầng (`k3d` / EKS) |
| :--- | :--- |
| `DATABASE_URL` | PostgreSQL URI tới DB `identity` (có `connect_timeout=3&pool_timeout=3`). |
| `JWT_SECRET` | **>= 32 ký tự**, khi `NODE_ENV=production` **bắt buộc không chứa** `local-development` hoặc `change-me` (lấy từ ESO / `identity-service-secrets`). |
| `JWT_ISSUER` / `JWT_AUDIENCE` | Cố định mặc định `badminton-identity` / `badminton-system` khớp toàn bộ verifier. |
| `COOKIE_SECURE` & `TRUST_PROXY` | Khi sau TLS Ingress (`*.badminton.local` / ALB): **`COOKIE_SECURE=true`**, **`TRUST_PROXY=1`** để Express đọc `X-Forwarded-Proto` & `X-Forwarded-For`. |
| `MAILPIT_URL` & `EMAIL_VERIFICATION_PAGE_URL` | Local trỏ tới `http://mailpit:8025` (hoặc SMTP) và `https://web.badminton.local/verify-email` (không nhúng credential trong URL). |
| `METRICS_TOKEN` | Bắt buộc dùng constant-time check (`timingSafeEqual`) cho `/metrics`. |

---

## 4. Quy chuẩn Test, Build & Triển khai (CI Gate)

- **Scripts `package.json` bắt buộc:** `lint`, `typecheck`, `test:unit`, `test:contract`, `test:integration`, `build`, `prisma:validate`, `prisma:generate`, `prisma:migrate:deploy`.
- **Migration Docker:** Stage `migrate` trong `services/identity/Dockerfile` chạy thành image riêng `ghcr.io/chiendz11/badminton-identity-service-migrations` làm **Argo CD `PreSync` Job** (`identity-service-migrate`). Mọi thay đổi Prisma schema phải kèm migration file trong `services/identity/prisma/migrations/`.
- **Negative tests cần giữ xanh:** Sai/thiếu token (`401`), account chưa verify/bị khóa bị từ chối login/refresh, reuse refresh token thu hồi cả session, `super_admin` không thể bị tự gán qua `PATCH /me`.

## 5. Hồ sơ, audit và sự kiện

`GET/PATCH /api/v1/me` trả `{ profile }` với `name`, `phone`. Public Gateway dùng `/api/identity/me`. `GET /api/v1/users` hỗ trợ `role`, `isActive`, `search`, `offset`, `limit` (1..100). Mỗi lần đổi trạng thái/role ghi `IdentityAudit`, tăng `User.version` và ghi `IdentityOutbox` trong cùng transaction. Khóa user thu hồi toàn bộ session còn hạn. Đổi role cũng thu hồi session để buộc đăng nhập lại với quyền hiện tại. User bị khóa hoặc mất role quản lý sẽ có các phân công active bị vô hiệu hóa. Middleware kiểm tra role hiện tại trong DB ở mỗi yêu cầu quản trị.

Worker outbox dùng `RABBITMQ_URL` và `RABBITMQ_EXCHANGE` (mặc định `badminton.events`), publisher confirms, retry và row locking. `identity.user-updated.v1` dùng event id cố định để consumer loại trùng. Khi không có URL RabbitMQ, sự kiện vẫn nằm trong outbox. Notification-service cần bind queue vào routing key này. Compose local có RabbitMQ riêng và volume bền vững.

`GET /health/live` và `GET /metrics` gọi trực tiếp Identity. Metrics dùng `METRICS_TOKEN`, service lookup dùng `INTERNAL_SERVICE_TOKEN`, hỗ trợ `x-internal-token` để tương thích Booking Core hoặc Bearer service token. Các route nội bộ và probe không được proxy qua `/api/identity`.

Web có trang `/profile`. Admin có trang `/users`, kiểm tra quyền `super_admin`, lọc danh sách, đổi role/trạng thái với lý do và chọn manager để phân công theo UUID trung tâm.

## 6. Nâng cấp W10-N3 / W11-N3

Gateway và Booking Core kiểm tra tài khoản hiện tại qua Identity trên mỗi yêu cầu xác thực. Cả hai cần URL Identity và cùng `INTERNAL_SERVICE_TOKEN` với Identity. Gateway dùng `IDENTITY_SERVICE_URL`, Core dùng `IDENTITY_INTERNAL_URL`. Compose đã nối các biến này. Khi chạy service trực tiếp trên máy, đặt URL theo cổng Identity thực tế (thường `http://127.0.0.1:8084`), không dùng hostname container. Thiếu cấu hình hoặc Identity không khả dụng thì yêu cầu cần xác minh trả 503.

Hai migration chỉ thêm cột, giữ nguyên dữ liệu tài khoản/trung tâm:

- Identity `20261129090000_identity_current_authorization`: `User.authVersion`, mặc định 0.
- Core `20261129091000_center_manager_authorization`: `Center.managerAuthVersion`, mặc định 0.

Trước khi nâng cấp môi trường có dữ liệu, sao lưu hai DB và dừng nhận thao tác quản trị trong lúc cập nhật. Chạy migration Identity và Core trước khi khởi động code mới. Với môi trường chạy trực tiếp, sau `pnpm.cmd install --frozen-lockfile`, đặt đúng `DATABASE_URL` của từng service rồi chạy `pnpm.cmd --filter @badminton/identity prisma:migrate:deploy` và `pnpm.cmd --filter @badminton/booking-core prisma:migrate:deploy`. Generate Prisma và build lại các service. Khi dùng Docker, build image migrate/runtime mới và dùng migration stage tương ứng; không xóa volume DB. Không triển khai lẫn các bản verifier cũ và mới khi mở lại thao tác quản trị.

JWT cũ thiếu `authVersion` cần đăng nhập lại. Tất cả tài khoản thực tế chưa xác minh, kể cả tài khoản cũ, cần dùng gửi lại email xác minh rồi mở link trong Mailpit. Không chạy SQL đánh dấu toàn bộ tài khoản verified. Dev seed giữ nguyên trạng thái tài khoản đã có và chỉ xác minh sẵn demo account tạo mới. Các token giả từ demo script của Booking Core không thay thế đăng nhập Identity thật.

Chỉ `center_manager` đang hoạt động và đã xác minh được quản lý trung tâm. Khi khóa/hạ role, nền tảng (`super_admin`) xử lý tạm thời. Muốn bàn giao, admin cập nhật `managerId` qua API chỉnh sửa trung tâm của Booking Core; Core tự ghi phiên bản quyền hiện tại. Khôi phục role không tự hồi sinh quyền của phân công cũ. Trung tâm demo có `managerId` giả phải được bàn giao sang tài khoản quản lý thật. Không gán `super_admin` làm manager.

Thông báo trước khi thu hồi role dùng Mailpit hiện tại. Lỗi gửi thư không chặn thu hồi, Admin được thông báo cần liên hệ lại. Cơ chế audit và RabbitMQ outbox vẫn ghi trong transaction của thay đổi tài khoản.

Xem [báo cáo và lệnh chạy kiểm thử W10/W11](../security/identity-w10-w11.md). W12, nghiệm thu HTTPS/Ingress và chuyển nhà cung cấp email production được để lại cho đợt sau.
