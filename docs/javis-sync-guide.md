# Hướng dẫn Đồng bộ Javis OS (Máy trạm) ↔ `phuckhanh.digital`

## 1. Thông tin kết nối API
- **Base URL**:
  - Production: `https://phuckhanh.digital`
  - Test local: `http://localhost:3000` (nếu gọi cùng mạng/máy)
- **Header xác thực**: `Authorization: Bearer <JAVIS_SYNC_API_KEY>` (giá trị `JAVIS_SYNC_API_KEY` nằm trong `.env.local` và Environment Variables trên Vercel).

### `POST /api/integrations/javis/sync` (Xác nhận Lead và đọc nguồn Javis local)

Web đọc khách hàng, bộ nhận diện và bài viết từ thư mục `JAVIS_FANPAGES_DIR` được cấu hình **trên máy chạy Web**. Endpoint này không nhận các mảng `customers`, `brandAssets` hay `contentItems` qua JSON. Gửi các trường ngoài hợp đồng dưới đây sẽ nhận `400`, kể cả khi mảng đó rỗng.

Để chỉ kích hoạt đồng bộ local, gửi body rỗng hoặc `{}`. Để xác nhận các Lead đã được Javis tiếp nhận và lưu thành công, gửi:

```json
{
  "syncedLeadIds": ["10000000-0000-4000-8000-000000000001"]
}
```

- `syncedLeadIds` là mảng tối đa **1000 UUID hợp lệ**; có thể bỏ qua hoặc gửi `[]`. Body tối đa 80.000 ký tự. JSON lỗi, sai kiểu, ID sai định dạng hoặc trường lạ trả `400`; sai khóa xác thực trả `401`.
- ACK có tính lặp an toàn: ID trùng trong cùng yêu cầu chỉ được xử lý một lần; ID không tồn tại hoặc đã ACK bị bỏ qua. `acknowledgedLeads` đếm số Lead vừa chuyển từ chưa đồng bộ sang đã đồng bộ trong yêu cầu này.
- ACK được commit vào SQLite **trước** khi đọc nguồn local. Nếu đọc nguồn thất bại sau đó, phản hồi vẫn là `200`, `ok: true`, kèm `syncWarning`; Lead đã ACK không xuất hiện lại trong lần GET sau. Không xử lý lại Lead chỉ vì bước đọc nguồn có cảnh báo.
- Nếu chưa lưu được ACK, endpoint trả `503`, `ok: false`; có thể gửi lại cùng các ID. Phản hồi ACK thành công có `ok: true`, `acknowledgedLeads` và có thể có `syncWarning`. Khi bước đọc local trả được kết quả, phản hồi còn có `enabled`, `customersSynced`, `contentSynced`; khi bước đó ném lỗi, chỉ có kết quả ACK và cảnh báo. `enabled: false` nghĩa là nguồn local chưa khả dụng, không phải đã nhập dữ liệu.

Khi sửa, tạo, xóa khách hoặc chuyển Lead trên Web, thay đổi SQL và ý định cập nhật nguồn được lưu cùng transaction. Lỗi ghi nguồn không làm mất kết quả đã lưu: Web hiển thị cảnh báo đồng bộ đang chờ và thử lại ở lần tải dữ liệu/đồng bộ sau. Không cần gửi lại thao tác tạo khách/chuyển Lead. Slug Javis đã liên kết không thể đổi hoặc xóa qua chỉnh sửa thông thường; hồ sơ chưa có slug chỉ được gắn một lần. Đổi định danh/thư mục cần quy trình đối soát riêng.

### `GET /api/integrations/javis/sync` (Kéo từ Web về Javis)
Trả về:
- `unsyncedLeads`: Các Lead mới điền form trên Landing Page chưa đồng bộ về Javis.
- `clientDecisions`: Các bài viết khách hàng đã bấm **Duyệt (`approved`)** hoặc **Yêu cầu chỉnh sửa (`changes_requested`)** kèm `clientFeedback`.
- `contentRequestSummary`, `contentRequestReportText`: Tóm tắt yêu cầu nội dung hiện có.

