# Yêu cầu nội dung từ khách

Thiết kế được người dùng chốt trong cuộc trao đổi ngày 01/12/2026, cho phép triển khai trực tiếp.

## Mục tiêu và luồng

Khách gửi yêu cầu tại trang duyệt, xem lịch sử và trả lời khi cần bổ sung. Admin hoặc Mod có quyền trên Brand tiếp nhận, ghi chú nội bộ, phản hồi công khai, phân công và cập nhật tiến độ. Director chỉ xem. Không tự giao AI viết, thay Brand Kit, đổi kế hoạch hoặc đăng bài.

Popup có Brand hiện tại, nội dung mong muốn bắt buộc, ngày mong muốn và các liên kết tham khảo tùy chọn. Người gửi lấy từ phiên đăng nhập. Yêu cầu gốc giữ nguyên, trao đổi bổ sung được lưu riêng. Trạng thái: Đã gửi, Đã tiếp nhận, Cần bổ sung thông tin, Đang thực hiện, Hoàn tất.

## Các hướng đã cân nhắc

- Gửi thẳng cho AI: nhanh nhưng chưa có brief được xác nhận.
- Chỉ gửi Discord: gọn nhưng khó theo dõi và có thể bỏ sót.
- Đã chọn: lưu yêu cầu trên dashboard, báo Discord, người phụ trách chốt brief rồi mới giao việc.

## Discord và báo cáo

Chi tiết từng yêu cầu gửi ngay vào #yêu-cầu-mới-từ-khách, gồm khách, tài khoản, Brand, nội dung, ngày mong muốn, tài liệu và liên kết dashboard. Không fallback sang kênh báo cáo. Kênh #báo-cáo-công-việc-khách nhận phần tổng hợp số lượng/trạng thái theo Brand; không lặp nội dung chi tiết.

Repo hiện chưa có cấu hình Discord hoặc mã lịch báo cáo bên ngoài của bot. Bổ sung webhook riêng, hàng đợi thông báo bền vững, worker thử lại và API được bảo vệ bằng JAVIS_SYNC_API_KEY để bot lấy/gửi tổng hợp vào lịch báo cáo hiện hữu. Không tự tạo lịch báo cáo mới.

## Ràng buộc

Tái sử dụng Next.js, SQLite, xác thực và giao diện hiện có; không thêm thư viện. Migration thêm bảng và index, backup database trước nâng cấp. Khách chỉ xem yêu cầu do tài khoản mình gửi trên Brand còn được gán; Mod chỉ xem/sửa Brand được gán. Gửi lặp cùng khóa không tạo trùng. Cập nhật kiểm tra version. Ghi chú nội bộ và danh sách nhân sự không trả về API khách.

Chưa có webhook thật thì giữ hàng đợi và hiển thị rõ trạng thái chờ cấu hình; không báo đã gửi Discord. Nội dung khách là dữ liệu, không được thực thi như chỉ thị cho AI; webhook tắt mentions. Giữ nguyên thay đổi đang có ở luồng duyệt/thu hồi bài.
