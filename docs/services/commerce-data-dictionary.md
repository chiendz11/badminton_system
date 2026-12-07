# Từ điển Dữ liệu (Data Dictionary) — Phân hệ Commerce

* **Service:** `commerce-service`
* **Cơ sở dữ liệu:** PostgreSQL (Schema: `public`, quản lý qua Prisma ORM)
* **Tổng số bảng:** 11 bảng nghiệp vụ & hạ tầng

---

## 1. Tổng quan quan hệ dữ liệu

* **Danh mục & Kho:** `products` liên kết `1-N` với `inventory_balances`, `stock_receipt_items`, `stock_movements`, và `sale_items`.
* **Nhập kho:** `stock_receipts` (`1-N`) `stock_receipt_items`, đồng thời sinh bản ghi `IMPORT` trong `stock_movements`.
* **Bán hàng POS:** `sales` (`1-N`) `sale_items`, liên kết `1-1` với `invoices`, đồng thời sinh bản ghi `SALE` trong `stock_movements`.
* **Hợp đồng B2B & Hạ tầng:** `partner_contracts` quản lý gói thuê bao theo `centerId`; `idempotency_records` đảm bảo tính lũy đẳng API; `outbox_events` phục vụ phát sự kiện bất đồng bộ.

---

## 2. Chi tiết 11 Bảng Dữ liệu

### 2.1. Bảng `products` (Danh mục sản phẩm)
Lưu trữ thông tin hàng hóa kinh doanh tại các cơ sở cầu lông (nước uống, ống cầu, quấn cán, phụ kiện).

| Cột | Kiểu dữ liệu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK`, `@default(uuid())` | Khóa chính định danh sản phẩm. |
| `name` | `VARCHAR(200)` | `NOT NULL` | Tên sản phẩm hiển thị trên POS và hóa đơn. |
| `barcode` | `VARCHAR(128)` | `UNIQUE`, `NULL` | Mã vạch sản phẩm (nếu có). |
| `price` | `INTEGER` | `NOT NULL` | Đơn giá bán lẻ tính theo 1 `unitSell` (VNĐ). |
| `currency` | `VARCHAR(3)` | `NOT NULL`, `@default("VND")` | Mã tiền tệ chuẩn ISO 4217. |
| `unitSell` | `VARCHAR(40)` | `NOT NULL` | Đơn vị tính khi bán lẻ (ví dụ: `lon`, `chai`, `quả`). |
| `unitImportQuantity` | `INTEGER` | `NOT NULL`, `@default(1)` | Hệ số quy đổi: số lượng `unitSell` trong 1 đơn vị nhập kho. |
| `active` | `BOOLEAN` | `NOT NULL`, `@default(true)` | Trạng thái kinh doanh (`true`: đang bán, `false`: ngừng bán). |
| `createdAt` | `TIMESTAMPTZ(3)` | `NOT NULL`, `@default(now())` | Thời điểm tạo sản phẩm. |
| `updatedAt` | `TIMESTAMPTZ(3)` | `NOT NULL`, `@updatedAt` | Thời điểm cập nhật gần nhất. |

---

### 2.2. Bảng `inventory_balances` (Tồn kho hiện tại theo cơ sở)
Theo dõi số lượng tồn kho khả dụng (tính theo đơn vị bán lẻ `unitSell`) của từng sản phẩm tại mỗi cơ sở.

| Cột | Kiểu dữ liệu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK`, `@default(uuid())` | Khóa chính bản ghi tồn kho. |
| `centerId` | `UUID` | `NOT NULL`, `INDEX` | Mã định danh cơ sở cầu lông. |
| `productId` | `UUID` | `FK -> products.id` (`RESTRICT`) | Mã sản phẩm tương ứng. |
| `quantity` | `INTEGER` | `NOT NULL`, `@default(0)` | Số lượng tồn kho hiện tại (tính theo `unitSell`). |
| `updatedAt` | `TIMESTAMPTZ(3)` | `NOT NULL`, `@updatedAt` | Thời điểm biến động tồn kho gần nhất. |

