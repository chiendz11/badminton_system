# Cẩm nang Vận hành Phân hệ Commerce (POS, Kho hàng & Hợp đồng B2B SaaS)

Tài liệu hướng dẫn quy trình vận hành phân hệ Commerce dành cho **Quản trị viên hệ thống (`super_admin`)** và **Chủ sân / Quản lý cơ sở (`center_manager`)**.

---

## 1. Phân quyền & Điều kiện kích hoạt

| Vai trò | Phạm vi truy cập | Quyền thao tác chính |
| :--- | :--- | :--- |
| **`super_admin`** | Toàn hệ thống (mọi cơ sở) | Tạo mới hợp đồng B2B SaaS, cập nhật trạng thái hợp đồng (`ACTIVE` / `EXPIRED` / `SUSPENDED`), tra cứu báo cáo và dữ liệu liên cơ sở. |
| **`center_manager`** | Chỉ cơ sở được phân công (`centerId`) | Khai báo danh mục sản phẩm, lập phiếu nhập kho, bán hàng tại quầy (POS), xuất/in hóa đơn, xem báo cáo doanh thu POS và theo dõi hạn hợp đồng của cơ sở. |

> **Quy tắc chặn giao dịch theo hợp đồng:** Cơ sở bắt buộc phải có ít nhất một hợp đồng đối tác ở trạng thái `ACTIVE` và còn trong thời hạn (`startDate` – `endDate`). Nếu hợp đồng chuyển sang `EXPIRED` hoặc `SUSPENDED`, mọi thao tác nhập kho và tạo đơn bán hàng POS của cơ sở đó sẽ bị hệ thống từ chối.

---

## 2. Quy trình cho Quản trị viên Hệ thống (`super_admin`)

### 2.1. Khởi tạo Hợp đồng B2B SaaS cho cơ sở mới
1. Đăng nhập vào cổng quản trị (`apps/admin`), mở mục **POS & Hợp đồng** -> tab **Hợp đồng B2B SaaS**.
2. Nhập đầy đủ thông tin hợp đồng:
   * **Center ID (`centerId`):** Mã UUID của cơ sở cầu lông.
   * **Manager ID (`managerId`):** Mã định danh tài khoản `center_manager` phụ trách cơ sở.
   * **Gói dịch vụ (`packageType`):** Chọn `MONTHLY_3` (3 tháng), `MONTHLY_6` (6 tháng) hoặc `YEARLY_1` (1 năm).
   * **Phí hàng tháng (`monthlyFee`):** Số tiền VNĐ/tháng (số nguyên).
   * **Ngày bắt đầu (`startDate`) & Ngày kết thúc (`endDate`):** Định dạng `YYYY-MM-DD`.
3. Nhấn **Tạo** để kích hoạt hợp đồng ở trạng thái mặc định `ACTIVE`.

### 2.2. Cập nhật trạng thái Hợp đồng (`ACTIVE` / `EXPIRED` / `SUSPENDED`)
* Tại bảng **Danh sách hợp đồng B2B SaaS**, chọn trạng thái mới ở cột **Đổi trạng thái**:
  * `ACTIVE`: Đang hoạt động bình thường.
  * `SUSPENDED`: Tạm ngưng dịch vụ (do vi phạm điều khoản hoặc chậm thanh toán phí SaaS).
  * `EXPIRED`: Đã hết hạn hợp đồng.
* Hệ thống ghi nhận ngay lập tức và đồng bộ trạng thái chặn/mở quyền giao dịch của cơ sở tương ứng.

---

## 3. Quy trình cho Chủ sân / Quản lý cơ sở (`center_manager`)

### 3.1. Theo dõi Hợp đồng B2B SaaS
* Trên cổng `apps/web` (mục **Hợp đồng**) hoặc `apps/admin` (tab **Hợp đồng B2B SaaS**), Chủ sân kiểm tra được gói cước đang sử dụng, phí duy trì hàng tháng, ngày hết hạn (`endDate`) và trạng thái hiệu lực hiện tại.

