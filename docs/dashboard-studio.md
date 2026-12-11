# Brand Kit trên Dashboard, tạo bài trên cổng duyệt

Cập nhật yêu cầu ngày 05/12/2026. Trạng thái phát hành và bằng chứng theo `dashboard-studio-task-state.md`.

## Phạm vi và quyền

Dashboard chỉ quản lý Brand Kit tại `/dashboard/brand-kit`. Nút Tạo bài hiện có trên `duyet.phuckhanh.digital/review` mở Composer cho đúng Brand đang chọn. `/dashboard/content` chuyển tới cổng duyệt; menu Dashboard không còn Tạo bài. Nhánh Composer trong `CyclePlanPanel` đã chuẩn bị, nhưng component này hiện chưa có caller và không được tính là một màn hình đã kiểm thử.

Brand API `/api/admin/studio` chỉ phục vụ hồ sơ trên Dashboard. Content API `/api/review/studio` chỉ phục vụ bài, job và media nội dung trên cổng duyệt. Cả hai kiểm tra session, vai trò và quyền theo Brand ở máy chủ, kể cả truy cập bằng ID. Các API duyệt, lịch và đăng vẫn giữ giới hạn cổng cũ. Không bỏ phân công chỉ vì bỏ ô tìm kiếm.

Mã nguồn mặc định tắt bằng `DASHBOARD_STUDIO_ENABLED=0`. Phạm vi chạy thử đã được duyệt: `DASHBOARD_STUDIO_ENABLED=1`, `DASHBOARD_STUDIO_ROLES=ADMIN`, `DASHBOARD_STUDIO_BRAND_AUTHORITY=dashboard`. Chưa mở thêm Mod/Director hoặc sửa quyền tài khoản. Giữ runtime một Next.js, watchdog và phân tách Host hiện có; không đổi DNS/Funnel.

## Brand Kit cơ bản

Form chỉ hiện tên Brand, loại hồ sơ, liên hệ/SĐT/Fanpage, sản phẩm/dịch vụ, cách xưng hô, giọng viết, từ cần tránh, ba màu, số ảnh tối thiểu và avatar/logo sáng/tối. Khách hàng có số tháng/số bài mỗi tháng tùy chọn. Brand nội bộ có kế hoạch nội dung thay cho phần gói. Kế hoạch không tạo lịch đăng.

Không còn ô xác minh, người xác minh, nguồn xác nhận hoặc yêu cầu xác minh ngầm để lưu. Nút Lưu Brand Kit tạo một phiên bản có lịch sử và dùng phiên bản đó cho nội dung mới. Thông tin cơ bản cần có: tên, sản phẩm/dịch vụ, xưng hô, số ảnh tối thiểu, lựa chọn logo; nếu có dùng logo thì phải chọn tệp logo của Brand. Thông tin chưa nhập không được AI tự bịa.

Các trường nâng cao và xác nhận của phiên bản cũ được giữ trong dữ liệu/lịch sử, không buộc nhập lại. Đổi loại không xóa giá trị đang có. Lưu dùng optimistic locking; response cũ không cập nhật nhầm Brand khi đổi lựa chọn. Hợp đồng tham khảo không ghi vào `hop-dong.md`.

Ghi chú nội bộ nhận tối đa 10.000 từ, không tự cắt, không gửi AI, không đưa vào Markdown đồng bộ hoặc portal khách. Lưu ý gửi AI nằm ở ô riêng. Theo chấp thuận tiếp theo ngày 05/12/2026, Lưu Brand Kit tự cập nhật vào cùng hồ sơ Javis hiện hành. Mục Hồ sơ Javis đang áp dụng nằm riêng, không gọi là hồ sơ cũ hoặc gộp vào lịch sử Dashboard. Hướng dẫn chi tiết được giữ, thông tin cơ bản mới nằm trong một vùng có phiên bản, có backup và kiểm tra hash trước khi ghi. Mỗi lần lưu thay vùng này thay vì nhân đôi toàn bộ hồ sơ. Ghi chú nội bộ không được xuất. Nếu đồng bộ lỗi, Dashboard giữ bản đã lưu và hiển thị pending cùng nút thử lại, không báo đồng bộ thành công khi chưa đọc được dấu phiên bản tương ứng. Thử lại không tạo phiên bản mới. Hợp đồng không bị sửa.

Brand mới được tạo qua mục Khách hàng hiện có, có mã Javis hợp lệ, sau đó nhập Brand Kit. Luồng không mở rộng quyền tạo khách cho Mod/Director.

## Tự tạo kênh Discord cho Brand mới

Lần đầu lưu hoàn chỉnh cho Brand chưa có phiên bản Studio và chưa có hồ sơ nguồn Javis sẽ tạo yêu cầu bền trong `studio_discord` cùng transaction lưu hồ sơ. Brand cũ có hồ sơ nguồn không sinh yêu cầu mới. Kết nối Discord lỗi không làm mất Brand Kit đã lưu; form hiện trạng thái và nút Kiểm tra kênh Discord.

Provisioner riêng `tools/approval-ui/studio_discord.py` chỉ GET/POST scaffold, không gửi tin, xóa kênh, đổi kênh hoặc đổi quyền hiện hữu. Không chạy main của các script sync CRM cũ. Category mới dùng quy ước khách hàng `01A`, `02A`... theo năm hiện tại, hoặc nội bộ `0A`, `0B`...; lấy tiếp mã chưa dùng. Quyền category và các kênh con theo overwrites của category mẫu Phúc Khánh Digital hiện hữu. Không tạo quyền người dùng mới.