* **Ràng buộc duy nhất:** `UNIQUE(centerId, productId)`.

---

### 2.3. Bảng `stock_receipts` (Phiếu nhập kho)
Lưu thông tin chứng từ đầu phiếu mỗi lần cơ sở nhập hàng từ nhà cung cấp.

| Cột | Kiểu dữ liệu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK`, `@default(uuid())` | Khóa chính phiếu nhập kho. |
| `centerId` | `UUID` | `NOT NULL`, `INDEX(centerId, createdAt)` | Mã cơ sở nhận hàng. |
| `supplier` | `VARCHAR(200)` | `NULL` | Tên nhà cung cấp hoặc nguồn nhập hàng. |
| `totalCost` | `INTEGER` | `NOT NULL` | Tổng giá trị tiền nhập của cả phiếu (VNĐ). |
| `currency` | `VARCHAR(3)` | `NOT NULL`, `@default("VND")` | Mã tiền tệ. |
| `actorId` | `VARCHAR(128)` | `NOT NULL` | Mã người dùng (`userId`) thực hiện lập phiếu nhập. |
| `createdAt` | `TIMESTAMPTZ(3)` | `NOT NULL`, `@default(now())` | Thời điểm lập phiếu nhập kho. |

---

### 2.4. Bảng `stock_receipt_items` (Chi tiết phiếu nhập kho)
Lưu từng dòng mặt hàng thuộc một phiếu nhập kho và kết quả quy đổi sang đơn vị bán lẻ.

| Cột | Kiểu dữ liệu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK`, `@default(uuid())` | Khóa chính dòng chi tiết nhập kho. |
| `receiptId` | `UUID` | `FK -> stock_receipts.id` (`CASCADE`) | Mã phiếu nhập kho cha. |
| `productId` | `UUID` | `FK -> products.id` (`RESTRICT`) | Mã sản phẩm được nhập. |
| `quantityImport` | `INTEGER` | `NOT NULL` | Số lượng nhập theo đơn vị nhập (thùng, hộp, lốc...). |
| `unitImportQuantity` | `INTEGER` | `NOT NULL` | Hệ số quy đổi áp dụng tại thời điểm nhập. |
| `importPrice` | `INTEGER` | `NOT NULL` | Đơn giá nhập tính trên 1 đơn vị nhập (VNĐ). |
| `addedSellUnits` | `INTEGER` | `NOT NULL` | Tổng số đơn vị bán lẻ cộng vào kho (`quantityImport * unitImportQuantity`). |

---

### 2.5. Bảng `stock_movements` (Sổ cái biến động kho)
Ghi nhật ký bất biến (append-only ledger) mọi lần tăng/giảm tồn kho để phục vụ truy vết và kiểm toán.

| Cột | Kiểu dữ liệu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK`, `@default(uuid())` | Khóa chính bản ghi biến động. |
| `centerId` | `UUID` | `NOT NULL`, `INDEX(centerId, productId, createdAt)` | Mã cơ sở phát sinh biến động. |
| `productId` | `UUID` | `FK -> products.id` (`RESTRICT`) | Mã sản phẩm biến động. |
| `type` | `StockMovementType` | `NOT NULL` | Loại biến động: `IMPORT` (nhập), `SALE` (bán), `ADJUSTMENT` (điều chỉnh). |
| `delta` | `INTEGER` | `NOT NULL` | Số lượng thay đổi (số dương khi nhập, số âm khi bán). |
| `balanceAfter` | `INTEGER` | `NOT NULL` | Số dư tồn kho ngay sau khi ghi nhận biến động. |
| `actorId` | `VARCHAR(128)` | `NOT NULL` | Mã người dùng thực hiện giao dịch. |
| `referenceId` | `UUID` | `NOT NULL` | Mã chứng từ gốc (`stock_receipts.id` hoặc `sales.id`). |
| `createdAt` | `TIMESTAMPTZ(3)` | `NOT NULL`, `@default(now())` | Thời điểm ghi nhận biến động. |

---

### 2.6. Bảng `sales` (Đơn bán hàng POS)
Lưu thông tin giao dịch bán hàng tại quầy của cơ sở.

| Cột | Kiểu dữ liệu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK`, `@default(uuid())` | Khóa chính đơn bán hàng POS. |
| `centerId` | `UUID` | `NOT NULL`, `INDEX(centerId, createdAt)` | Mã cơ sở phát sinh giao dịch. |
| `cashierUserId` | `VARCHAR(128)` | `NOT NULL` | Mã tài khoản thu ngân / quản lý tạo đơn. |
| `totalAmount` | `INTEGER` | `NOT NULL` | Tổng thanh toán của đơn hàng (VNĐ). |
| `currency` | `VARCHAR(3)` | `NOT NULL`, `@default("VND")` | Mã tiền tệ. |
| `paymentMethod` | `PaymentMethod` | `NOT NULL` | Phương thức thanh toán: `CASH` hoặc `EXTERNAL_REFERENCE`. |
| `status` | `SaleStatus` | `NOT NULL`, `@default(COMPLETED)` | Trạng thái đơn hàng (`COMPLETED`). |
| `createdAt` | `TIMESTAMPTZ(3)` | `NOT NULL`, `@default(now())` | Thời điểm hoàn tất đơn hàng. |

