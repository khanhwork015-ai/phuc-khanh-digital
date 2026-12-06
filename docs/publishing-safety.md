# Quy tắc duyệt và giãn cách đăng Fanpage

Cập nhật 30/11/2026: bridge web hiện chạy engine đi kèm web, còn đường dẫn engine ngoài xác định runtime/dữ liệu. Các bước dưới vẫn áp dụng khi đối soát job hoặc HTTP server Javis cũ; xem `docs/auto-scheduling.md` cho cơ chế triển khai mới.

Cập nhật mã nguồn 06/12/2026: các chốt PIN và checkpoint dưới đây đã được kiểm thử cục bộ; ghi chú triển khai cũ bên dưới là lịch sử vận hành, không xác nhận bản này đã lên production.

Quy định đã chốt ngày 30/11/2026: mỗi Fanpage cách tối thiểu **4 giờ giữa hai lần đăng thực tế**. Hai Fanpage khác nhau không chặn nhau về thời gian.

## Các chốt đã bổ sung

- Lịch thiếu, sai, đã qua hoặc còn dưới 2 phút: từ chối duyệt trước khi ghi dấu duyệt. Admin phải chọn lịch tương lai, kể cả khi bài đang Chờ khách duyệt. Lịch thủ công và Tự sắp lịch cùng kiểm tra khoảng cách 4 giờ; tính theo `published_at` đối với bài đã đăng.
- Engine kiểm tra lại nguồn markdown dưới khóa liên tiến trình khi duyệt, đổi lịch và nhận đăng. API web không tự sửa file nguồn ngoài khóa nữa.
- Các thao tác từ web bắt buộc phiên thật, tài khoản còn hoạt động, đúng vai trò/Fanpage và PIN còn hiệu lực (cửa sổ tối đa 10 phút, không vượt hạn phiên). Xoá và Thu hồi chỉ cho ADMIN; không tin vai trò tự khai qua CLI. Phiên truyền qua môi trường tiến trình con, không đưa vào câu lệnh hoặc log. Đọc quyền dùng kết nối chỉ đọc; checkpoint huỷ lịch và đổi lịch ghi bản sao web qua `PK_WEB_DB_PATH`.
- Lệnh duyệt từ web kèm `--require-web-session`: nếu máy đang dùng engine cũ chưa hỗ trợ, từ chối thao tác thay vì âm thầm dùng engine cũ.
- Trước khi đưa caption/ảnh cho worker: bắt buộc trạng thái Chờ đăng, token lịch hiện hành, kết nối Fanpage hợp lệ, dấu duyệt nội bộ và nội dung khớp dấu duyệt; kiểm tra thêm dấu khách khi Brand yêu cầu. Thiếu dấu ở bài cũ thì phải duyệt lại; không tự cấp dấu.
- Worker phải đến giờ mới nhận bài. Một lần nhận đăng được lưu trước khi trả caption/ảnh; worker khác không được nhận lại cùng bài. Khi Fanpage vừa đăng hoặc có worker đang đăng, bài trễ được hẹn lại với token mới, tránh các khung đã giữ chỗ. Tới khung mới vẫn kiểm tra lại theo giờ đăng thực tế.
- Lỗi/timeout sau khi nhận đăng không được tự thử lại vì Facebook có thể đã nhận bài. Giữ trạng thái cần đối soát, tránh đăng trùng. Chỉ đánh dấu Đã đăng với token đang nhận và Post ID đúng Fanpage.
- Trước RPC huỷ job, lưu `publish_cancel_pending` trong nguồn và cảnh báo đối soát trong database; không lưu được thì không gửi RPC. Mỗi xác nhận huỷ có checkpoint riêng; lỗi ghi lịch tiếp theo không khôi phục job đã huỷ. Mất ACK hoặc chết tiến trình giữ intent và chặn nhận đăng/xếp lại cho tới khi người vận hành kiểm tra Javis. Không tự xoá intent để retry khi chưa xác định job cũ đã dừng.
- Gửi job trả `accepted`, `rejected` hoặc `unknown`; chỉ ACK dương kèm ID hợp lệ được chấp nhận. Timeout, lỗi vận chuyển hoặc phản hồi không rõ là `unknown`, không tự suy đoán job chưa được nhận. Worker tự động vẫn dùng token lịch và dấu duyệt; mọi lần đăng, kể cả metadata cũ `publish_force_now`, đều giữ khoảng cách 4 giờ và chặn kết quả chưa rõ.
- Thu hồi vẫn giữ `last_published_at` để bài vừa gỡ không làm mất mốc giãn cách. Xóa dấu duyệt/phiên đăng cũ trước khi chuyển sửa và duyệt lại.

