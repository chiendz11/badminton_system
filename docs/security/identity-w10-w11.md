# W10-N3 / W11-N3 — Identity và phân quyền

Ngày kiểm tra 29/11/2026. Bản gốc `43b20722fe33e8e0e968937199f774e03c56592a`.
Phạm vi theo `docs/planning/ke_hoach_badminton_de_hieu.csv`. W12-N3, WSS/load test của Social và nhà cung cấp email production chưa thuộc đợt này.

## Hành vi đã kiểm chứng

- Gateway và Booking Core tra cứu Identity trên từng yêu cầu có Bearer token đến API được bảo vệ, không cache quyết định quyền. Identity kiểm tra trạng thái hiện tại ở các API tài khoản. Khi khóa hoặc đổi role thực sự, Identity tăng `authVersion` và thu hồi session trong cùng transaction với audit/outbox. JWT cũ bị từ chối ngay ở yêu cầu tiếp theo, kể cả sau khi mở khóa hoặc khôi phục role. Gửi lại cùng trạng thái/role không thu hồi phiên mới.
- Chỉ tài khoản đang hoạt động, đã xác minh, có role `center_manager` được nhận phân công. `super_admin` vận hành nền tảng và có quyền xử lý trung tâm tạm thời.
- Core lưu `managerAuthVersion` tại lúc giao quyền. Hạ role hoặc khóa làm phân công cũ mất hiệu lực. Khôi phục role không tự khôi phục phân công. Admin phải bàn giao rõ ràng. API ownership nội bộ trả `managementMode=PLATFORM`, `managerId=null` khi phân công không còn hợp lệ; ID lịch sử trong DB được giữ lại.
- Trước khi hạ role quản lý, Identity thử gửi thông báo qua Mailpit. Không chờ người nhận đọc thư. Gửi lỗi vẫn thu hồi quyền và trả `notificationEmailSent=false` để Admin biết cần liên hệ lại. Thông báo diễn đạt việc chuẩn bị thu hồi vì transaction sau đó có thể thất bại.
- Tài khoản cũ chưa xác minh bị chặn login/refresh và API được bảo vệ. Resend có thể phát token đầu tiên cho tài khoản cũ. Dev seed chỉ đánh dấu verified cho tài khoản demo được tạo mới, giữ nguyên tài khoản đã có; không seed production.
- JWT thiếu hạn dùng, thiếu/sai phiên bản quyền, sai chữ ký/role hoặc header quyền tự dựng bị từ chối. User thường không gọi được các API quản trị. JWT người dùng không thay thế service token nội bộ. Gateway không mở proxy `/internal/identity/*`.
- Chủ tài khoản khác không đọc được booking/history, không xác nhận reservation của người khác. Manager không sửa trung tâm ngoài phân công. Xác nhận reservation không thuộc user trả 404 để tránh lộ sự tồn tại; các trường hợp quyền khác trả 401/403 theo endpoint.
- Kiểm thử cookie kiểm tra `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/api/auth`, không có `Domain`; refresh xoay vòng, reuse tuần tự hoặc đồng thời thu hồi session; logout xóa cookie và có thể gọi lặp lại.
- Identity mất kết nối làm các yêu cầu cần xác minh trả 503. Không tiếp tục dùng quyền cũ trong lúc lỗi. Lookup có timeout 3 giây.

## Bằng chứng kiểm thử

| Bộ kiểm tra | Kết quả |
| --- | --- |
| Identity unit / contract / integration | 5 / 3 / 73 test qua |
| Booking Core unit / contract / integration | 35 / 5 / 21 test qua |
| Gateway unit / contract / integration | 52 / 2 / 9 test qua |
| Admin unit | 21 test qua |
| Ba service thật, PostgreSQL và Mailpit riêng | 8 nhóm kịch bản qua |
| Lint và typecheck Auth Contracts, Identity, Core, Gateway; lint Admin thay đổi | Qua |
| Prisma validate và migration trên DB mới cho cả hai service | Qua |
| OpenAPI và ví dụ Identity, Booking, Gateway | Qua |

Runner `services/api-gateway/test/system/current-authorization.mjs` tự tạo PostgreSQL/Mailpit và DB riêng, chạy migration, khởi động ba service thật, kiểm thử rồi thu dọn. Nó không dùng DB local của người phát triển. Docker phải đang chạy. Cài dependencies và chạy từ gốc repo:

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd --filter @badminton/api-gateway test:system
```

Gateway `test:integration` cũng chạy runner này sau bộ integration hiện có, để CI không chỉ dựa trên mock lookup.

## Quét bảo mật

Semgrep 1.186.0 dùng `p/typescript` và `p/security-audit`, quét 106 file trong `packages/auth-contracts/src`, `services/identity/src`, `services/booking-core/src`, `services/api-gateway/src`. Có **0 finding, 0 scan error**. Trivy 0.76.2 secret scan trên bản chụp các file được Git theo dõi và file mới của patch, không gồm dependencies/build, có **0 phát hiện**. Đây không phải quét lịch sử Git hay secret của môi trường triển khai.

Trivy quét ba image runtime build từ Dockerfile của repo, chế độ `--scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --ignorefile .trivyignore`. Identity, Core và Gateway đều có **0 High/Critical còn lại theo bộ lọc này**. Không thêm ngoại lệ để đạt kết quả. Các ngoại lệ có sẵn vẫn là `CVE-2026-111181`, `CVE-2026-113872`, `GHSA-6q48-6c7w-9gw2`, `CVE-2026-76844`, `CVE-2026-85091`, `CVE-2026-40345`. Các lỗi chưa có bản vá và severity thấp hơn không nằm trong kết luận này. Rule pack và cơ sở dữ liệu scanner có thể thay đổi, cần quét lại ở CI.

Các báo cáo JSON máy đọc được của lượt chạy được lưu cùng artifact patch để đối chiếu. Không thêm suppression mới và không sửa `.trivyignore`.

## Giới hạn cần giữ rõ

- Kết quả cookie là kiểm thử HTTP có kiểm tra header và luồng session thật. Chưa thay thế kiểm thử browser qua HTTPS/Ingress production của W12.
- Logout/reuse thu hồi refresh session. Access JWT đã phát vẫn có thể dùng đến `exp` nếu trạng thái, role và `authVersion` không đổi. Thu hồi ngay trong đợt này áp dụng cho khóa/đổi role.
- Gateway/Core phụ thuộc Identity trên từng yêu cầu được xác thực. Cần xem độ sẵn sàng và tải ở W12 trước khi cân nhắc cache; không tự thêm cache làm chậm thu hồi quyền.
- Identity `CenterAssignment` là metadata phân công. Quyền vận hành trung tâm do Core `Center.managerId` và `managerAuthVersion` quyết định. Chỉ cập nhật Identity assignment không hoàn tất bàn giao trong Core. Chưa có đồng bộ hai chiều giữa hai kho.
- Service khác tự kiểm tra JWT mà không dùng luồng Gateway/Core chưa nhận cam kết thu hồi tức thời của patch này. Cần tích hợp kiểm tra trạng thái tương tự khi mở rộng phạm vi.
