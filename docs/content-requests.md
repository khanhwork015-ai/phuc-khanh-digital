# Yêu cầu nội dung từ khách

## Luồng sử dụng

Trong trang duyệt, khách chọn Brand rồi bấm **Yêu cầu nội dung** bên cạnh Brand Kit. Popup có gửi yêu cầu mới, lịch sử và trao đổi bổ sung. Nội dung gốc giữ nguyên. Ngày mong muốn chỉ là đề xuất, không tạo lịch đăng.

Dashboard có mục **Yêu cầu nội dung**, đếm số chưa tiếp nhận. Admin/Mod mở yêu cầu để tiếp nhận, phân công người có quyền trên Brand, ghi chú nội bộ, phản hồi và cập nhật tiến độ. Director chỉ xem. Chuyển **Cần bổ sung thông tin** hoặc **Hoàn tất** phải có phản hồi công khai. Khi khách bổ sung, yêu cầu đang cần thông tin chuyển về Đã tiếp nhận. Không tự gọi AI, đổi Brand Kit, tạo bài hoặc sửa lịch.

Khách chỉ xem yêu cầu của chính tài khoản mình trên Brand còn được gán. API khách không trả ghi chú nội bộ, danh sách nhân sự hoặc lỗi giao thông báo. Khóa gửi ngăn tạo trùng khi khách bấm lại sau timeout; version ngăn hai người ghi đè thay đổi.

## Cấu hình Discord

Thêm các biến sau vào môi trường **cả hai tiến trình**, không đưa giá trị bí mật vào Git:

```dotenv
DASHBOARD_PUBLIC_URL=https://dashboard.phuckhanh.digital
# Tạo webhook ngay tại kênh yêu-cầu-mới-từ-khách.
DISCORD_CONTENT_REQUESTS_WEBHOOK_URL=
# Tạo webhook ngay tại kênh báo-cáo-công-việc-khách.
DISCORD_WORK_REPORT_WEBHOOK_URL=
# Dùng khóa tích hợp Javis hiện có, worker trên dashboard cần biến này.
JAVIS_SYNC_API_KEY=
```

Không có fallback giữa hai webhook. Nếu thiếu/sai cấu hình, yêu cầu vẫn lưu thành công và hàng đợi chờ cấu hình; admin thấy tình trạng này trong chi tiết yêu cầu. Hai webhook không được giống nhau. Người cấu hình phải chọn đúng kênh khi tạo webhook; tên kênh trong ảnh không cung cấp channel ID hoặc credential.

Sau khi lưu yêu cầu, Next.js `after` thử gửi chi tiết. Khi chạy bằng `npm run start:dashboard`, worker gọi dispatch mỗi 60 giây để xử lý lại thông báo chờ; `start:approval` không tạo worker thứ hai. Nếu dùng lệnh `next start` riêng, tiến trình khác cần gọi API dispatch bên dưới định kỳ hoặc khởi động qua script dashboard. Khóa hàng đợi trong SQLite ngăn hai worker nhận cùng sự kiện. Lỗi mạng/5xx/429 thử lại với backoff tối đa 1 giờ (tôn trọng retry_after hợp lệ đến 24 giờ). Lock gửi hết hạn sau 2 phút để phục hồi khi process bị dừng.

Web dùng `wait=true` và chỉ đánh dấu sent khi Discord trả message ID. Nếu Discord đã nhận nhưng kết nối đứt trước khi trả kết quả hoặc process dừng ngay trước khi ghi sent, lần thử lại có thể xuất hiện thông báo lặp. Mã YC trong thông báo luôn giữ nguyên. Bấm gửi lại ở web không tạo thêm yêu cầu hoặc sự kiện mới. Webhook tắt mọi mentions, không thực thi nội dung khách như chỉ thị cho AI.

