# Review calendar implementation plan

**Goal:** Lịch tổng quan và lưu lịch độc lập từng bài, không khóa bởi kế hoạch.

**Architecture:** Dùng dữ liệu bài viết làm nguồn lịch; tái sử dụng PostReviewModal. API/engine giữ quyền và an toàn đăng, bỏ ràng buộc slot cứng; không thay schema.

**Tech Stack:** Next 15, React 19, TypeScript, Tailwind 4, SQLite, Python engine.

**Spec:** ../specs/2026-12-04-review-calendar-design.md

## Ràng buộc

Không sửa hoặc đưa vào commit `FanpageLinksPanel.tsx` đã có thay đổi riêng; không thêm dependency hoặc dùng dữ liệu production để kiểm thử. Giữ kiểm tra tối thiểu 4 giờ/Fanpage và múi giờ Việt Nam. Yêu cầu tiếp ngày 04/12/2026 đã cho phép hoàn thiện, commit và push nhánh hiện tại; chưa yêu cầu deploy/restart dịch vụ.

## Thực hiện

- [x] Calendar: thêm CalendarPost và helper ngày/trạng thái có test; ContentCalendar dùng items/onSelect/loading, điều hướng tháng, màu trạng thái, vùng chưa xếp lịch, khóa summary khách và responsive.
- [x] Backend: gỡ cycle gate ở API/engine; khôi phục schedule-all {customerId}; lưu lịch riêng và xử lý an toàn bài đang chờ đăng. Overview thêm calendarItems chỉ summary cho bài nội bộ; giữ chặn detail/edit/decision khách.
- [x] Nội bộ: thay CyclePlanPanel bằng ContentCalendar; thêm Xếp lịch vào thanh công cụ theo quyền Brand; thêm input/lưu lịch từng bài, popup lịch không đổi giờ, kiểm soát quá hạn.
- [x] Khách: tích hợp calendarItems và popup từ contentItems; không mở bài locked; cảnh báo quá hạn; giữ các thao tác được phép.
- [x] Kiểm tra: Node/Python suites, lint, typecheck, build; xem desktop/mobile với dữ liệu fixture và review độc lập diff cuối.

## Điểm review

Quyền khác Brand/direct-ID; summary không lộ caption/feedback; lịch qua ranh ngày/tháng Việt Nam; đổi lịch ngoài kỳ không ảnh hưởng bài khác; hủy job thất bại/phiên đăng chưa rõ không bị tự thử lại; bài quá hạn không duyệt trước khi sửa lịch.

## Xác minh cuối ngày 04/12/2026

- `npm test`: 99/99 đạt; `npm run lint`, `npm run typecheck`, `npm run build` đạt.
- Python unittest discover `tools/approval-ui/test_*.py`: 102/102 đạt, dùng Python bundled có Pillow.
- Playwright trên Edge đã cài, build production và SQLite/runtime fixture riêng: 9/9 đạt; desktop 1440px, mobile 390px, không tràn trang hoặc lỗi JavaScript. Kiểm tra popup chỉ đọc lịch/focus/Escape, chặn duyệt quá hạn, đi tới ô lịch, lưu lịch qua engine thật đồng bộ nguồn/web, điều hướng tháng và khóa bài nội bộ phía khách.
- Review độc lập frontend/backend; hai điểm được sửa với test đỏ → xanh: giữ cảnh báo nhật ký sau khi lịch đã commit, và chặn tải Markdown/JSON nội bộ qua API media. Ảnh/preview/thumb/PDF vẫn hoạt động.
- Không thử đăng Facebook, gửi thông báo thật hoặc dùng dữ liệu production. Các job cũ đang chạy cần quy trình đối soát khi triển khai, xem `docs/publishing-safety.md`.
