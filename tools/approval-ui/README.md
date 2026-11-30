# Web duyệt bài (approval-ui)

Máy chủ duyệt bài chạy trên máy vận hành, không chạy cùng website Next.js.

- `server.py`: API và logic (tài khoản, PIN, 2 lớp duyệt, hẹn đăng, gắn brand với Fanpage Meta).
- `index.html`: giao diện một trang.
- Thư mục `data/` (tài khoản, PIN, phiên đăng nhập, danh sách Fanpage) KHÔNG đưa lên git.

## Huỷ và thu hồi bài trên web Next.js

- `delete_post.py`: chỉ Admin được xoá bài có trạng thái `Chờ duyệt`; các trạng thái khác bị từ chối ở backend.
- `recall_post.py`: chỉ Admin được thu hồi bài `Đã đăng`, bắt buộc lý do 3–1500 ký tự và Post ID / Fanpage hợp lệ.
- Thu hồi gọi `fb_page_delete` qua MCP Hub được xác thực của Javis (hỗ trợ cả menu tool trực tiếp và `javis_run_tool`). Token Fanpage vẫn do Javis quản lý.
- Hub mặc định cùng host/cổng với `JAVIS_REMINDERS_URL` của engine. Có thể đặt `JAVIS_HUB_URL` bằng địa chỉ loopback. Token hub lấy từ `JAVIS_HUB_TOKEN`, `JAVIS_HUB_TOKEN_FILE`, `JAVIS_STATE_DIR/.hub_token`, hoặc tự tìm `server/.hub_token` từ thư mục brain lên trên. Không đưa token lên Git.
- Chỉ khi tool trả `ok: true` cho đúng Post ID, bài mới chuyển sang `Sửa lại`, lưu lịch sử thu hồi và giao lý do cho `queue_revision`. Các phê duyệt và lịch đăng cũ được xoá; `--mark-revised` đưa bài về `Chờ duyệt` để Admin duyệt lại.
- Nếu Facebook/Javis không xác nhận, bài giữ trạng thái `Đã đăng`. Nếu Facebook đã gỡ nhưng giao sửa thất bại, bài được giữ trong `Sửa lại` với thông báo lỗi để xử lý tiếp; không báo đã giao sửa thành công.
- Kiểm tra bằng fixture tạm, không gỡ bài thật: `python -B -m unittest discover -s tools/approval-ui -p "test_*.py" -v`.

## Chốt duyệt và giãn cách 4 giờ

Xem `docs/publishing-safety.md` trước khi triển khai: cập nhật cả engine thật lẫn web, đối soát job cũ và các tool đăng trực tiếp. Lệnh `--audit-publishing` chỉ đọc. Phiên CLI tự khai Admin không được chấp nhận; worker bắt buộc token, dấu duyệt hợp lệ và khóa liên tiến trình.
