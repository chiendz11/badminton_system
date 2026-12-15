# content-service

NestJS + MongoDB. Hai nghiệp vụ: **Tin tức / Sự kiện (UC-07)** và **Đánh giá & Khiếu nại (UC-08)**.
Đặc tả đầy đủ: [docs/services/content-service.md](../../docs/services/content-service.md) ·
Contract: [contracts/content/openapi.json](../../contracts/content/openapi.json).

## Chạy

```bash
pnpm --filter @badminton/auth-contracts build
cp services/content-service/.env.example services/content-service/.env
pnpm --filter @badminton/content-service dev        # cổng 3001
```

Chạy cùng hệ thống: `docker compose up content` (cần `mongo`, `identity`, `api`, `identity-rabbitmq`).

## Kiểm thử

```bash
pnpm --filter @badminton/content-service typecheck
pnpm --filter @badminton/content-service lint
pnpm --filter @badminton/content-service test:unit
pnpm --filter @badminton/content-service test:contract
pnpm --filter @badminton/content-service test:integration
```

Test không cần MongoDB hay RabbitMQ: repository in-memory dùng **chính các filter Mongo của production**
(qua `sift`), Booking Core được giả lập, token ký bằng JWKS test. Test contract kiểm tra
route Nest ↔ OpenAPI và mọi event phát ra ↔ `contracts/events/domain-event.schema.json`.

## Cấu trúc

```text
src/
  news/        UC-07: controller, service, repository, schema, filter hiển thị
  ratings/     UC-08: đánh giá, báo cáo, kiểm duyệt
  events/      outbox (Mongo) + relay -> RabbitMQ (exchange badminton.events)
  clients/     Booking Core qua M2M (quyền sân, điều kiện đánh giá)
  health/      /health/live, /health/ready, /metrics
  common/      auth guard, id, phân trang cursor, Idempotency-Key, request-id, filter lỗi
scripts/       migrate-legacy-news.mongosh.js (dữ liệu cũ)
```

## Biến môi trường

Xem [.env.example](.env.example). `METRICS_TOKEN` để trống thì `/metrics` trả 404;
`RABBITMQ_URL` để trống thì event nằm lại trong outbox (không mất, gửi khi có broker).
