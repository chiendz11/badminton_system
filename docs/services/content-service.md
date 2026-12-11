# Content Service (`services/content-service`) — Đặc tả

| Thuộc tính | Giá trị |
| :--- | :--- |
| **DRI / Owner** | Người 4 — Identity · Commerce · Content |
| **Thư mục runtime** | [`services/content-service/`](../../services/content-service/README.md) |
| **Package / CI Component** | `@badminton/content-service` (`content_service` trong `.github/ci/components.yml`) |
| **Port / DB** | `3001` · **MongoDB (`badminton_content`)** |
| **Contract & BRD** | [contracts/content/openapi.json](../../contracts/content/openapi.json) · [BRD `UC-07`, `UC-08`](../week-4/BRD.md) |
| **Trạng thái** | **Implemented** — cả 12 endpoint nghiệp vụ trong OpenAPI đều `x-implementation-status: "implemented"` (7 endpoint nghiệp vụ của contract gốc + 5 bổ sung: `GET`/`PATCH`/`DELETE /news/{id}`, `GET /reviews`, `GET /reviews/reports`; cùng 2 probe health và `/metrics`) |

---

## 1. Kiến trúc

```text
Web/Admin ──► API Gateway (/api/content/*) ──► content-service ──► MongoDB
                                                   │  ├─► Booking Core (M2M): quyền sân, điều kiện đánh giá
                                                   │  └─► outbox ──► RabbitMQ (badminton.events) ──► notification-service
```

- **Xác thực**: JWT từ Identity (JWKS). Endpoint đọc công khai dùng `OptionalAuthGuard` (không token = ẩn danh; token sai = 401).
- **Phân quyền sân**: `centerId` là **UUID** khớp `Center.id` của `booking-core`. Quan hệ manager–sân **không** nhân bản sang Mongo mà hỏi Booking Core qua M2M (`/internal/booking/centers/:id/ownership`, scope `booking:centers:ownership:read`). Booking của người dùng được xác minh bằng **chính token của người dùng** gọi `GET /api/v1/bookings/{id}` của Booking Core (xem §2, UC-08). Lỗi hạ tầng → **fail closed** (503), không cho qua.
- **ID tài nguyên** là UUID (chuỗi) để khớp `aggregateId`/contract; gateway và service vẫn chấp nhận ObjectId 24-hex ở path cho dữ liệu cũ chưa migrate (xem §7).

## 2. API (qua Gateway: `/api/content/...`)

### UC-07 Tin tức / Sự kiện

| Endpoint | Quyền | Hành vi |
| :--- | :--- | :--- |
| `GET /news` | Công khai (Bearer tuỳ chọn) | Chỉ `PUBLISHED`. `center_manager` thấy thêm bài **của mình** (và mọi bài của sân mình quản lý khi lọc `centerId`); `super_admin` thấy tất cả. Lọc `category`, `centerId`, `status`, `mine=true`; phân trang cursor/limit (≤100), mới nhất trước. |
| `GET /news/{id}` | Công khai nếu `PUBLISHED` | Bài chưa đăng chỉ tác giả / manager của sân / super_admin xem được, còn lại **404** (không lộ sự tồn tại). |
| `POST /news` | `center_manager`, `super_admin` | Trạng thái ban đầu chỉ `DRAFT` (mặc định) hoặc `PENDING_REVIEW`; **không publish trực tiếp** (kể cả super_admin, phải qua `PUT .../publication`). Manager: bắt buộc `centerId` thuộc sân mình. `Idempotency-Key` bắt buộc: retry cùng key của cùng tác giả trả lại đúng bài đã tạo, không tạo trùng và không phát lại event. |
| `PATCH /news/{id}` | Tác giả `center_manager` hoặc `super_admin` | Manager chỉ sửa bài của mình khi `DRAFT`/`PENDING_REVIEW`/`REJECTED`, đổi `status` giữa `DRAFT`↔`PENDING_REVIEW` (gửi duyệt lại sau khi bị từ chối). Admin không đổi `status` ở đây. `Idempotency-Key` bắt buộc theo hợp đồng (PATCH vốn đã idempotent). |
| `PUT /news/{id}/publication` | `super_admin` | `PUBLISHED` (từ `DRAFT`/`PENDING_REVIEW`/`ARCHIVED`), `REJECTED` (từ `PENDING_REVIEW`, **bắt buộc `reason`**), `ARCHIVED` (từ `PUBLISHED`). Idempotent. Cần `Idempotency-Key`. |
| `DELETE /news/{id}` | `super_admin` | Xóa cứng. |