## Ghi chú triển khai và kiểm tra trên máy vận hành (30/11/2026)

Mã web và engine là hai nguồn có thể nằm ở hai checkout khác nhau. `git pull` web **không tự cập nhật** file được trỏ bởi `JAVIS_APPROVAL_SERVER` hoặc `<JAVIS_FANPAGES_DIR>/../tools/approval-ui/server.py`.

1. Chọn thời điểm không ảnh hưởng phiên đang sử dụng. Tạm dừng worker/lịch tự đăng trong Javis trước khi đối soát. Không xóa bài Facebook hoặc dữ liệu nguồn.
2. Lấy code mới. Backup file engine hiện hành cùng thư mục dữ liệu và Fanpage. So sánh engine thật với `tools/approval-ui/server.py` mới, hợp nhất các khác biệt riêng của máy; không ghi đè mù các cấu hình/tính năng mới hơn.
3. Cập nhật engine thật và web cùng phiên bản. Khởi động lại đúng dịch vụ có liên quan để HTTP server không tiếp tục giữ mã cũ trong bộ nhớ. Web phải truyền cùng database qua `PK_WEB_DB_PATH` (bridge tự truyền từ `LOCAL_DB_PATH`); không đặt session token cố định vào file cấu hình.
4. Chạy báo cáo chỉ đọc, thay đường dẫn bằng file engine thật:

```powershell
python -X utf8 '<đường dẫn engine thật>/server.py' --audit-publishing > publishing-audit.json
```

Báo cáo gồm tên bài, Brand, trạng thái, dấu duyệt, giờ hẹn/đăng, Post ID, Job ID và lỗi phát hiện; không xuất token lịch hay caption. Intent huỷ còn treo, kết quả chưa rõ và `schedule_error` đều tạo cảnh báo an toàn trong `problems`; báo cáo không sao chép nội dung lỗi thô. Chạy trước/sau xử lý để so sánh. Lịch/bài cũ thiếu dấu duyệt bị chặn; đưa về vòng sửa/Chờ duyệt rồi duyệt lại, không sửa tay dấu duyệt cho qua.

5. Với ba bài trong ảnh: lấy Post ID/thời gian chính xác từ Facebook, đối chiếu báo cáo, `data/audit.log`, file nguồn và lịch sử job/tool Javis. So sánh thêm `content_items.javis_item_id` trong SQLite để tìm bài nguồn không được đồng bộ lên web. Nếu không có trong file nguồn, kiểm tra job/agent nào đã gọi Facebook trực tiếp.
6. Kiểm kê mọi job cũ và đường gọi `fb_page_post`/`fb_page_photo` bên ngoài engine. Job không đi qua prepare có token **không được bảo vệ chỉ bằng bản sửa repository web này**. Phải tắt/chuyển các job đó và kiểm soát tool đăng trực tiếp trong cấu hình Javis trước khi mở worker lại.
7. Đối soát bài đang nhận đăng nhưng chưa có kết quả trên Facebook trước khi giải phóng trạng thái. Không tự xóa `publishing_started_at` để retry một bài chưa rõ kết quả. Sau đó mới mở lại các job hợp lệ, đã giãn lịch.

Chưa truy cập được máy `phuckhanhstudio` qua SSH từ `PhucKhanhStation2`; phiên máy vận hành đang do người khác sử dụng. Vì vậy không coi bản sửa nguồn là bằng chứng production đã cập nhật hoặc nguyên nhân ba bài trong ảnh đã được xác định.

## Kiểm thử không đăng Facebook thật

```powershell
npm test
npm run typecheck
npm run lint
python -B -m unittest discover -s tools/approval-ui -p 'test_*.py' -v
```

Fixture tạm kiểm tra dấu duyệt, token, lịch quá hạn, hai worker cùng nhận, backlog giãn 4 giờ, đổi lịch ở Chờ khách duyệt, kết quả không rõ, Post ID sai Fanpage, CLI giả danh và báo cáo không làm đổi dữ liệu.
