# Trạng thái Brand Kit và Composer

Kế hoạch gốc: `workspace/ke-hoach-dashboard-brand-kit-va-tao-bai.md`. Worktree `workspace/phuc-khanh-digital-brand-kit`, nhánh `feat/dashboard-brand-kit-composer`, nền `d468ccb`. Ngày kiểm chứng 05/12/2026.

## Yêu cầu hiện hành đã chốt

- Brand Kit gọn cho việc làm bài; bỏ ô xác minh/người/nguồn xác minh và mọi chốt xác minh ngầm. Giữ dữ liệu nâng cao cũ và lịch sử.
- Bỏ ô tìm kiếm Brand trùng, giữ bộ chọn Brand và kiểm tra phân công phía máy chủ.
- Dashboard chỉ Brand Kit; nút Tạo bài đang dùng trên cổng duyệt mở Composer cho đúng Brand, hỗ trợ một/nhiều bài, thủ công/AI, prompt và ảnh tham chiếu.
- Lưu Brand Kit cơ bản dùng ngay phiên bản đó cho bài mới. Hợp đồng tùy chọn, ghi chú 10.000 từ chỉ nội bộ. Không sửa hợp đồng hoặc tạo lịch; cơ chế cập nhật file Brand Kit đã được chủ hệ thống chấp thuận bổ sung ở mục dưới.
- Brand mới lưu hoàn chỉnh sẽ tự tạo category và bảy kênh Discord giống mẫu thực tế; không gửi tin, sửa/xóa kênh cũ hoặc đổi quyền hiện hữu.

## Ràng buộc và quyền đã có

Chủ hệ thống đã duyệt chạy thử chỉ Admin trong phiên này. Giữ `DASHBOARD_STUDIO_ENABLED=1`, `DASHBOARD_STUDIO_ROLES=ADMIN`, `DASHBOARD_STUDIO_BRAND_AUTHORITY=dashboard`; không mở Mod/Director. Không commit/push/merge, không giả session/PIN, không sửa DB thật để kích hoạt hồ sơ. Không tạo Brand/kênh thử, gửi duyệt, lịch đăng hoặc job AI thật mới.

Không chạy `workspace/scripts/sync_crm_discord.py` hoặc `Javis/scripts/sync_crm_discord.py` main. Provisioner mới chỉ tạo scaffold. Hệ thống đang chạy một Next.js trên loopback 3000 do scheduled task `PhucKhanhDigital Web`/watchdog quản lý; giữ nguyên DNS/Funnel và cấu hình.

## Tiến độ đợt rút gọn và chuyển cổng

- [x] Mã form cơ bản, nút lưu dùng cho nội dung mới, lịch sử và bảo toàn trường ẩn.
- [x] API Brand/content và media tách hai cổng; Composer nhúng vào CreateContentButton thực đang dùng ở review.
- [x] Discord durable request, lease, marker và chống trùng; đối chiếu mẫu thực tế bằng GET.
- [x] QA unit/integration, browser, full Python và preflight bản sao DB thật.
- [x] Tài liệu hiện hành cập nhật theo yêu cầu mới; các mục 1-9 trong báo cáo là lịch sử đợt trước.
- [x] Cập nhật mã/build vào phạm vi pilot đang được duyệt, backup trước thay và hậu kiểm.

## Bằng chứng QA đợt mới

- Node/API/hồi quy: 121/121 đạt tại `data/qa-simple-tests.log`.
- Python/bridge/Discord: 124/124 đạt tại `data/qa-simple-python.log`, bao gồm thu hồi quyền trong khi provisioning.
- Typecheck, lint sạch, build và diff check đạt; `data/qa-simple-lint.log`, `data/qa-simple-build.log`. Build đã kiểm tra: `wbnxSKy5DVQpG_63POOfs`.
- Browser/API: `data/qa-browser-1796461140979/report.json`, tám ảnh 390px/1440px sáng/tối, không pageerror/tràn ngang. Đã kiểm nút Tạo bài thực, basic save không xác minh, giữ trường ẩn, vai trò/assignment, upload, callback, lỗi một phần, idempotency, scanner/QA/export trên dữ liệu tổng hợp và cổng tắt.
- Preflight: `data/qa-simple-preflight-1796461643881/report.json`. Khởi động build thật trên bản sao DB thật; 21 bảng cũ giữ hash/định nghĩa, chỉ thêm `studio_discord` trống; backup tự động trước migration; quick_check ok, không lỗi foreign key. Bốn ca API đúng Host đạt: Brand Dashboard401/approval404, content approval401/Dashboard404.
- Discord kiểm thử giả lập chín ca; không có POST Discord thật. Category mẫu thực tế có bảy kênh, gồm cả `bai-da-dang`. Không tính CyclePlanPanel là màn hình đã QA vì chưa có caller.
- Bộ thử AI dùng worker giả lập; scanner và Python bridge chạy thật. Không đánh đồng với nghiệm thu chất lượng AI thật.

