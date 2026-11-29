# Hai cổng duyệt và quản trị

- Cổng duyệt: `npm run start:approval`, loopback `127.0.0.1:3001`, `APP_SURFACE=approval`. Khách, Mod và Admin dùng chung trang `/review`, cùng tài khoản/PIN/phân quyền hiện có. Brand Kit là popup có kiểm tra quyền Fanpage.
- Cổng quản trị: `npm run start:dashboard`, loopback `127.0.0.1:3002`, `APP_SURFACE=dashboard`. Menu không còn Duyệt bài, Bài demo, Brand Kit. Giao diện duyệt và API thao tác duyệt không phục vụ từ cổng này.
- Build một lần, chạy hai tiến trình production từ cùng checkout. Cả hai phải dùng chung `LOCAL_DB_PATH` và cấu hình Javis trong `.env.local`. Launcher mặc định cùng file `data/phuckhanh.db`; không tạo bộ tài khoản mới. Cookie giữ phạm vi host, không mở rộng sang toàn bộ subdomain.
- SQLite có busy timeout để hai tiến trình cùng truy cập. Không chạy hai dev server dùng chung thư mục `.next`.

## Triển khai trên máy phuckhanhstudio

Sau khi lấy commit mới về đúng project trên máy chủ, chạy PowerShell:

```powershell
.\tools\deploy-separated-apps.ps1 -ConfigureFunnels
```

Script kiểm tra đúng thiết bị Tailscale `phuckhanhstudio`, cổng nội bộ còn trống, build thành công và hai `/login` trả HTTP 200 trước khi đổi Funnel. Log/PID và bản sao cấu hình Serve lưu trong `data/` (không đưa lên Git). Cổng đang bận sẽ dừng triển khai để tránh tắt nhầm tiến trình. Script không cài service tự khởi động cùng Windows.

Ánh xạ riêng, không dùng `tailscale funnel reset`:

| Cổng Funnel | Tiến trình |
| --- | --- |
| 8443 | `http://127.0.0.1:3001` — duyệt |
| 10000 | `http://127.0.0.1:3002` — dashboard |
| 443 | Giữ nguyên Javis |

## Chuyển hướng trên hosting tên miền

Kiểm tra ngày 29/11/2026: hai tên miền đang trả HTTP 302 từ LiteSpeed, cùng về Funnel 10000. Sau khi hai tiến trình/Funnel sẵn sàng, cập nhật cấu hình chuyển hướng hiện có trên hosting:

- `duyet.phuckhanh.digital` → `https://phuckhanhstudio.tail158e96.ts.net:8443/review`
- `dashboard.phuckhanh.digital` → `https://phuckhanhstudio.tail158e96.ts.net:10000/dashboard`

Đây là cấu hình redirect hiện có, không phải DNS tự ánh xạ port. Cần sửa trên hosting đang trả redirect; đổi mã trong repository không tự đổi cấu hình hosting đó. Hai URL Funnel có cổng riêng. Nếu muốn giữ nguyên custom domain trong thanh địa chỉ, cần reverse proxy/TLS được cấu hình trên hosting thay cho redirect.