HTTP 401/403/404 giữ thông báo lại, ngừng thử webhook bị từ chối cho đến khi cấu hình webhook thay đổi. Database chỉ lưu SHA-256 của cấu hình lỗi, không lưu URL/token webhook. Sau 429, dừng lượt dispatch hiện tại và chờ backoff.

## Nối vào báo cáo hiện có của bot

Mã tạo/lịch gửi báo cáo của bot nằm ngoài repo này. Không tự tạo lịch mới. Tại đúng bước bot lập báo cáo hiện có, dùng một trong hai cách:

1. **Khuyến nghị:** lấy `contentRequestReportText` từ `GET /api/integrations/javis/sync`, hoặc `reportText` từ API bên dưới, rồi ghép vào báo cáo công việc khách. Nội dung này chỉ tổng hợp số nhận mới/hoàn tất trong kỳ, tồn hiện tại theo trạng thái và theo Brand, cùng link dashboard.
2. Nếu muốn một tin tổng hợp riêng trong cùng kênh báo cáo, gọi `action=report`; web gửi qua `DISCORD_WORK_REPORT_WEBHOOK_URL`. Mỗi khoảng ngày chỉ xếp hàng một lần, tránh bot retry làm gửi lặp. Không dùng đồng thời cách 1 và 2 cho cùng kỳ nếu không muốn hai phần tổng hợp.

Tất cả API tích hợp bên dưới yêu cầu `Authorization: Bearer <JAVIS_SYNC_API_KEY>`, gọi qua cổng dashboard (cổng duyệt chặn API tích hợp).

### Lấy tổng hợp

```http
GET /api/integrations/javis/content-requests?from=2026-12-01&to=2026-12-01
Authorization: Bearer <JAVIS_SYNC_API_KEY>
```

Trả `summary`, `reportText`, `detailChannel`. Mặc định là hôm nay theo giờ Việt Nam. Khoảng ngày bao gồm cả hai đầu, tối đa 366 ngày. `received` tính lúc gửi yêu cầu; `completed` tính lúc chuyển Hoàn tất; `backlog` là tồn hiện tại. Không trả nội dung gốc, tài liệu, tài khoản khách hoặc ghi chú nội bộ.

### Xếp hàng và gửi phần tổng hợp

```http
POST /api/integrations/javis/content-requests
Authorization: Bearer <JAVIS_SYNC_API_KEY>
Content-Type: application/json

{"action":"report","from":"2026-12-01","to":"2026-12-01"}
```

`report.queued` cho biết vừa tạo sự kiện mới hay kỳ này đã được xếp hàng. `delivery.sent`, `delivery.failed`, `delivery.waitingForConfiguration` là kết quả gửi đợt này; `ok:true` không có nghĩa mọi thông báo đã đến Discord. Trạng thái sent được lưu riêng sau khi Discord trả thành công.

### Thử gửi hàng đợi

```http
POST /api/integrations/javis/content-requests
Authorization: Bearer <JAVIS_SYNC_API_KEY>
Content-Type: application/json

{"action":"dispatch"}
```

Mỗi lượt nhận tối đa 5 sự kiện đến hạn. Không ghi webhook/token vào response hoặc thông báo lỗi.

## Nâng cấp và kiểm chứng

Migration chỉ thêm `content_requests`, `content_request_messages`, `content_request_notifications` và index. Database đã có users sẽ được `VACUUM INTO` vào `data/backups` (cùng thư mục DB được cấu hình) trước lần nâng cấp. Không xóa hoặc tái tạo bảng dữ liệu cũ.

```powershell
npm test
npm run typecheck
npm run lint
npm run build
python -B -m unittest discover -s tools/approval-ui -p 'test_*.py'
```

Kiểm tra UI và HTTP với SQLite QA riêng qua `LOCAL_DB_PATH`; không dùng tài khoản hoặc dữ liệu production. Kiểm thử webhook dùng transport giả, không gửi tin nhắn vào Discord thật. Triển khai web chưa tự cấu hình webhook hoặc cập nhật chương trình báo cáo bên ngoài.