## Các mốc phát hành trước

- Đợt đầu 14:00:42, BUILD_ID `Z1gJ0nzEW_NNGP8UbjTBc`, backup `workspace/phuc-khanh-digital/data/releases/dashboard-studio-20261205-135336`.
- Bổ sung Brand nội bộ 15:21:37, BUILD_ID `OZ74212V8P-Iw8yABnoUe`, backup `workspace/phuc-khanh-digital/data/releases/dashboard-internal-brand-20261205-151942`. Đây là build trước đợt rút gọn, hiện đã được thay bằng bản dưới. Chi tiết lịch sử ở mục 1-9 báo cáo QA; các yêu cầu xác minh/hợp đồng bắt buộc cũ đã được yêu cầu mới thay thế.

## Lượt AI thật còn cần nghiệm thu riêng

Brand Phúc Khánh Digital `9330a51a-c5a5-405e-ac05-a64fc87d3805`; batch/job `3579d01f-871a-4383-89ac-1ed5678fa919`; draft `a86ae1d3-1d2b-433d-89ed-1ff1943ebffc`. Đã completed và nhập đúng một nháp/một ảnh. Chưa QA hoặc gửi duyệt. Caption 136 từ phần chính cần sửa xưng hô; ảnh 1536x1024 cần xuất đúng kích thước. Chưa có active profile thật và chưa tự sửa hồ sơ này.

78 file Brand theo baseline sau khi worker bắt đầu trước khi có result đã giữ hash trong lần kiểm trước. Không dùng mốc đó để tuyên bố chưa có thay đổi trước lúc giao AI. Kết quả và receipt ở `workspace/studio-jobs/<job-id>/`, báo cáo `workspace/qa-dashboard-brand-kit-va-tao-bai.md` tính từ gốc vault.

## Phục hồi

Giữ source/build/SQLite snapshot cho mỗi release riêng, bảo toàn static cũ cho tab đang mở. Kiểm hash trước swap; chỉ dừng đúng Next/watchdog của dự án. Nếu cần rollback, phục hồi mã và build đã backup, giữ database mới và các bảng bổ sung; không restore đè dữ liệu phát sinh. Không đổi cấu hình/quyền để chạy QA.

## Phát hành bản rút gọn và chuyển Composer

Đã cập nhật lúc 16:14:06 ngày 05/12/2026, BUILD_ID `wbnxSKy5DVQpG_63POOfs`; thay 31 tệp mã/tài liệu và giữ thêm 155 static file cũ. Chu kỳ khởi động lại quan sát 3,94 giây. Không đổi cấu hình, quyền hoặc phạm vi Admin đã được duyệt.

Backup source/build/SQLite và receipt ở `workspace/phuc-khanh-digital/data/releases/dashboard-brand-kit-simple-20261205-161157` tính từ gốc vault. Đã kiểm hash trước/sau swap. `deployment-receipt.json`, `post-deployment-data.json`, `post-deployment-https.json` và `post-deployment-approval-https.json` ghi bằng chứng thực tế.

21 bảng cũ giữ nguyên định nghĩa và toàn bộ dòng so với snapshot ngay trước thay build; chỉ thêm `studio_discord` trống và hai indexes. `quick_check=ok`, không lỗi foreign key. 229 file Markdown trong cây Fanpage giữ hash. Không tạo Brand, request Discord, tin nhắn, job AI hoặc bài/lịch mới trong thao tác phát hành.