---

### 2.7. Bảng `sale_items` (Chi tiết đơn bán hàng POS)
Lưu danh sách từng mặt hàng, số lượng và giá bán tại thời điểm lập đơn POS.

| Cột | Kiểu dữ liệu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK`, `@default(uuid())` | Khóa chính dòng chi tiết đơn bán. |
| `saleId` | `UUID` | `FK -> sales.id` (`CASCADE`) | Mã đơn bán hàng cha. |
| `productId` | `UUID` | `FK -> products.id` (`RESTRICT`) | Mã sản phẩm được bán. |
| `quantity` | `INTEGER` | `NOT NULL` | Số lượng bán ra (tính theo `unitSell`). |
| `unitPrice` | `INTEGER` | `NOT NULL` | Đơn giá bán tại thời điểm tạo đơn (VNĐ). |
| `totalPrice` | `INTEGER` | `NOT NULL` | Thành tiền của dòng hàng (`quantity * unitPrice`). |

---

### 2.8. Bảng `invoices` (Hóa đơn bán hàng)
Lưu thông tin hóa đơn phát hành tương ứng với mỗi đơn hàng POS thành công.

| Cột | Kiểu dữ liệu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK`, `@default(uuid())` | Khóa chính hóa đơn. |
| `saleId` | `UUID` | `UNIQUE`, `FK -> sales.id` (`CASCADE`) | Mã đơn bán hàng liên kết (`1-1`). |
| `invoiceNumber` | `VARCHAR(64)` | `UNIQUE`, `NOT NULL` | Số hóa đơn duy nhất dùng để tra cứu và in ấn. |
| `totalAmount` | `INTEGER` | `NOT NULL` | Tổng giá trị hóa đơn (VNĐ). |
| `currency` | `VARCHAR(3)` | `NOT NULL`, `@default("VND")` | Mã tiền tệ. |
| `createdAt` | `TIMESTAMPTZ(3)` | `NOT NULL`, `@default(now())` | Thời điểm phát hành hóa đơn. |

---

### 2.9. Bảng `partner_contracts` (Hợp đồng B2B SaaS với Chủ sân)
Quản lý gói thuê bao phần mềm của từng cơ sở cầu lông và trạng thái hiệu lực vận hành.

