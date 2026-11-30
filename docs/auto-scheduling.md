# Kế hoạch đăng bài theo Brand

## Cách sử dụng

1. Chọn đúng Brand ở trang Duyệt bài. Chế độ Tất cả chỉ xem danh sách, không sắp lịch nhiều Brand cùng lúc.
2. Chọn ngày bắt đầu và chỉ tiêu bài; ngày kết thúc tự tính sau 1 tháng (kết thúc trước ngày bắt đầu chu kỳ kế tiếp một ngày; tháng ngắn dùng ngày cuối tháng làm mốc kế tiếp); bấm **Lưu kế hoạch**.
3. Bấm **Sắp đều trong chu kỳ** để gắn nội dung vào những chỗ còn trống.
4. Khi có thêm bài, bấm lại nút này. Các bài đã có lịch tương lai trong kế hoạch được giữ nguyên, bài mới điền vào chỗ dự phòng.

Ví dụ chỉ tiêu 10 bài trong 30 ngày tạo 10 chỗ trải đều cả chu kỳ (xấp xỉ mỗi 3 ngày). Có 5 bài thì dùng 5 chỗ đầu, 5 chỗ sau vẫn dành cho bài chưa viết. Chỉ tiêu thay đổi được; ngày chu kỳ được khóa sau khi đã gắn bài. Không cho hai chu kỳ của cùng Brand chồng nhau.

## Quy tắc an toàn

- Giờ Việt Nam; khung kế hoạch hiện tại là 12:00/20:00. Đây là khung thử nghiệm, không bảo đảm lượt xem tối đa cho mọi Brand.
- Tối thiểu **4 giờ giữa hai bài trên cùng Fanpage**, tính cả giờ đăng thật và các lịch đã giữ. Brand khác nhau có thể trùng giờ.
- Chỉ nhận chỗ tương lai cách hiện tại ít nhất **2 giờ**. Chỗ đã lỡ không dồn vào hôm nay; điều chỉnh chỉ tiêu hoặc lập chu kỳ tiếp theo nếu thiếu chỗ.
- Bao gồm bài chưa có lịch và bài chưa đăng có lịch quá hạn ở trạng thái chờ duyệt/chờ khách/đã duyệt. Bài đang sửa chưa được tự gắn lại.
- Bài Chờ đăng quá hạn phải xác nhận hủy job cũ qua engine trước khi sắp lại. Thiếu bằng chứng duyệt thì trả về Chờ duyệt nội bộ; không tạo bằng chứng duyệt mới. Phiên đăng chưa rõ kết quả hoặc hủy job thất bại phải dừng để đối soát.
- Giữ mốc Đã đăng và Chờ đăng tương lai. Không tự duyệt, không tạo job đăng Facebook khi sắp lịch.
- Thiếu chỗ: bài dư chuyển thành dự phòng chưa có lịch và có thông báo; không ép trùng hoặc tự mở rộng kỳ.
- Đã bỏ nút tự sắp lịch từng bài và nút sắp tất cả Brand. Vẫn có Lưu lịch thủ công, kiểm tra chỗ đã gắn, chu kỳ và khoảng cách 4 giờ.
- Admin và Mod được cấp Brand mới quản lý kế hoạch; khách chỉ duyệt theo quyền hiện có.

## Lưu trữ và triển khai

Kế hoạch và chỗ dự phòng lưu trong SQLite `publishing_cycles`/`publishing_slots`. Migration chỉ thêm bảng/index; tạo bản sao SQLite trước khi nâng schema. Không tự tạo kế hoạch hoặc đổi lịch sản xuất khi khởi động.

Web chạy engine đi kèm checkout (`tools/approval-ui/server.py`, `cycle_schedule.py`). Cấu hình `JAVIS_APPROVAL_SERVER`/`JAVIS_FANPAGES_DIR` tiếp tục trỏ dữ liệu runtime hiện hành. Cần lấy đủ code, build và restart web; không cần chép đè server.py cũ trong runtime. Engine ghi nguồn và SQLite dưới khóa liên tiến trình, có kiểm tra quyền/version và hoàn tác khi batch ghi thất bại. Không fallback báo thành công nếu engine được cấu hình nhưng lỗi.

Các job cũ không tự được cập nhật mã hay đối soát chỉ bằng việc nâng web. Xem [an toàn đăng bài](publishing-safety.md).

## Cơ sở chọn giờ

Các báo cáo tổng hợp cho kết quả khác nhau: [Sprout Social](https://sproutsocial.com/insights/best-times-to-post-on-facebook/) thiên về trưa đến tối, [Hootsuite](https://blog.hootsuite.com/best-time-to-post-on-facebook/) có nhiều khung buổi sáng. Cần đo Insights/reach riêng từng Fanpage để điều chỉnh vận hành. Khoảng cách 4 giờ là quy tắc người dùng đã chốt, không phải yêu cầu Meta.

Ví dụ 12 bài chờ nhưng chỉ tiêu 10: gắn tối đa 10 bài, 2 bài còn lại là dự phòng chưa có lịch; không xóa và không tự tăng chỉ tiêu. Có thể tăng chỉ tiêu rồi sắp lại, hoặc tạo chu kỳ kế tiếp. Kế hoạch cũ vẫn giữ nguyên khoảng ngày đã lưu để không đổi lịch hiện hành.

## Nhiều tháng và Vĩnh viễn

- Nhập số tháng (1–120): ngày kết thúc tự tính; chỉ tiêu là tổng bài cho toàn bộ số tháng đã chọn.
- Chọn Vĩnh viễn: chỉ tiêu là số bài mỗi tháng, không có ngày chấm dứt. Chỉ tạo chỗ cho tháng đầu; khi mở trang sau khi kỳ cũ kết thúc, tự tạo kế hoạch tháng hiện tại theo mốc bắt đầu gốc. Không tạo chỗ vô hạn hoặc dồn các tháng bỏ lỡ vào hiện tại.
- Việc gia hạn chỉ giữ chỗ, không gắn bài/duyệt/đăng tự động. Bấm Sắp đều để gắn bài hiện có của Brand vào tháng đang xem. Lịch sử các kỳ trước được giữ nguyên.
- Muốn dừng lặp: chuyển sang Theo số tháng rồi Lưu kế hoạch. Kỳ hiện tại vẫn giữ ngày và lịch đã gắn; không tạo thêm tháng mới từ mẫu đó.
- Kế hoạch đã gắn bài không đổi thời lượng; có thể dừng lặp của mẫu Vĩnh viễn mà không thay lịch hiện hành.
- Nâng schema thêm hai cột metadata, sao lưu SQLite trước nâng cấp; không đổi lịch hay tạo mẫu Vĩnh viễn cho kế hoạch cũ.
