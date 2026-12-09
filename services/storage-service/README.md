# `@badminton/storage-service`

Microservice quản lý upload tệp tin và metadata (`MongoDB` + `AWS S3` / `LocalStack S3` / `Memory`) cho Badminton Manager V2 trên cổng `3007`.

## Chế độ lưu trữ (`STORAGE_PROVIDER`)

- `s3` *(mặc định cho AWS EKS & Local k3d)*: Đẩy object trực tiếp lên Amazon S3 (qua IRSA, không cần secret tĩnh) hoặc LocalStack S3 (`S3_ENDPOINT` + `S3_FORCE_PATH_STYLE=true`); hỗ trợ CloudFront (`S3_PUBLIC_BASE_URL`) và Presigned URL ngắn hạn cho file riêng tư (`INVOICE`, `OTHER`).
- `memory`: Lưu trong RAM phục vụ offline Docker Compose và automated tests.

## Lệnh kiểm thử & build

```bash
pnpm --filter @badminton/storage-service run lint
pnpm --filter @badminton/storage-service run typecheck
pnpm --filter @badminton/storage-service run test:unit
pnpm --filter @badminton/storage-service run test:contract
pnpm --filter @badminton/storage-service run test:integration
pnpm --filter @badminton/storage-service run build
```