| Cột | Kiểu dữ liệu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK`, `@default(uuid())` | Khóa chính hợp đồng đối tác. |
| `centerId` | `UUID` | `NOT NULL`, `INDEX(centerId, status)` | Mã cơ sở ký hợp đồng. |
| `managerId` | `VARCHAR(128)` | `NOT NULL` | Mã tài khoản `center_manager` đại diện cơ sở. |
| `packageType` | `ContractPackageType` | `NOT NULL` | Loại gói hợp đồng: `MONTHLY_3`, `MONTHLY_6`, `YEARLY_1`. |
| `startDate` | `VARCHAR(10)` | `NOT NULL` | Ngày bắt đầu hiệu lực (`YYYY-MM-DD`). |
| `endDate` | `VARCHAR(10)` | `NOT NULL` | Ngày hết hạn hợp đồng (`YYYY-MM-DD`). |
| `monthlyFee` | `INTEGER` | `NOT NULL` | Phí thuê bao hàng tháng (VNĐ). |
| `status` | `ContractStatus` | `NOT NULL`, `@default(ACTIVE)` | Trạng thái hợp đồng: `ACTIVE`, `EXPIRED`, `SUSPENDED`. |
| `statusNote` | `VARCHAR(1000)` | `NULL` | Ghi chú lý do thay đổi trạng thái hợp đồng. |
| `createdAt` | `TIMESTAMPTZ(3)` | `NOT NULL`, `@default(now())` | Thời điểm tạo hợp đồng. |
| `updatedAt` | `TIMESTAMPTZ(3)` | `NOT NULL`, `@updatedAt` | Thời điểm cập nhật hợp đồng gần nhất. |

---

### 2.10. Bảng `idempotency_records` (Lưu vết lũy đẳng giao dịch)
Đảm bảo các request ghi dữ liệu (`POST /sales`, `POST /stock-receipts`) có cùng `Idempotency-Key` không bị thực thi trùng lặp.

| Cột | Kiểu dữ liệu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK`, `@default(uuid())` | Khóa chính bản ghi lũy đẳng. |
| `actorId` | `VARCHAR(128)` | `NOT NULL` | Mã người dùng gửi request. |
| `operation` | `VARCHAR(64)` | `NOT NULL` | Tên nghiệp vụ (ví dụ: `CREATE_SALE`, `CREATE_STOCK_RECEIPT`). |
| `idempotencyKey` | `VARCHAR(128)` | `NOT NULL` | Giá trị header `Idempotency-Key` từ client. |
| `requestHash` | `VARCHAR(64)` | `NOT NULL` | Mã băm SHA-256 của payload dùng để phát hiện sai khác dữ liệu. |
| `responseStatus` | `INTEGER` | `NOT NULL` | HTTP status code đã trả về ở lần thực thi đầu tiên. |
| `responseBody` | `JSONB` | `NOT NULL` | Nội dung JSON response được cache để trả lại nếu client gửi trùng key. |
| `createdAt` | `TIMESTAMPTZ(3)` | `NOT NULL`, `@default(now())` | Thời điểm lưu bản ghi lũy đẳng. |

* **Ràng buộc duy nhất:** `UNIQUE(actorId, operation, idempotencyKey)`.

---

### 2.11. Bảng `outbox_events` (Hộp thư sự kiện tích hợp — Transactional Outbox)
Lưu các sự kiện nghiệp vụ phát sinh trong cùng database transaction để worker/broker đẩy ra hệ thống nhắn tin bất đồng bộ (RabbitMQ).

| Cột | Kiểu dữ liệu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK`, `@default(uuid())` | Khóa chính sự kiện outbox. |
| `type` | `VARCHAR(128)` | `NOT NULL` | Tên loại sự kiện (ví dụ: `commerce.sale.completed`). |
| `aggregateId` | `UUID` | `NOT NULL` | Mã thực thể phát sinh sự kiện (ví dụ: `saleId`, `contractId`). |
| `correlationId` | `VARCHAR(128)` | `NULL` | Mã truy vết request xuyên suốt (`X-Request-Id`). |
| `payload` | `JSONB` | `NOT NULL` | Dữ liệu chi tiết của sự kiện. |
| `createdAt` | `TIMESTAMPTZ(3)` | `NOT NULL`, `@default(now())` | Thời điểm tạo sự kiện trong transaction. |
| `publishedAt` | `TIMESTAMPTZ(3)` | `NULL`, `INDEX(publishedAt, createdAt)` | Thời điểm sự kiện được phát thành công (`NULL` nếu chưa phát). |