GET chỉ đọc, không đánh dấu Lead đã đồng bộ. Chỉ gửi ACK sau khi Javis đã lưu Lead thành công vào nguồn đích của mình.

---

## 2. Prompt mẫu dán thẳng vào Javis OS trên máy trạm

Mở brain **Phúc Khánh Digital** trên `https://phuckhanhstudio.tail158e96.ts.net/` và gửi cho Javis:

> Hãy đọc các file trong `workspace/fanpages/_khach-hang.md`, `workspace/fanpages/_cho-duyet.md` và các thư mục khách hàng đang hoạt động.
> Sau đó dùng `javis_plugin` tạo cho tôi plugin `phuckhanh-sync` có 2 thao tác:
> 1. `push`: Bảo đảm dữ liệu `workspace/fanpages/` được cung cấp cho thư mục `JAVIS_FANPAGES_DIR` của Web, rồi gửi `POST` với `{}` tới `https://phuckhanh.digital/api/integrations/javis/sync` và header `Authorization: Bearer <JAVIS_SYNC_API_KEY>`. Không gửi mảng khách, bộ nhận diện hoặc bài viết qua JSON. Kiểm tra `enabled`, số bản ghi và `syncWarning` trong phản hồi.
> 2. `pull`: Gọi GET cùng endpoint và header để lấy `unsyncedLeads`, `clientDecisions`. Lưu bền vững các Lead đã tiếp nhận, cập nhật quyết định bài vào `_cho-duyet.md` / thư mục khách hàng tương ứng, rồi POST chỉ `syncedLeadIds` chứa các UUID Lead đã lưu thành công, mỗi lần tối đa 1000 ID. Nếu mất phản hồi hoặc nhận 503, gửi lại cùng ID an toàn. Nếu nhận `ok: true` cùng `syncWarning`, giữ ACK đã thành công và xử lý cảnh báo nguồn local riêng.

## 3. Lịch sử tạo bài của AI

Tab **Lịch sử** và API đọc `/api/admin/history` chỉ cho phép Admin. Web lưu các thao tác duyệt, sửa, đặt lịch, huỷ, thu hồi và quản lý tài khoản. Nhóm lịch sử tách theo tài khoản, vai trò, thao tác, Brand và ngày Việt Nam; tên bài/Brand được giữ trong log khi dữ liệu gốc bị xoá.

Lịch sử cũ được nhập từ `tools/approval-ui/data/audit.log` của engine đang cấu hình. Mỗi lần đọc tối đa 8 MB gần nhất, có cảnh báo nếu vượt giới hạn. Bài có `generated_by`, `created_by`, `agent` hoặc `author` trong frontmatter được nhập thông tin tác giả; không dùng thời gian sửa file để giả làm thời gian tạo. Bài thiếu tác giả chỉ được ghi là đồng bộ.

Để AI ghi nhận chính xác khi tạo bài, quy trình tạo bài có thể điền `generated_by` và `created_at` trong frontmatter, hoặc sau khi đồng bộ bài gọi `POST /api/integrations/javis/activity` với header `Authorization: Bearer <JAVIS_SYNC_API_KEY>` và JSON:

```json
{
  "file": "brand-slug/bai-nhap/ma-bai.md",
  "brandSlug": "brand-slug",
  "actorName": "cs-content-humanizer",
  "createdAt": "2026-11-29T10:00:00+07:00"
}
```

Endpoint chỉ ghi sự kiện AI tạo bài, kiểm tra bài thuộc đúng Brand và chống ghi trùng theo file. Không gửi token Fanpage, mật khẩu hoặc PIN vào lịch sử. Cơ sở dữ liệu hiện có được backup vào `data/backups` trước lần nâng cấp schema.
