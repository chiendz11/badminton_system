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
- Gateway, Booking Core, AI và Content xác minh User JWT `RS256` bằng public JWKS của Identity. Gateway và Core tiếp tục gọi `/internal/identity/...` để kiểm tra quyền hiện tại của tài khoản.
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
| `GET /.well-known/jwks.json` | Trực tiếp tại Identity | Service công bố bộ khóa RSA public với `kid`, `alg`, `use`, `n` và `e`. |
| `GET /health`, `GET /health/ready` | Internal only | `/health/ready` kiểm tra DB (`503` an toàn, không lộ DB URL). |

### Hồ sơ và quản trị tài khoản (`implemented`)
| Endpoint | Quyền & Yêu cầu nghiệp vụ |
| :--- | :--- |
| `PATCH /api/v1/me` (`/api/identity/me`) | User tự cập nhật `name`, `phone` trong `Profile`. **Cấm tuyệt đối** nhận `role`, `isActive`, `isVerified` trong body (whitelist DTO). |
| `GET /api/v1/users` | Chỉ **`super_admin`**: lọc danh sách theo `role` (`center_manager`, `user`), `isActive`, tìm theo email/tên (phục vụ Admin chọn gán `managerId` ở `UC-06`). |
| `PATCH /api/v1/users/{userId}/status` | Chỉ **`super_admin`**: khóa/mở khóa tài khoản vi phạm/bot (`isActive: false`, `AD-11`). Khi khóa bắt buộc **revoke tất cả `Session` chưa hết hạn** của user đó và phát `identity.user-updated.v1`. |
| `PUT /api/v1/users/{userId}/role` | Chỉ **`super_admin`**: đổi vai trò kèm audit lý do, chặn tự nâng quyền hoặc hạ quyền chính mình (`self privilege escalation`). |
| `PUT /api/v1/center-assignments` | Chỉ **`super_admin`**: xác minh user tồn tại + đúng role `center_manager`, ghi nhận phân công trung tâm trong `CenterAssignment` (mỗi center một phân công hiện tại). Booking Core tiếp tục sở hữu `Center.managerId`. |
| `POST /oauth/token` | **Internal only**: OAuth 2.0 Client Credentials. Chấp nhận HTTP Basic hoặc credentials trong body form/JSON. |
| `GET /internal/identity/users/{userId}` | **Internal only** (không expose qua public ingress): yêu cầu M2M JWT với audience `badminton-identity-api` và scope `identity:users:read`. Caller hiện có là Gateway và Booking Core. |
| `GET /internal/identity/users/{userId}/contact` | **Internal only**: M2M JWT audience `badminton-identity-api`, scope `identity:users:contact-read`. Trả `{userId, email, displayName, isActive, isVerified}` của một tài khoản, `404` nếu không có. Không trả mật khẩu, token hay số điện thoại. Caller: Notification Service (gửi email cho thông báo `URGENT`). Endpoint `/internal/identity/users/{userId}` ở trên vẫn không trả email. |
| `GET /internal/identity/users?role=&isActive=&cursor=&limit=` | **Internal only**: M2M JWT audience `badminton-identity-api`, scope `identity:users:directory-read`. Trả `{items:[{userId, displayName, role, isActive}], nextCursor}`, **không có email**. Sắp xếp theo `userId` tăng dần (keyset), `cursor` là chuỗi mờ lấy từ `nextCursor` trang trước, `nextCursor=null` ở trang cuối. `limit` mặc định 100, tối đa 500. Tham số lạ hoặc sai kiểu trả `400`. Caller: Notification Service (super_admin nhận thông báo kiểm duyệt/đối soát, người nhận broadcast), Social Service (đồng bộ chỉ mục tìm bạn bè). |

---

## 3. Biến Môi trường & Bảo mật Bắt buộc

