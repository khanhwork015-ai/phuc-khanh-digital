# Hướng dẫn Đồng bộ Javis OS (Máy trạm) ↔ `phuckhanh.digital`

## 1. Thông tin kết nối API
- **Base URL**:
  - Production: `https://phuckhanh.digital`
  - Test local: `http://localhost:3000` (nếu gọi cùng mạng/máy)
- **Header xác thực**: `Authorization: Bearer <JAVIS_SYNC_API_KEY>` (giá trị `JAVIS_SYNC_API_KEY` nằm trong `.env.local` và Environment Variables trên Vercel).

### `POST /api/integrations/javis/sync` (Đẩy từ Javis lên Web)
```json
{
  "customers": [
    {
      "javisClientSlug": "shin-aios",
      "businessName": "Shin AIOS",
      "fullName": "Anh Minh",
      "phone": "0909123456",
      "fanpageUrl": "https://facebook.com/shinaios",
      "plan": "growth",
      "contractStatus": "active",
      "monthlyFee": 6000000
    }
  ],
  "brandAssets": [
    {
      "javisClientSlug": "shin-aios",
      "title": "Brand Guideline v1",
      "assetType": "guideline",
      "fileUrl": "https://..."
    }
  ],
  "contentItems": [
    {
      "javisClientSlug": "shin-aios",
      "javisItemId": "shin-aios-2026-11-26-01",
      "title": "Bài giới thiệu sản phẩm",
      "caption": "Nội dung bài viết...",
      "mediaType": "image",
      "mediaUrls": ["https://..."],
      "status": "pending_client"
    }
  ],
  "syncedLeadIds": []
}
```
> Giá trị hợp lệ cho `plan`: `standard` | `growth` | `custom`.  
> Giá trị hợp lệ cho `status`: `pending_review` | `pending_client` | `approved` | `changes_requested` | `scheduled` | `published`.

### `GET /api/integrations/javis/sync` (Kéo từ Web về Javis)
Trả về:
- `unsyncedLeads`: Các Lead mới điền form trên Landing Page chưa đồng bộ về Javis.
- `clientDecisions`: Các bài viết khách hàng đã bấm **Duyệt (`approved`)** hoặc **Yêu cầu chỉnh sửa (`changes_requested`)** kèm `clientFeedback`.

---

## 2. Prompt mẫu dán thẳng vào Javis OS trên máy trạm

Mở brain **Phúc Khánh Digital** trên `https://phuckhanhstudio.tail158e96.ts.net/` và gửi cho Javis:

> Hãy đọc các file trong `workspace/fanpages/_khach-hang.md`, `workspace/fanpages/_cho-duyet.md` và các thư mục khách hàng đang hoạt động.
> Sau đó dùng `javis_plugin` tạo cho tôi plugin `phuckhanh-sync` có 2 thao tác:
> 1. `push`: Đọc danh sách khách hàng và các bài đang chờ khách duyệt trong `workspace/fanpages/`, gửi `POST` tới `https://phuckhanh.digital/api/integrations/javis/sync` với header `Authorization: Bearer <JAVIS_SYNC_API_KEY>`.
> 2. `pull`: Gọi `GET` tới `https://phuckhanh.digital/api/integrations/javis/sync` để lấy `unsyncedLeads` và `clientDecisions` (bài khách đã duyệt hoặc yêu cầu sửa), cập nhật lại trạng thái vào `_cho-duyet.md` / thư mục khách hàng tương ứng, rồi gửi `syncedLeadIds` lên lại qua `POST`.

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