API Brand: Dashboard401, approval404. API content: approval401, Dashboard404 theo Host thực ở loopback. HTTPS `duyet.phuckhanh.digital` trả Brand404/content401 và phục vụ manifest build mới đúng SHA-256. HTTPS runtime trả API401, manifest build mới đúng hash. Dashboard chuyển tới login runtime theo cấu hình có sẵn, vì vậy HTTP200 sau redirect là HTML login, không phải cấp quyền API.

Watchdog `PhucKhanhDigital Web` đang Running; các cổng QA3307/3308/3309/3310 đã dừng. Chưa thử tạo Brand/kênh Discord thật trên production, chưa nghiệm thu nội dung AI thật cũ. Để xem thay đổi, tải lại Dashboard Brand Kit và cổng duyệt bằng phiên Admin hiện hữu.

## Đợt sửa từ phản hồi ảnh chụp và hồ sơ hiện hành

Chủ hệ thống xác nhận hồ sơ bị ghi là cũ vẫn đang áp dụng và đã trả lời “tôi đồng ý” cho việc Lưu cập nhật chung hồ sơ Javis, giữ hướng dẫn chi tiết và có bản khôi phục. Đây thay thế quyết định đồng bộ thủ công trước đó. Không tự backfill hoặc sửa hồ sơ thật trong thao tác phát hành; cơ chế được thực hiện qua lần Lưu của người vận hành.

- [x] Nút Gỡ ảnh/tệp trên từng lựa chọn; thư viện thu gọn cho phép chọn lại, không xóa file đang dùng.
- [x] Lịch chọn ngày nằm trong luồng card, không bị cắt hàng hoặc chân lịch; vẫn cần Lưu lịch riêng.
- [x] Nhãn Hồ sơ Javis đang áp dụng, lịch sử Dashboard riêng, trạng thái đồng bộ rõ ràng.
- [x] Lưu tự đồng bộ có hash/backup, chỉ thay phần cập nhật Dashboard, giữ hướng dẫn/metadata hiện hành và hợp đồng; retry không nhân đôi phiên bản hoặc mục nội dung.
- [x] AI nhận cả hồ sơ hiện hành đầy đủ cùng phiên bản cơ bản đang áp dụng; ghi chú nội bộ không truyền vào file/brief.
- [x] Node 122/122; Python 129/129; typecheck/lint sạch/build đạt. Log `data/qa-fixes-*.log`.
- [x] Browser `data/qa-browser-1796463737861/report.json`: mười ảnh, form/Composer 390/1440 sáng/tối và hai ảnh lịch. Gỡ/chọn lại ảnh, đồng bộ thật trên file QA, đủ chân lịch và không tự lưu lịch đều đạt. Đã xem pixels lịch 390/1440.
- [x] Preflight `data/qa-fixes-preflight-1796463843989/report.json`: 22 bảng giữ nguyên, không nâng SQL, quick_check ok, không lỗi FK, bốn ca tách Host đạt. Build `Ar4z4dWPRcDjqA3r3mL_R`.
- [x] Cập nhật pilot Admin và hậu kiểm. Không commit/push/merge, không gửi tin/đặt lịch/AI thật hoặc tự đồng bộ toàn bộ hồ sơ.

Phát hành đợt sửa lúc 16:46:56 ngày 05/12/2026, BUILD_ID `Ar4z4dWPRcDjqA3r3mL_R`. Thay 10 tệp mã/tài liệu, giữ thêm 161 static file cũ. Restart quan sát 3,55 giây; không thay SQL, cấu hình hoặc quyền Admin pilot.

Backup/receipt ở `workspace/phuc-khanh-digital/data/releases/dashboard-studio-ui-fixes-20261205-164614/` tính từ gốc vault. `deployment-receipt.json`, `post-deployment-data.json`, `post-deployment-https.json` ghi bằng chứng. 22 bảng cũ và 229 file Markdown Brand giữ hash so snapshot trước thay build, quick_check ok, không lỗi FK. Watchdog Running và runtime QA đã dừng. HTTPS cổng duyệt và runtime phục vụ đúng hash chunk giao diện mới; API vẫn yêu cầu đăng nhập. Không thay hồ sơ thật trong phát hành; đồng bộ có backup được thực hiện khi người vận hành Lưu hoặc chọn Đồng bộ lại hồ sơ Javis.
