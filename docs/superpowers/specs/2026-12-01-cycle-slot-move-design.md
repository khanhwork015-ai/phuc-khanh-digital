# Đổi vị trí bài trong kế hoạch chu kỳ

## Ý định

Cho phép người duyệt đổi vị trí hai bài bằng cách chọn giờ của slot đích trong nút “Lưu lịch”; hỗ trợ chuyển bài sang slot trống và gỡ bài khỏi slot mà vẫn giữ nguyên bài trong danh sách.

## Hành vi

- Cập nhật theo yêu cầu ngày 01/12/2026: có nút **Đổi lịch** ngay ở từng bài trong kế hoạch; chọn slot khác để chuyển/hoán đổi hoặc nhập ngày giờ thủ công. **Đổi bài** vẫn hiển thị khi hết bài dự bị, kèm trạng thái vô hiệu hóa và giải thích.

- Nếu giờ được lưu trùng chính xác với slot khác trong cùng chu kỳ, hoán đổi hai bài và giữ nguyên giờ của từng slot.
- Nếu slot đích đang trống, chuyển bài sang slot đó và để trống slot cũ.
- Nếu giờ không trùng slot có sẵn, giữ cách lưu lịch thủ công hiện tại và các giới hạn chu kỳ/khoảng cách 4 giờ.
- “Gỡ khỏi slot” chỉ xóa liên kết kế hoạch và giờ đã hẹn; không xóa nội dung, ghi chú, lịch sử hay trạng thái duyệt của bài.
- Cho phép đổi vị trí bài chưa đăng ở trạng thái Chờ duyệt, Chờ khách, Đã duyệt hoặc Đang sửa; không tự duyệt hay đổi trạng thái. Bài Đã đăng và Chờ đăng đang có job được bảo vệ theo quy tắc an toàn hiện hành.

## Phương án

1. Chọn giờ của slot đích trong “Lưu lịch”; backend thực hiện hoán đổi/chuyển slot đồng bộ. Thêm “Gỡ khỏi slot” tại từng bài trong kế hoạch. **Chọn phương án này** vì khớp thao tác người dùng mô tả và không cần thêm luồng chọn bài riêng.
2. Giữ nguyên “Lưu lịch” và thêm hộp thoại đổi slot trong kế hoạch. Cách này rõ ràng nhưng buộc người dùng rời điều khiển lịch họ đang dùng.

## Giới hạn và triển khai

- Thực hiện cập nhật nguồn Javis và SQLite dưới khóa engine hiện hành, có kiểm tra phiên bản/kết nối để tránh đổi chéo khi dữ liệu cũ.
- Hoán đổi/chuyển slot giữ trạng thái và bằng chứng duyệt của từng bài; không tạo job đăng.
- Chỉ thay đổi giao diện kế hoạch chu kỳ, API lịch hiện có, cycle actions/bridge và engine Python; không thay đổi bài đã đăng, lịch publish job, hay hành vi của giờ không trùng slot.
- Kiểm thử engine cho hoán đổi, chuyển vào slot trống, gỡ slot, trạng thái được giữ, job không an toàn bị từ chối và lỗi ghi được hoàn tác; kiểm tra giao diện và các bộ test/build hiện có.