### 3.2. Khai báo Sản phẩm & Quy đổi đơn vị nhập – bán
1. Tạo sản phẩm mới (`POST /api/v1/products`) với các thông số:
   * **Tên sản phẩm (`name`)** và **Mã vạch (`barcode`, tùy chọn, duy nhất)**.
   * **Giá bán lẻ (`price`):** Đơn vị VNĐ.
   * **Đơn vị bán lẻ (`unitSell`):** Ví dụ `lon`, `chai`, `quả`, `cuốn`.
   * **Hệ số quy đổi nhập (`unitImportQuantity`):** Số lượng đơn vị bán lẻ trong 1 đơn vị nhập kho (ví dụ: 1 thùng nước = `24` chai, 1 hộp cầu = `12` quả).

### 3.3. Nhập kho hàng hóa
1. Lập phiếu nhập kho (`POST /api/v1/stock-receipts`) kèm thông tin nhà cung cấp (`supplier`) và danh sách mặt hàng nhập (`quantityImport`, `importPrice`).
2. Hệ thống tự động tính số lượng đơn vị bán lẻ cộng thêm:
   $$\text{addedSellUnits} = \text{quantityImport} \times \text{unitImportQuantity}$$
3. Số dư tồn kho (`inventory_balances`) được cộng dồn và ghi vết biến động `IMPORT` vào sổ cái kho (`stock_movements`).
4. Hệ thống sử dụng header `Idempotency-Key` cho mỗi phiếu nhập để ngăn ngừa cộng trùng tồn kho khi mạng chập chờn hoặc thao tác gửi lại.

### 3.4. Bán hàng POS & Xuất/In Hóa đơn
1. Mở tab **Bán hàng POS & Doanh thu**:
   * Chọn các mặt hàng khách mua từ danh mục sản phẩm và điều chỉnh số lượng.
   * Chọn phương thức thanh toán: **Tiền mặt (`CASH`)** hoặc **Chuyển khoản / Mã tham chiếu (`EXTERNAL_REFERENCE`)**.
2. Nhấn **Tạo đơn & Xuất hóa đơn**:
   * Giao diện đính kèm một `Idempotency-Key` duy nhất cho giỏ hàng hiện tại nhằm chống double-click tạo trùng đơn hàng và trừ kho 2 lần.
   * Backend kiểm tra tồn kho khả dụng (`quantity >= số lượng mua`), trừ tồn kho, ghi biến động `SALE` vào `stock_movements`, tạo bản ghi `sales`, phát hành `invoices` và đẩy sự kiện sang `outbox_events`.
3. Ngay sau khi thanh toán thành công (hoặc khi bấm **Xem hóa đơn** trong bảng báo cáo), màn hình hiển thị chi tiết hóa đơn (`GET /api/v1/invoices/:id`) và cho phép nhấn **In hóa đơn** để in biên lai cho khách.

### 3.5. Đối soát Báo cáo Doanh thu cuối ngày
* Trong mục **Báo cáo doanh thu POS** (`GET /api/v1/reports/sales`), chọn khoảng thời gian từ ngày – đến ngày và nhấn **Xem báo cáo** để kiểm tra tổng doanh thu, tổng số đơn hoàn tất (`COMPLETED`) và chi tiết từng giao dịch theo cơ sở.

---

## 4. Xử lý sự cố thường gặp

| Tình huống | Nguyên nhân | Cách xử lý |
| :--- | :--- | :--- |
| Báo lỗi không đủ tồn kho khi tạo đơn POS | Số lượng đặt mua vượt quá `quantity` hiện có trong `inventory_balances` của cơ sở. | Kiểm tra tab **Tồn kho**, lập phiếu nhập bổ sung trước khi thanh toán. |
| Bị từ chối thao tác với lỗi liên quan đến hợp đồng | Cơ sở chưa có hợp đồng `ACTIVE` hoặc đã quá `endDate`. | Liên hệ `super_admin` gia hạn hoặc kích hoạt lại hợp đồng sang `ACTIVE`. |
| Lỗi xung đột `Idempotency-Key` (`409 Conflict`) | Cùng một `Idempotency-Key` nhưng nội dung giỏ hàng đã bị thay đổi so với lần gửi trước. | Làm mới giỏ hàng để sinh `Idempotency-Key` mới rồi thực hiện lại giao dịch. |