| Biến môi trường | Yêu cầu đồng bộ với Hạ tầng (`k3d` / EKS) |
| :--- | :--- |
| `DATABASE_URL` | PostgreSQL URI tới DB `identity` (có `connect_timeout=3&pool_timeout=3`). |
| `JWT_PRIVATE_KEY` | Chỉ cấp cho Identity qua secret. RSA tối thiểu 2048 bit, PEM nguyên văn, PEM có `\n` hoặc PEM mã hóa base64. Bắt buộc ở production. |
| `JWT_KEY_ID` | Bắt buộc cùng private key. Dùng ID mới cho mỗi cặp khóa, ví dụ `identity-2026-12`. |
| `JWT_ADDITIONAL_PUBLIC_JWKS` | Tùy chọn tại Identity. JSON dạng `{"keys":[...]}` chứa khóa public cần giữ trong giai đoạn chuyển khóa. |
| `IDENTITY_JWKS_URL` | Cấp cho Gateway, Booking Core, AI và Content. Trỏ đến `/.well-known/jwks.json` của Identity. Compose dùng `http://identity:8084/.well-known/jwks.json`. |
| `JWT_ISSUER` / `JWT_AUDIENCE` | Cố định mặc định `badminton-identity` / `badminton-system` khớp toàn bộ verifier. |
| `M2M_CLIENTS_JSON` | Chỉ cấp cho Identity qua secret. Registry client, audience và scope được phép. Identity chạy production cần registry hợp lệ và tối thiểu một client. |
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

`GET /health/live` và `GET /metrics` gọi trực tiếp Identity. Metrics dùng `METRICS_TOKEN`. API tra cứu nội bộ dùng M2M Bearer JWT. Gateway không proxy endpoint token, route nội bộ hoặc probe qua `/api/identity`.

Web có trang `/profile`. Admin có trang `/users`, kiểm tra quyền `super_admin`, lọc danh sách, đổi role/trạng thái với lý do và chọn manager để phân công theo UUID trung tâm.

## 6. Nâng cấp W10-N3 / W11-N3

Gateway và Booking Core kiểm tra tài khoản hiện tại qua Identity trên mỗi yêu cầu xác thực. Gateway dùng `IDENTITY_SERVICE_URL`, Core dùng `IDENTITY_INTERNAL_URL`. Mỗi service lấy M2M JWT bằng credential riêng. Cách khai báo nằm ở phần OAuth 2.0 bên dưới. Thiếu cấu hình hoặc Identity không khả dụng thì yêu cầu cần xác minh trả 503.

Hai migration chỉ thêm cột, giữ nguyên dữ liệu tài khoản/trung tâm:

- Identity `20261129090000_identity_current_authorization`: `User.authVersion`, mặc định 0.
- Core `20261129091000_center_manager_authorization`: `Center.managerAuthVersion`, mặc định 0.

Trước khi nâng cấp môi trường có dữ liệu, sao lưu hai DB và dừng nhận thao tác quản trị trong lúc cập nhật. Chạy migration Identity và Core trước khi khởi động code mới. Với môi trường chạy trực tiếp, sau `pnpm.cmd install --frozen-lockfile`, đặt đúng `DATABASE_URL` của từng service rồi chạy `pnpm.cmd --filter @badminton/identity prisma:migrate:deploy` và `pnpm.cmd --filter @badminton/booking-core prisma:migrate:deploy`. Generate Prisma và build lại các service. Khi dùng Docker, build image migrate/runtime mới và dùng migration stage tương ứng; không xóa volume DB. Không triển khai lẫn các bản verifier cũ và mới khi mở lại thao tác quản trị.

JWT cũ thiếu `authVersion` cần đăng nhập lại. Tất cả tài khoản thực tế chưa xác minh, kể cả tài khoản cũ, cần dùng gửi lại email xác minh rồi mở link trong Mailpit. Không chạy SQL đánh dấu toàn bộ tài khoản verified. Dev seed giữ nguyên trạng thái tài khoản đã có và chỉ xác minh sẵn demo account tạo mới. Đăng nhập Identity bằng tài khoản demo đã seed để lấy token local.

Chỉ `center_manager` đang hoạt động và đã xác minh được quản lý trung tâm. Khi khóa/hạ role, nền tảng (`super_admin`) xử lý tạm thời. Muốn bàn giao, admin cập nhật `managerId` qua API chỉnh sửa trung tâm của Booking Core; Core tự ghi phiên bản quyền hiện tại. Khôi phục role không tự hồi sinh quyền của phân công cũ. Trung tâm demo có `managerId` giả phải được bàn giao sang tài khoản quản lý thật. Không gán `super_admin` làm manager.

