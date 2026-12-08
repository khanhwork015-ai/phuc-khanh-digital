import { hoaSuaPost } from "./site-config";

export const approvalContent = {
  eyebrow: "Duyệt bài",
  title: "Duyệt bài nhanh như lướt Facebook, bảo mật bằng mã PIN riêng",
  description:
    "Trước khi đăng, chúng tôi gửi bạn một đường link riêng để xem bài. Bạn thấy bài đúng như lúc lên Fanpage, rồi bấm Duyệt hoặc ghi chú cần sửa. Bạn có thể thử ngay bằng mã PIN demo bên dưới.",
  bullets: [
    "Không cần cài ứng dụng, mở được trên mọi điện thoại",
    "Xem trước đúng như bài sẽ hiện trên Fanpage",
    "Ghi chú cần sửa ngay trên bài, chúng tôi sửa và gửi lại cho bạn",
  ],
  demoPin: "2026",
  portalUrl: "duyet.phuckhanh.digital/hoa-sua",
} as const;

export const approvalStatuses = [
  "Nháp",
  "Chờ duyệt",
  "Chờ khách duyệt",
  "Đã duyệt",
  "Chờ đăng",
  "Đã đăng",
] as const;

export const approvalPost = {
  ...hoaSuaPost,
  scheduledLabel: "19:00 · 24/11/2026",
  pillar: "Thông báo hoạt động",
} as const;