Bảy kênh theo mẫu thực tế đã đọc: `🎨・brand-kit`, `🖼️・hinh-anh`, `📝・note`, `📂・tai-lieu`, `✍️・giong-van`, `🧠・gop-y-khach-hang`, `📢・bai-da-dang`. Có thể dùng category/kênh đã tồn tại khi khớp duy nhất; category đã gắn hồ sơ khác bị chặn.

Khóa lease, unique indexes và marker trước mỗi POST chống tạo trùng. Khi mất phản hồi, giữ trạng thái chưa rõ và chỉ đối chiếu danh sách kênh trước bước tiếp theo. Nếu chưa thấy kết quả sau timeout, không tự POST lại. Session, vai trò và phân công được kiểm tra lại trước các thao tác ghi. Token dùng cấu hình bot hiện có, không gửi vào browser hoặc log.

## Nội dung và QA

Composer hỗ trợ một/nhiều bài, thủ công/AI, tối đa 30 bài/lượt. AI có prompt và ảnh/tài liệu tham chiếu. Ảnh tham chiếu không tự thành ảnh đăng. Mỗi ảnh/tệp đang chọn có nút Gỡ riêng; gỡ chỉ bỏ khỏi lựa chọn đang soạn, tệp vẫn có thể chọn lại từ thư viện thu gọn. Không xóa tệp đang được phiên bản hoặc bài đã lưu tham chiếu. Đóng dialog giữ nội dung trong cùng phiên/Brand; bản đã lưu nằm trong kho nháp, không tự vào hàng duyệt.

Job giữ mã cố định và đối chiếu từng ID bài; lỗi một phần chỉ thử lại bài lỗi. QA gồm sáu tiêu chí có bằng chứng và scanner `workspace/scripts/check_originality.py` chạy độc lập. Ảnh được kiểm tra kích thước thật; không tin chỉ một kết luận từ model. Sửa bài hoặc Brand Kit làm chữ ký QA cũ mất hiệu lực. Kết quả về muộn không mở lại hoặc ghi đè bài đã bàn giao.

Chỉ người vận hành chọn Gửi duyệt sau QA đạt mới xuất bài sang engine duyệt hiện có. Không tự duyệt, đặt lịch hoặc gọi đăng bài. PIN/session hiện hữu vẫn được giữ. Bảng chọn ngày trong từng bài nằm trong luồng bố cục để khung mở đủ các tuần và nút Hôm nay/Đóng, không bị overflow của card cắt mất. Chọn ngày chỉ cập nhật ô nhập, vẫn cần Lưu lịch để ghi lịch. Nhánh Tạo bài cũ tiếp tục phục vụ tài khoản chưa nằm trong đợt mở thử.

## Tệp, dữ liệu và kiểm thử

Upload chỉ nhận PNG/JPEG/WebP tĩnh và PDF tham khảo, tối đa 10 MB/tệp. Kiểm bytes thật, hash, quota, path traversal/symlink và quyền theo Brand. Content API không cấp file avatar/logo qua endpoint media nội dung.

Các bảng `studio_*` tách khỏi dữ liệu nghiệp vụ. Đợt này thêm một bảng `studio_discord` và hai unique indexes; hệ thống backup trước nâng schema. Rollback dùng mã/build trước, không xóa bảng và không restore đè database mới.

Lệnh kiểm tra: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `python -m unittest discover -s tools/approval-ui -q`, `git diff --check`. Browser QA dùng Playwright/Chrome đã có, database/tài khoản tổng hợp, AI/Discord giả lập và scanner/bridge thật; không cài dependency hoặc gửi thông báo. Bộ preflight dùng bản sao SQLite thật để kiểm hash toàn bộ bảng, backup khi cần nâng schema và phân tách Host. Bộ kiểm thử đồng bộ giữ nguyên hướng dẫn, trạng thái/metadata cũ, hợp đồng, ảnh gốc; kiểm tra lỗi hash, marker hỏng, tệp quá lớn, retry idempotent và khởi tạo Brand mới đúng phạm vi. Đợt sửa giao diện/hồ sơ dùng chung không đổi schema SQL hoặc cấu hình. Chi tiết kết quả thực tế trong ledger/báo cáo QA.

Chưa tạo Brand mới hoặc kênh Discord thật để thử end-to-end trong production. Một nháp AI Phúc Khánh Digital từ đợt trước còn cần chỉnh ảnh/xưng hô và QA chính thức; không tự sửa job hoặc database để vượt chốt này.


## Content and QA consistency

Content generation and QA use the active Brand Kit revision rather than a newer proposal. QA receives the batch's original prompt and scoped reference assets, so supplied facts are not lost between generation and review. Both prompts defer logo requirements to the Brand Kit, and an avatar is never substituted for a required logo.

Browser polling and the background sweeper share an in-process refresh attempt. A missing generated image fails only its item; other valid items remain available for QA. Malformed results terminate with a format diagnostic, while repeated failure callbacks preserve the first recorded cause. Existing item IDs, version locks, media ownership checks and QA digest validation remain enforced.