Thông báo trước khi thu hồi role dùng Mailpit hiện tại. Lỗi gửi thư không chặn thu hồi, Admin được thông báo cần liên hệ lại. Cơ chế audit và RabbitMQ outbox vẫn ghi trong transaction của thay đổi tài khoản.

Xem [báo cáo và lệnh chạy kiểm thử W10/W11](../security/identity-w10-w11.md). W12, nghiệm thu HTTPS/Ingress và chuyển nhà cung cấp email production được để lại cho đợt sau.


## 7. Chuyển User JWT sang RS256 và xoay khóa

Khi chuyển từ HS256, cài cấu hình khóa Identity và URL JWKS cho cả bốn verifier trước khi chuyển traffic. Cần rollout Identity và các verifier cùng đợt vì verifier RS256 từ chối token HS256 cũ. Phiên refresh hợp lệ có thể nhận access token mới từ Identity; người dùng cũng có thể đăng nhập lại. Gỡ `JWT_SECRET` khỏi config của năm service sau khi chuyển. Giữ nguyên `JWT_ISSUER` và `JWT_AUDIENCE` của User JWT. Dev/test không có key sẽ sinh cặp RSA tạm khi Identity khởi động, nên token local có thể hết hiệu lực khi restart.

Với những lần đổi khóa RS256 sau đó, dùng ba bước để JWT cũ còn hạn vẫn hoạt động:

1. Công bố public key mới trong `JWT_ADDITIONAL_PUBLIC_JWKS` của mọi replica, trong khi vẫn ký bằng private key cũ. Giữ issuer, audience và URL JWKS ổn định. Chờ tối thiểu 6 phút để hết cache của consumer (5 phút) và HTTP cache (60 giây).
2. Chuyển `JWT_PRIVATE_KEY` và `JWT_KEY_ID` sang khóa mới. Chuyển public key cũ vào danh sách bổ sung và bỏ public key mới khỏi danh sách đó vì Identity tự công bố public key của private key đang dùng. Trong lúc rolling update, cả replica cũ và mới đều phải công bố cả hai public key.
3. Sau khi replica cuối dùng khóa cũ đã dừng ký ít nhất 15 phút (thời hạn tối đa của access token), bỏ public key cũ. Cache của verifier sẽ cập nhật trong chu kỳ tiếp theo.

Consumer giữ cache public key 5 phút trong RAM. Gặp `kid` mới sẽ thử tải lại, với tối đa một lần tải trong 10 giây mỗi tiến trình. Cache còn hạn tiếp tục phục vụ token có khóa đã biết; nếu cần khóa mới hoặc cache hết hạn mà JWKS không tải được, API trả lỗi. Cache này chỉ dùng cho xác minh chữ ký. Việc khóa tài khoản, đổi role và kiểm tra `authVersion` vẫn dùng trạng thái tài khoản hiện tại theo PR #40.


## 8. OAuth 2.0 cho giao tiếp nội bộ

Gateway và Booking Core là hai caller của `GET /internal/identity/users/{userId}`. Notification Service gọi `/internal/identity/users/{userId}/contact` và `/internal/identity/users` bằng client riêng. Mỗi caller đổi một cặp client ID/secret riêng tại `POST /oauth/token`, rồi gửi `Authorization: Bearer <access_token>`. Cache trong RAM giữ token tối đa khoảng 270 giây với TTL mặc định 300 giây. Các yêu cầu đồng thời dùng chung lần trao đổi token. Gateway và Core vẫn kiểm tra trạng thái tài khoản hiện tại trên từng request cần xác thực.

