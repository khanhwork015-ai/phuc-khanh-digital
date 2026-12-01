# Content Requests Implementation Plan

> **For agentic workers:** Execute this plan task-by-task in the current session. The user explicitly authorized implementation; do not repeat approval or create commits containing unrelated work.

**Goal:** Nhận yêu cầu nội dung từ khách, quản lý trên dashboard và định tuyến Discord đúng kênh.

**Architecture:** Bảng SQLite lưu yêu cầu, trao đổi và hàng đợi Discord. API theo phiên cho khách/admin; API khóa tích hợp cung cấp tổng hợp và dispatch. Worker dùng lại hai tiến trình web hiện có, không tạo lịch báo cáo mới.

**Tech Stack:** Next.js App Router, React, TypeScript, node:sqlite, Zod, Node test runner.

**Spec:** docs/superpowers/specs/2026-12-01-content-requests-design.md

## Global Constraints

- Không thêm dependency; giữ nguyên hệ thống UI hiện tại và thay đổi có sẵn trong working tree.
- Không tự giao AI viết bài, thay Brand Kit hoặc lịch đăng.
- Chi tiết chỉ gửi webhook yêu cầu; tổng hợp chỉ gửi webhook báo cáo.
- Migration thêm bảng có backup; không sửa dữ liệu production trong phiên phát triển.

## Review Focus

- Giả Brand/người gửi, tài khoản bị thu hồi quyền và Director ghi dữ liệu: route test phải từ chối.
- Gửi lại sau timeout và cập nhật đồng thời: khóa submission và version phải tránh trùng/ghi đè.
- Discord lỗi/429, hai worker và khởi động lại: hàng đợi giữ trạng thái và khóa nhận việc.
- Lộ ghi chú/nhân sự nội bộ qua API khách: kiểm tra response thực tế.
- Báo cáo theo ngày Việt Nam và chỉ gồm tổng hợp; nội dung dài/mentions không gây lỗi hoặc ping.

## Task 1: Storage and permissions

Files: src/lib/content-request-types.ts, content-requests.ts, content-requests.test.ts; src/db/sqlite.ts.

- [x] Viết và chạy test thất bại: tạo/lưu bản gốc, chống gửi trùng, truy cập theo Brand/tài khoản, version và trao đổi bổ sung, tổng hợp theo ngày.
- [x] Cài migration, validation và các hàm create/list/detail/update/reply/summary; nối backup/schema.
- [x] Chạy test domain thành công.

## Task 2: APIs and Discord

Files: API portal/admin/integrations content-requests; src/lib/content-request-notifications.ts và các test; tools/content-request-worker.mjs; sync route, start-surface.mjs, .env.example.

- [x] Viết và chạy test thất bại cho quyền API, rò rỉ dữ liệu, định tuyến, retry/lock, summary không chứa chi tiết.
- [x] Cài API, webhook outbox, worker và nguồn tổng hợp cho bot hiện hữu.
- [x] Chạy test liên quan, không gửi Discord thật.

## Task 3: Customer and admin UI

Files: CustomerContentRequests.tsx, ContentRequestsClient.tsx, ContentRequestDetail.tsx; PortalClient.tsx; DashboardShell.tsx; dashboard/content-requests/page.tsx.

- [x] Popup khách gửi, lịch sử phân trang, chi tiết và bổ sung thông tin; thông báo thành công/lỗi rõ ràng.
- [x] Dashboard có lọc/tìm kiếm, số chưa tiếp nhận, chi tiết, người phụ trách, phản hồi, ghi chú và trạng thái.
- [x] Kiểm tra bàn phím, mobile, dark/light bằng trình duyệt với database QA riêng; quyền chỉ xem được kiểm chứng qua API.

## Task 4: Verification and integration guide

- [x] npm test; npm run typecheck; npm run lint; npm run build; Python approval regression tests.
- [x] Kiểm tra HTTP end-to-end và ảnh giao diện, sửa lỗi trong phạm vi thay đổi.
- [x] Ghi hướng dẫn webhook, retry và bot báo cáo; kiểm tra git diff/status, không commit/push/deploy khi chưa được yêu cầu.

## Kết quả thực hiện

- 70 test Node/TypeScript, 58 test Python đều qua. Typecheck, lint và production build thành công.
- HTTP và Chromium QA qua luồng gửi/lịch sử/bổ sung, phân công/ghi chú/phản hồi/hoàn tất, giới hạn Brand, version xung đột và tổng hợp báo cáo. Đã kiểm tra mobile/desktop sáng/tối, focus trong dialog và chuyển màn hình khi request đang tải.
- Worker startup/retry/shutdown đã kiểm chứng bằng clock/HTTP transport giả; không gửi Discord thật.
- Còn kích hoạt trên môi trường thật: cấu hình hai webhook, triển khai/restart web và nối API tổng hợp vào chương trình báo cáo của bot bên ngoài repo. Hướng dẫn tại docs/content-requests.md. Kiểm thử tích hợp trên origin/main mới nhất, giữ cả migration tạo nội dung có sẵn. Việc commit/push/PR thực hiện theo yêu cầu tiếp theo; chưa deploy web.
