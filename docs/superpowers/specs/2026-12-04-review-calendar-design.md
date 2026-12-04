# Lịch duyệt bài và lịch riêng từng bài

Theo yêu cầu ngày 04/12/2026, thay giao diện kế hoạch cố định bằng lịch tháng dùng chung cho nội bộ và khách. Giữ nhận diện Phúc Khánh Digital hiện tại, Next/React và engine có sẵn; không thêm thư viện hoặc thay đổi schema.

- Lịch 7 cột có điều hướng tháng/hôm nay; thẻ chứa tiêu đề, ảnh nhỏ và trạng thái. Chờ nội bộ màu xám, chờ khách vàng, đã duyệt/chờ đăng xanh biển, đã đăng xanh lá. Bài chưa đăng có lịch đã qua chuyển đỏ. Bài chưa có lịch hiện trong vùng riêng.
- Click thẻ mở popup hiện có, chỉ thao tác nội dung/duyệt theo quyền. Không kéo thả hoặc đổi lịch từ popup lịch. Khách thấy tóm tắt bài nội bộ nhưng không mở hoặc truy cập nội dung chi tiết qua API.
- Danh sách bài phía dưới có lịch riêng dễ lưu. Không bắt buộc gắn slot hoặc ở trong chu kỳ cũ. Giữ giãn cách 4 giờ/Fanpage, giờ Việt Nam và chốt lịch tương lai ở máy chủ.
- Nút Xếp lịch cạnh Brand Kit/Làm mới áp dụng một Brand được cấp quyền. Giữ lịch tương lai và bài đã đăng; phân bổ bài chưa có lịch/quá hạn theo chỉ tiêu chu kỳ hiện có hoặc ưu tiên một bài mỗi ngày. Không tự duyệt/đăng.
- Giữ khóa engine, kiểm tra phiên/quyền, dấu duyệt, hủy job an toàn và xử lý kết quả đăng chưa rõ. Không xóa dữ liệu kế hoạch cũ hoặc thay đổi dữ liệu production.

Cách triển khai được chọn: lịch là lớp tổng quan trên dữ liệu bài viết, tận dụng popup và API hiện có. Giữ kế hoạch làm nguồn bắt buộc sẽ không giải quyết khó dời lịch; thay engine hoặc thêm hệ thống lịch mới không cần thiết.

Kiểm chứng: test hồi quy quyền khách, lịch vượt chu kỳ, giãn cách/mốc giờ, job quá hạn; toàn bộ Node/Python suites, lint, typecheck, build và kiểm tra render desktop/mobile bằng fixture cục bộ. Phạm vi ban đầu chưa gồm commit/push/deploy; yêu cầu tiếp ngày 04/12/2026 cho phép hoàn thiện rồi commit/push, chưa yêu cầu deploy/restart dịch vụ. Kết quả kiểm tra nằm trong kế hoạch triển khai cùng ngày.