| Bên nhận | Audience của M2M JWT | Scope | Caller đang chạy |
| --- | --- | --- | --- |
| Identity tra cứu tài khoản | `badminton-identity-api` | `identity:users:read` | API Gateway, Booking Core |
| Identity trả email người nhận thông báo | `badminton-identity-api` | `identity:users:contact-read` | Notification Service (`notification-service`) |
| Identity liệt kê người dùng theo role/trạng thái | `badminton-identity-api` | `identity:users:directory-read` | Notification Service (`notification-service`), Social Service (`social-service`) |
| Booking Core kiểm tra chủ sở hữu | `badminton-booking-core-api` | `booking:centers:ownership:read` | Chưa có caller runtime |
| Booking Core tra cứu người nhận thông báo | `badminton-booking-core-api` | `booking:centers:customers:read` | Chưa có caller runtime |
| Booking Core kiểm tra quyền đánh giá | `badminton-booking-core-api` | `booking:reviews:eligibility:read` | Chưa có caller runtime |
| Booking Core đọc bài pass cho phòng chat | `badminton-booking-core-api` | `booking:pass-posts:read` | Social Service (`social-service`) |
| Booking Core nhận sự kiện thanh toán đã xác minh | `badminton-booking-core-api` | `booking:payments:write` | Chưa có caller runtime (webhook PayOS xử lý ngay trong Core) |

- Identity nhận `M2M_CLIENTS_JSON`, mảng các mục gồm `clientId`, `clientSecret`, `allowedAudiences` và `allowedScopes`. Cấp secret ngẫu nhiên từ secret manager cho từng caller. Với Gateway và Core, allowlist hiện tại chỉ cần `["badminton-identity-api"]` và `["identity:users:read"]`. Client `notification-service` có hai audience: `badminton-booking-core-api` (`booking:centers:ownership:read`, `booking:centers:customers:read`) và `badminton-identity-api` (`identity:users:contact-read`, `identity:users:directory-read`); mỗi lần xin token chỉ cho một audience. Client `social-service` cũng có hai audience: `badminton-booking-core-api` (`booking:pass-posts:read`) và `badminton-identity-api` (`identity:users:directory-read`).
- Mỗi caller nhận `IDENTITY_TOKEN_URL`, `M2M_CLIENT_ID`, `M2M_CLIENT_SECRET` và URL tra cứu phù hợp. Chạy ngoài Docker có thể trỏ token URL đến `http://127.0.0.1:8084/oauth/token`. Compose dùng `http://identity:8084/oauth/token` và secret riêng dành cho local. Dùng `GATEWAY_M2M_CLIENT_SECRET`, `BOOKING_M2M_CLIENT_SECRET` hoặc `SOCIAL_M2M_CLIENT_SECRET` để đổi từng giá trị local bằng chuỗi base64url dài tối thiểu 32 ký tự. AI và Content tiếp tục dùng JWKS để xác minh User JWT và chưa cần client credential.
- Body token request cần `grant_type=client_credentials`, `audience` đích và `scope` phân cách bằng dấu cách. Dùng Basic hoặc gửi `client_id`/`client_secret` trong body form/JSON. Trao đổi qua kênh được bảo vệ bằng TLS trong triển khai thực tế. Endpoint giữ trong mạng riêng, áp dụng giới hạn 60 yêu cầu/phút/IP trên mỗi replica và trả `Cache-Control: no-store`. Cấu hình `TRUST_PROXY` theo số proxy thực tế để giới hạn IP chính xác.
- JWT nội bộ mang `token_use=m2m`, `sub=client_id`, một audience đích và `scope`. Identity ký bằng cùng cặp RSA và `kid` đã công bố qua JWKS. Receiver trả `401` khi token sai loại, sai chữ ký hoặc sai audience, và `403` khi token thiếu quyền. User API chỉ nhận User JWT của `badminton-system` theo mặc định. User JWT RS256 trước rollout vẫn dùng được tới khi hết hạn nếu có đủ claim cũ.
- Khi triển khai, chuẩn bị registry và secret cho từng caller trước, rồi chuyển các bên gọi và bên nhận cùng đợt. Kiểm tra trao đổi token, tra cứu tài khoản và health trước khi mở traffic. Không có fallback dùng credential tĩnh. Sau khi xoay hoặc thu hồi client secret, token đã phát hành vẫn có thể dùng tới khi hết hạn, tối đa 300 giây.
