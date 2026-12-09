# `@badminton/storage-service`

Microservice quản lý upload tệp tin và metadata (`MongoDB` + pluggable `AWS S3` / `Cloudinary` / `Memory`) cho Badminton Manager V2 trên cổng `3007`.

## Chế độ lưu trữ (`STORAGE_PROVIDER`)

- `s3` *(khuyến nghị trên AWS EKS)*: Đẩy object trực tiếp lên Amazon S3 (qua IRSA, không cần secret tĩnh hay tài khoản Cloudinary) hoặc LocalStack S3; hỗ trợ CloudFront (`S3_PUBLIC_BASE_URL`) và Presigned URL ngắn hạn cho file riêng tư (`INVOICE`, `OTHER`).
- `cloudinary`: Ký request REST bằng SHA-1 đẩy lên Cloudinary khi không dùng S3.
- `memory`: Lưu trong RAM phục vụ dev local và automated tests.

## Lệnh kiểm thử & build

```bash
pnpm --filter @badminton/storage-service run lint
pnpm --filter @badminton/storage-service run typecheck
pnpm --filter @badminton/storage-service run test:unit
pnpm --filter @badminton/storage-service run test:contract
pnpm --filter @badminton/storage-service run test:integration
pnpm --filter @badminton/storage-service run build
```