Máy trạng thái: `DRAFT → PENDING_REVIEW → PUBLISHED ⇄ ARCHIVED`, `PENDING_REVIEW → REJECTED → (sửa) → PENDING_REVIEW`. Chuyển sai luồng → **409**; chuyển được thực hiện bằng cập nhật có điều kiện nguyên tử (không ghi đè khi hai admin thao tác đồng thời).

### UC-08 Đánh giá & Khiếu nại

| Endpoint | Quyền | Hành vi |
| :--- | :--- | :--- |
| `GET /centers/{centerId}/reviews` | Công khai | Chỉ `PUBLISHED` + `averageRating` (`null` khi chưa có đánh giá) và `reviewCount`; phân trang cursor. |
| `POST /centers/{centerId}/reviews` | `user` | `stars` 1–5, `comment` ≤2000. **Xác minh đúng `bookingId` client gửi**: booking phải thuộc người dùng, thuộc `centerId` và `CONFIRMED`; mọi trường hợp sai (của người khác, khác sân, đã hủy, không tồn tại) đều trả cùng một 403 để không lộ booking của người khác. **Một đánh giá / booking** (unique index theo `bookingId`). `Idempotency-Key`: cùng key + cùng người → trả lại bản đã tạo; key khác → 409. |
| `POST /reviews/{id}/report` | `user`, `center_manager` | Không tự báo cáo; manager chỉ báo cáo đánh giá của sân mình; mỗi người một báo cáo/đánh giá (unique index); không báo cáo review đã ẩn. Lý do: `SPAM`, `OFFENSIVE`, `FALSE_INFORMATION`, `OTHER`. |
| `PUT /reviews/{id}/moderation` | `super_admin` | `HIDDEN`/`PUBLISHED` **kèm lý do**, ghi `moderationHistory`. Ẩn → báo cáo chờ thành `RESOLVED`; giữ/khôi phục hiển thị → báo cáo chờ thành `REJECTED`. Idempotent. |
| `GET /reviews` | `super_admin` | Danh sách đánh giá theo `status`/`centerId` (vd. `HIDDEN` để khôi phục). *Bổ sung ngoài đặc tả ban đầu để phục vụ giao diện kiểm duyệt.* |
| `GET /reviews/reports` | `super_admin` | Hàng đợi báo cáo (mặc định `PENDING`) kèm bản sao đánh giá. *Bổ sung như trên.* |

> **Cách xác minh `bookingId` (khác với phương án 1 trong đặc tả PR A).** Endpoint M2M `eligibility` của Booking Core chỉ trả "có ít nhất một booking `CONFIRMED` tại sân" và **không** chứng minh được booking cụ thể, nên Content Service **không dùng nó**. Thay vào đó Content Service chuyển tiếp token của người dùng tới `GET /api/v1/bookings/{id}` của Booking Core: endpoint này chỉ trả booking cho chủ của nó (người khác nhận 403), kèm `userId`, `centerId`, `status`. Ưu điểm: không cần sửa Booking Core. Đánh đổi: phụ thuộc vào quy tắc "chủ booking mới đọc được" của endpoint người dùng. Nếu nhóm muốn tách bạch, chỉ cần thêm endpoint M2M xác minh booking ở Booking Core và thay `BookingCoreClient.userBooking` (một phương thức duy nhất); phần còn lại không đổi. Yêu cầu `CONFIRMED` là trạng thái duy nhất Booking Core hiện có ngoài `CANCELLED`; chưa yêu cầu booking đã diễn ra (cần quyết định sản phẩm).

### Vận hành
`GET /health/live` (nhẹ) · `GET /health/ready` (ping MongoDB thật, 503 khi mất DB) · `GET /health` (giữ cho healthcheck compose) · `GET /metrics` (Bearer `METRICS_TOKEN`; 404 nếu chưa cấu hình token).

## 3. Sự kiện RabbitMQ

Exchange `badminton.events` (topic), routing key = `type`, envelope theo [`domain-event.schema.json`](../../contracts/events/domain-event.schema.json) (`producer: content-service`, `correlationId` = `X-Request-Id`).

| Event | Khi nào | Người nhận |
| :--- | :--- | :--- |
| `content.news-submitted.v1` | Bài chuyển sang `PENDING_REVIEW` (tạo mới hoặc gửi lại) | `super_admin` |
| `content.news-publication-changed.v1` | Duyệt / từ chối / lưu trữ bài **do `center_manager` viết** | manager tác giả |
| `content.review-created.v1` | Có đánh giá mới (bỏ qua nếu sân không có manager) | manager sân |
| `content.review-reported.v1` | Có báo cáo mới | `super_admin` |
| `content.review-moderated.v1` | Ẩn/khôi phục hoặc bác báo cáo (chỉ khi có thay đổi) | tác giả + người báo cáo đầu tiên |

