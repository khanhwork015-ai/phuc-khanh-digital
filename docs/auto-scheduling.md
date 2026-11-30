# Tự sắp lịch từng bài và tất cả

## Quy chuẩn đang áp dụng

- Mỗi Fanpage: hai bài cách nhau **ít nhất 4 giờ**, tính cả giờ đăng thực tế và các bài đã giữ lịch. Các Fanpage khác nhau có thể dùng cùng khung giờ.
- Giờ Việt Nam (`Asia/Ho_Chi_Minh`). Mặc định thử nghiệm **12:00 và 20:00**, tức hai khung/ngày; không ép thêm bài khi kín chỗ.
- Khung tự động phải cách hiện tại ít nhất **2 giờ** để còn thời gian kiểm tra và duyệt. Bài chưa kịp duyệt đến giờ phải sắp lại.
- Nếu Brand có `preferred_post_hours` trong `ket-noi.md`, sử dụng các khung đó nhưng vẫn bắt buộc khoảng cách 4 giờ. Không dịch một khung bận thành giờ lẻ bằng cách cộng từng phút; tìm khung hợp lệ tiếp theo.
- Tìm trong tối đa 180 ngày; hết chỗ thì báo lỗi, không ép trùng lịch.
- Nút **Tự sắp lịch tất cả (N)**: sắp lại các bài Chờ duyệt, Chờ khách duyệt, Đã duyệt nhưng chưa hẹn đăng của Brand đang chọn; chọn Tất cả thì gồm các Fanpage tài khoản được cấp quyền. Bộ lọc tìm kiếm/trạng thái không thay phạm vi Brand của nút này.
- Giữ nguyên bài Chờ đăng/Đã đăng, các mốc đăng thật và trạng thái duyệt. Sắp lịch không duyệt bài và không tạo job đăng Facebook.
- Nguồn thiếu giờ đăng thật, có phiên đăng chưa rõ kết quả, bài đã đổi trạng thái hoặc quyền không hợp lệ: dừng và báo lý do. Không bỏ qua mốc an toàn.

## Cơ sở chọn giờ mặc định

Tra cứu ngày 30/11/2026:

- [Sprout Social, báo cáo Facebook 2026](https://sproutsocial.com/insights/best-times-to-post-on-facebook/) ghi nhận khung tương tác mạnh 12–20 giờ vào thứ Ba/thứ Tư; thứ Hai tập trung 12–13 giờ, thứ Năm 12–14 giờ và 20 giờ. Đây là dữ liệu tổng hợp theo giờ địa phương, không phải thống kê riêng người dùng Việt Nam hay từng Fanpage.
- [Hootsuite, nghiên cứu Facebook 2025 được cập nhật 2026](https://blog.hootsuite.com/best-time-to-post-on-facebook/) lại thiên về buổi sáng 5–8 giờ và nhấn mạnh khác biệt theo ngành, đối tượng và múi giờ.

Vì hai tập dữ liệu khác nhau, **12:00/20:00 là lựa chọn thử nghiệm vận hành**, không phải khẳng định mọi Brand đều đạt lượt xem cao nhất. Dùng Active times/Insights của từng Fanpage, theo dõi reach và tương tác theo khung trong 2–4 tuần rồi điều chỉnh `preferred_post_hours`. Chưa kết nối dữ liệu Insights nên hệ thống không tự nhận là đã tối ưu riêng cho từng khách. Mức 4 giờ là quy tắc vận hành do người dùng chốt, không phải yêu cầu của Meta.

## Lỗi đã sửa

1. Web trước đây chỉ ghi nguồn khi có `JAVIS_FANPAGES_DIR`; cấu hình chỉ `JAVIS_APPROVAL_SERVER` có thể chỉ lưu bản sao SQLite. Nay phát hiện engine theo đúng hàm dùng chung của bridge, luôn ghi nguồn nếu engine được cấu hình và không báo thành công bằng fallback khi engine lỗi.
2. Web và engine từng dùng hai bộ chọn giờ khác nhau. Nay cùng dùng `tools/approval-ui/posting-windows.json`; single/bulk gọi cùng planner nguồn. SQLite-only mode cũng dùng cùng quy chuẩn.
3. Cả nhóm được lập kế hoạch dưới một khóa liên tiến trình. Các lịch cũ của chính nhóm được thay thế, tránh tự chặn lẫn nhau. Vẫn tính lịch của bài ngoài nhóm và giờ đã đăng.
4. Engine cập nhật SQLite mirror dưới cùng khóa, web không ghi lại lịch cũ sau phản hồi; tránh request đồng thời làm bản sao lùi về lịch cũ. Lỗi ghi file/database được hoàn tác trong batch; lỗi hoàn tác phải đối soát.
5. UI xóa bản nháp ô ngày giờ sau khi lưu và báo lỗi kết nối rõ ràng, không giữ ô nhập cũ khiến tưởng sắp lịch không chạy.

## Triển khai và kiểm thử

Web dùng **engine đi kèm chính checkout web** (`tools/approval-ui/server.py` và `posting-windows.json`). `JAVIS_APPROVAL_SERVER` hoặc `JAVIS_FANPAGES_DIR` tiếp tục xác định thư mục runtime Javis hiện hành: bài, cấu hình Brand, accounts/settings, log và khóa liên tiến trình. Bridge không chạy/ghi đè mã `server.py` cũ tại runtime. Vì vậy cập nhật web không còn đòi sao chép engine thủ công vào brain để nút sắp lịch hoạt động.

Lấy đủ code web rồi build và restart dịch vụ web theo quy trình đang dùng. Job đăng/sửa mới được tạo bởi bridge ghi rõ đường dẫn engine đi kèm cùng `--runtime-server` để tiếp tục dùng đúng dữ liệu khi chạy nền. Các job/HTTP server cũ đã tồn tại trước bản sửa không được tự đổi hoặc hủy; vẫn cần đối soát riêng theo hướng dẫn an toàn đăng bài. Không thay lịch thật hoặc điều khiển phiên người khác trong phiên sửa này.

Kiểm thử: quyền Admin/Mod/Khách, engine-only config, 100 bài không trùng, mốc đã đăng và qua nửa đêm, thay lịch trùng cũ, lỗi ghi/rollback, source–SQLite mirror và giao diện nút theo Brand. Xem thêm [chốt an toàn khi đăng](publishing-safety.md).
