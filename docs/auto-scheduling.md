# Lịch bài đăng và xếp lịch tự động

Cập nhật 04/12/2026: trang duyệt sử dụng lịch tháng và lịch riêng từng bài, thay cho giao diện kế hoạch/ô cố định.

## Cách sử dụng

- Lịch phía trên dùng để theo dõi tổng quan. Chọn tháng hoặc Hôm nay; click bài để xem popup và thao tác theo quyền. Popup lịch không đổi ngày giờ.
- Xám: chờ nội bộ duyệt/đang sửa; vàng: chờ khách duyệt; xanh biển: đã duyệt/chờ đăng; xanh lá: đã đăng; đỏ: bài chưa đăng có lịch quá hạn. Bài chưa có lịch nằm trong vùng riêng.
- Khách thấy tiêu đề và ảnh nhỏ của bài nội bộ, nhưng không mở hoặc sửa/duyệt được. API giữ nội dung chi tiết và góp ý nội bộ khỏi phản hồi cho khách.
- Để đổi lịch, dùng ô ngày/giờ và **Lưu lịch** tại bài trong danh sách phía dưới. Từ popup lịch, **Đi tới bài để đổi lịch** sẽ hiện đúng bài kể cả khi đang lọc trạng thái.
- Chọn một Brand rồi bấm **Xếp lịch** bên phải, cạnh Brand Kit/Làm mới. Chỉ tài khoản được cấp quyền Brand mới xếp lịch. Nút **Tạo bài** và tiến độ tạo bài vẫn được giữ riêng.

## Quy tắc lịch

- Tất cả giờ được hiểu theo Việt Nam (UTC+7), kể cả máy chủ ở múi giờ khác.
- Tối thiểu **4 giờ/Fanpage**, tính cả giờ đăng thực tế, lịch bài đang sửa và các lịch đã giữ cho bài. Brand khác nhau có thể trùng giờ.
- Lưu lịch thủ công phải còn hơn **2 phút** trước giờ đăng. Xếp tự động dùng thời gian chuẩn bị **2 giờ** và các khung giờ của Fanpage (mặc định 12:00/20:00).
- Xếp tự động giữ các lịch tương lai hợp lệ và bài đã đăng; chỉ xếp bài chưa có lịch, lịch sai hoặc đã quá hạn/gần hết hạn. Mặc định ưu tiên một bài/ngày. Chỉ tiêu chu kỳ cũ còn hiệu lực được dùng làm căn cứ giãn đều, không còn ép bài vào ô cố định hoặc trong giới hạn ngày của chu kỳ.
- Lưu lịch riêng không hoán đổi lịch của bài khác. Liên kết ô kế hoạch cũ của bài được tách an toàn; dữ liệu kế hoạch cũ được giữ, không có migration mới.
- Bài chờ đăng cần engine xác nhận hủy job cũ trước khi đổi lịch. Phiên đăng dở/chưa rõ kết quả phải đối soát. Giữ dấu duyệt hợp lệ và đưa về Đã duyệt để hẹn đăng lại; thiếu dấu thì về Chờ duyệt. Không tự tạo dấu duyệt, duyệt bài hoặc đăng Facebook khi xếp lịch.
- Lịch thiếu, sai, quá hạn hoặc còn dưới 2 phút bị chặn duyệt/hẹn đăng lại ở giao diện, API và engine. Sửa nội dung, yêu cầu sửa, hủy/thu hồi vẫn theo quyền và trạng thái hiện có.
- Trang duyệt không còn nút/API Đăng ngay bỏ qua quy tắc giãn cách.

## Kiểm thử và triển khai

```powershell
npm test
npm run typecheck
npm run lint
npm run build
python -B -m unittest discover -s tools/approval-ui -p 'test_*.py'
```

Fixture kiểm tra ngày Việt Nam, biên tháng, màu quá hạn, summary khách/direct-ID, lịch ngoài chu kỳ cũ, giữ lịch tương lai, giãn cách và hủy job an toàn. Dùng Python có Pillow cho bộ test ảnh.

Web chạy engine đi kèm checkout. Khi triển khai cần lấy đủ `tools/approval-ui/`, gồm helper mới `calendar_schedule.py`, build và restart đúng dịch vụ. Không thay đổi dữ liệu/runtime sản xuất chỉ để kiểm thử. Không fallback sang lưu SQLite khi runtime đã cấu hình nhưng lỗi. Xem [an toàn đăng bài](publishing-safety.md) để đối soát worker/job cũ.