**Outbox:** event được ghi vào collection `content_outbox` rồi `OutboxRelayService` (poll 2s, khóa lease 30s nên nhiều replica không gửi trùng) gửi lên RabbitMQ với publisher confirm. Broker chết → event nằm lại và tự gửi lại, đúng thứ tự. Không có `RABBITMQ_URL` → relay tắt (cảnh báo log), event không mất.
Lưu ý: Mongo standalone không có giao dịch đa collection nên ghi dữ liệu và ghi outbox **không nguyên tử**; nếu ghi outbox lỗi sau khi dữ liệu đã lưu, lỗi được ghi log (`outbox_enqueue_failed`) chứ không làm hỏng request. Muốn đảm bảo tuyệt đối cần chạy Mongo replica set và bọc trong transaction.

## 4. Gateway (`services/api-gateway/src/routes/content.route.ts`)

Bảng route (method + path) khớp OpenAPI: có `PUT`, path mới, ID là UUID (hoặc ObjectId 24-hex), `centerId` chỉ UUID; chuyển tiếp `Authorization`, `X-Request-Id`, `Idempotency-Key` (đúng định dạng). Mọi cặp method/path khác → 404 tại gateway, không tới service. Route cũ `/api/content/ratings` đã bỏ.

## 5. Hardening & quan sát

- `helmet()`, tắt `x-powered-by`, giới hạn JSON `64kb` (`JSON_BODY_LIMIT`), `ValidationPipe` (`whitelist` + `forbidNonWhitelisted`). Vì vậy `body` của tin tối đa **20.000 ký tự** (≈60 KB UTF-8).
- HTTP 500 không trả stacktrace/URI Mongo; log JSON có cấu trúc kèm `requestId`, không log `Authorization`/body.
- Metrics khớp luật cảnh báo `monitoring/chart/rules/content-service.yml`: `content_service_http_requests_total`, `content_service_http_duration_seconds`, `content_service_database_up`, `content_service_outbox_pending`, `content_service_events_published_total`.
  *Monitoring của content-service đang `enabled: false` trong `monitoring/chart/values.yaml`; bật cùng lúc với `monitoring/prometheus.yml` + `check.py` + token trong compose khi triển khai.*

## 6. Giao diện

- **`apps/web`**: mục *Tin tức & Sự kiện* ở Trang chủ (`features/content/ui/NewsSection.jsx`); khối *Đánh giá* trong modal chi tiết trung tâm (`CenterReviews.jsx`): điểm trung bình, phân trang, form đánh giá (chọn booking đã xác nhận tại sân), báo cáo đánh giá.
- **`apps/admin`**, theo vai trò (Dashboard + `RoleGate`):
  - `center_manager`: **Đề xuất sự kiện** (`/news-proposals`), **Báo cáo đánh giá** (`/review-reports`).
  - `super_admin`: **Duyệt tin tức** (`/news-approval`), **Kiểm duyệt đánh giá** (`/review-moderation`).

## 7. Migration dữ liệu cũ

Schema mới đổi `_id` sang UUID chuỗi và thêm trường bắt buộc, nên bản ghi `news` cũ (ObjectId) sẽ **không hiện** cho tới khi migrate:

```bash
mongosh "$MONGODB_URI" --file services/content-service/scripts/migrate-legacy-news.mongosh.js          # chạy thử
APPLY=1 mongosh "$MONGODB_URI" --file services/content-service/scripts/migrate-legacy-news.mongosh.js # ghi thật
```

`ratings` cũ **không** chuyển được (thiếu `bookingId`, `centerId` không phải UUID); collection được giữ nguyên, đánh giá mới ở collection `reviews`. Script chưa được chạy thử trên Mongo thật — hãy chạy chế độ thử và sao lưu trước khi `APPLY=1`.

## 8. Cấu hình triển khai (compose)

- `identity` đăng ký client M2M `content-service` (chỉ scope `booking:centers:ownership:read`, audience `badminton-booking-core-api`). Secret: `CONTENT_M2M_CLIENT_SECRET` (mặc định `...-0005`, chỉ dùng local — **đổi khi triển khai**).
- `content` nhận `BOOKING_CORE_URL`, `IDENTITY_TOKEN_URL`, `M2M_*`, `RABBITMQ_*`, `METRICS_TOKEN` (`CONTENT_METRICS_TOKEN`); healthcheck chuyển sang `/health/ready`.
