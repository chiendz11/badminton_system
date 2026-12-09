# Storage Service (`services/storage-service`) — Đặc tả & Hướng dẫn Triển khai Đồng bộ

| Thuộc tính | Giá trị |
| :--- | :--- |
| **DRI / Owner** | Người 4 (API / ACL) phối hợp Người 5 (Platform / Secrets) |
| **Thư mục mục tiêu** | [`services/storage-service/`](../../services/storage-service/README.md) |
| **CI Component** | `@badminton/storage-service` (`storage_service` trong `.github/ci/components.yml`) |
| **Port / DB** | Port `3007` · **MongoDB 8** (metadata) + **Pluggable Object Storage (`s3` / `cloudinary` / `memory`)** |
| **Contract & ADR** | [contracts/storage/openapi.json](../../contracts/storage/openapi.json) · [ADR-009](../week-5/adr/ADR-009.md) · [W04-N4 (`AD-06`)](../week-4/W04-N4_identity-commerce-content.md) |
| **Trạng thái hiện tại** | **Implemented** (`NestJS 11 + Mongoose + AWS S3 / Cloudinary`) |

---

## 1. Phạm vi & Ranh giới Kiến trúc

`storage-service` cung cấp **chỉ mục tệp tin ổn định (`fileId`)** và quản lý vòng đời upload ảnh/tài liệu lên kho lưu trữ đối tượng cho các domain khác (`Booking Core` lưu `logoFileId` / `imageFileIds`, `Identity` ảnh avatar, `Content` ảnh banner tin tức/sự kiện, `Commerce` hóa đơn).

> **Nguyên tắc an toàn bắt buộc:**
> - **Không gửi API secret / IAM credential ra trình duyệt:** Mọi upload/xóa đều đi qua backend xác thực JWT (`AuthGuard`).
> - **Pluggable Storage Backend (`STORAGE_PROVIDER`):**
>   - **`s3` (khuyến nghị trên AWS EKS):** Dùng `@aws-sdk/client-s3` + IAM Role (IRSA) trên AWS S3 (hoặc LocalStack S3 khi test local), trả Presigned URL ngắn hạn cho file riêng tư (`INVOICE`, `OTHER`) hoặc CDN/public base URL (`S3_PUBLIC_BASE_URL`) cho ảnh public — **không cần Cloudinary khi chạy trên AWS**.
>   - **`cloudinary`:** Dùng khi muốn dùng CDN xử lý ảnh Cloudinary với chữ ký SHA-1 phía server.
>   - **`memory`:** Chế độ mặc định cho Docker Compose local không cần cloud key.
> - **Không dùng chung 1 transaction DB + Object Storage:** Quản lý máy trạng thái metadata **`PENDING` → `READY` | `FAILED`** kèm vòng lặp đối soát (`reconcilePending`) dọn file mồ côi khi upload lỗi hoặc xóa thất bại.
> - **File nhạy cảm / hóa đơn luôn Private:** `INVOICE` và `OTHER` chỉ `uploaderUserId` hoặc `super_admin` được đọc/xóa.

---

## 2. API Endpoints & Chính sách Kiểm soát ([contracts/storage/openapi.json](../../contracts/storage/openapi.json))

| Endpoint Native (`/api/v1/...`) | Gateway Path | Bảo mật, Validate & ACL |
| :--- | :--- | :--- |
| `POST /files` | `POST /api/storage/files` | Yêu cầu Bearer JWT + `Idempotency-Key`; kiểm tra role (`CENTER_LOGO`, `COURT_IMAGE`, `PRODUCT_IMAGE`, `INVOICE` chỉ cho `center_manager`/`super_admin`); kiểm tra **magic bytes thực tế** (JPEG, PNG, WebP, GIF, PDF) + giới hạn dung lượng (`MAX_FILE_SIZE_BYTES`); lưu metadata `PENDING` → upload → `READY`. |
| `GET /files/{fileId}` | `GET /api/storage/files/{fileId}` | Asset public trả URL/metadata; asset private (`INVOICE`, `OTHER`) chỉ trả cho `uploaderUserId` hoặc `super_admin`. |
| `POST /files/bulk-urls` | `POST /api/storage/files/bulk-urls` | Nhận tối đa 100 `fileIds[]`; kiểm tra quyền độc lập từng `fileId` trước khi trả URL. |
| `DELETE /files/{fileId}` | `DELETE /api/storage/files/{fileId}` | Chỉ `uploaderUserId` hoặc `super_admin` được xóa; đánh dấu `deletePendingAt` → xóa object trên provider → đánh dấu `deletedAt` (lỗi provider tự thử lại trong `reconcilePending`). |
| `GET /health/live`, `GET /health/ready`, `GET /metrics` | Internal only | `/health/ready` kiểm tra MongoDB + provider; `/metrics` bảo vệ bằng `Bearer METRICS_TOKEN` constant-time. |
