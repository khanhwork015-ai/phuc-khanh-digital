export const siteConfig = {
  name: "Phúc Khánh Digital",
  url: "https://phuckhanh.digital",
  description:
    "Phúc Khánh Digital lo toàn bộ Fanpage Facebook cho cửa hàng và doanh nghiệp nhỏ: viết bài, thiết kế ảnh, đăng đúng giờ và chạy quảng cáo. Bạn chỉ cần xem và bấm duyệt.",
  nav: [
    { label: "Cách làm việc", href: "#quy-trinh" },
    { label: "Duyệt bài", href: "#cong-duyet-bai" },
    { label: "Sản phẩm mẫu", href: "#san-pham-mau" },
    { label: "Gói dịch vụ", href: "#goi-van-hanh" },
  ],
  profileCta: { label: "Profile", href: "/profile" },
  cta: { label: "Nhận tư vấn", href: "#dang-ky-tu-van" },
} as const;

export const heroContent = {
  badge: "Quản lý Fanpage Facebook trọn gói cho cửa hàng, doanh nghiệp nhỏ",
  headline: "Bạn lo kinh doanh, Fanpage để Phúc Khánh Digital lo.",
  subheadline:
    "Chúng tôi viết bài, thiết kế ảnh, đăng bài đúng giờ và chạy quảng cáo Facebook cho bạn. Mỗi bài đều gửi bạn xem trước, bạn bấm Duyệt rồi mới đăng. Kết quả: Fanpage luôn có bài mới, khách hàng nhắn tin hỏi mua nhiều hơn.",
  primaryCta: { label: "Nhận tư vấn miễn phí", href: "#dang-ky-tu-van" },
  secondaryCta: { label: "Xem thử cách duyệt bài", href: "#cong-duyet-bai" },
  proofPoints: ["Viết đúng giọng của thương hiệu bạn", "Bạn duyệt rồi mới đăng", "Báo cáo kết quả thật, dễ hiểu"],
} as const;

export const hoaSuaPost = {
  pageName: "HOA SỮA - Coffee & tea",
  caption:
    "📢 THÔNG BÁO HOẠT ĐỘNG NGÀY LỄ 24/11\n\nNhân dịp Ngày Văn hóa Việt Nam – 24/11, Hoa Sữa Coffee & Tea vẫn hoạt động bình thường để phục vụ Quý khách.\n\n🌿 Kính chúc Quý khách có một ngày lễ thật vui vẻ, ý nghĩa bên gia đình và những người thân yêu.\n\n☕ Hoa Sữa luôn sẵn sàng đón tiếp và phục vụ Quý khách!",
  photoSrc: "/samples/hoa-sua/culture-day.webp",
  photoAlt:
    "Hoa Sữa Coffee & Tea thông báo hoạt động ngày 24/11/2026, tại 137 Đinh Tiên Hoàng, Phường An Xuyên",
  avatarSrc: "/samples/hoa-sua/avatar.png",
  logoSrc: "/samples/hoa-sua/logo.png",
  address: "137 Đinh Tiên Hoàng, Phường An Xuyên",
} as const;

export type HeroMockPostItem = {
  id: string;
  brandId: string;
  shortLogoName: string;
  pageName: string;
  caption: string;
  photoSrc: string;
  photoAlt: string;
  avatarSrc: string;
  logoSrc: string;
  scheduledAt: string;
  likes: number;
  comments: number;
  shares: number;
};

export const heroMockPosts: HeroMockPostItem[] = [
  {
    id: "hoa-sua-1",
    brandId: "hoa-sua",
    shortLogoName: "HOA SỮA",
    pageName: hoaSuaPost.pageName,
    caption: hoaSuaPost.caption,
    photoSrc: hoaSuaPost.photoSrc,
    photoAlt: hoaSuaPost.photoAlt,
    avatarSrc: hoaSuaPost.avatarSrc,
    logoSrc: hoaSuaPost.logoSrc,
    scheduledAt: "19:00 · 24/11/2026",
    likes: 128,
    comments: 24,
    shares: 6,
  },
  {
    id: "shin-aios-1",
    brandId: "shin-aios",
    shortLogoName: "SHIN AIOS",
    pageName: "SHIN AIOS",
    caption:
      "Thuê ngoài viết bài mà ký hợp đồng xong vẫn phải tự viết nháp ý chính gửi qua thì cũng mệt không kém tự làm.\n\nỞ SHIN AIOS, ngay sau khi chốt hợp đồng, đội ngũ trực tiếp tìm hiểu thương hiệu, viết bài, thiết kế ảnh gắn logo và gửi bạn duyệt chỉ với một lần bấm.\n\n#SHINAIOS #DichVuFanpage #VanHanhNoiDung",
    photoSrc: "/samples/shin-aios/post-1.jpg",
    photoAlt: "Bạn chỉ cần duyệt bài - SHIN AIOS lo trọn gói vận hành",
    avatarSrc: "/samples/shin-aios/avatar.png",
    logoSrc: "/samples/shin-aios/avatar.png",
    scheduledAt: "19:00 · 25/11/2026",
    likes: 164,
    comments: 31,
    shares: 12,
  },
  {
    id: "phuc-khanh-1",
    brandId: "phuc-khanh",
    shortLogoName: "PHÚC KHÁNH",
    pageName: "Phúc Khánh Digital",
    caption:
      "Làm dịch vụ ở địa phương có một nguyên tắc rất rõ: làm không kỹ thì đi vài vòng là ai cũng biết, còn làm tử tế thì khách cũ tự giới thiệu khách mới.\n\nPhúc Khánh Digital chọn giữ chữ tín từ năm giá trị nền tảng: Phúc, Tâm, Khánh, Nghĩa, Nhân — lịch đăng đúng giờ, rà từng dấu tiếng Việt và báo cáo số liệu thật từ trang.\n\n#PhucKhanhDigital #CaMau #VanHanhFanpage",
    photoSrc: "/samples/phuc-khanh/post-1.jpg",
    photoAlt: "Giữ chữ tín từ việc nhỏ - Phúc Tâm Khánh Nghĩa Nhân",
    avatarSrc: "/brand/logo-mark.svg",
    logoSrc: "/brand/logo-mark.svg",
    scheduledAt: "19:00 · 26/11/2026",
    likes: 192,
    comments: 28,
    shares: 15,
  },
  {
    id: "phuc-khanh-studio-1",
    brandId: "phuc-khanh-studio",
    shortLogoName: "PK STUDIO",
    pageName: "Phúc Khánh Studio",
    caption:
      "Một người quen nhìn chiến lược ở phòng khám lớn. Một người lăn lộn phát triển khách hàng. Một chàng IT từ xa quay về. Một người từng thức trắng ngoài cảng. Một cậu em út say mê từng linh kiện máy tính.\n\nNăm con người cùng ngồi chung một bàn, dựng lên Phúc Khánh Digital — nơi kỷ luật công nghệ gặp sự bền bỉ từ thực chiến.\n\n#PhucKhanhStudio #PhucKhanhDigital #CauChuyenKhoiNghiep",
    photoSrc: "/samples/phuc-khanh-studio/post-1.jpg",
    photoAlt: "Câu chuyện khởi nghiệp 5 thành viên Phúc Khánh Studio",
    avatarSrc: "/brands/phuc-khanh-studio.png",
    logoSrc: "/brands/phuc-khanh-studio.png",
    scheduledAt: "19:00 · 27/11/2026",
    likes: 215,
    comments: 36,
    shares: 19,
  },
];

export const heroMockPost = {
  ...hoaSuaPost,
  scheduledAt: "19:00 · 24/11/2026",
  stages: [
    { key: "writing", label: "Đang viết" },
    { key: "logo", label: "Gắn logo gốc" },
    { key: "review", label: "Chờ duyệt" },
    { key: "published", label: "Đã đăng đúng giờ" },
  ],
} as const;

export const contactConfig = {
  phoneDisplay: "0886 684 778",
  phoneHref: "tel:0886684778",
  zaloUrl: "https://zalo.me/0886684778",
  messengerUrl: "https://m.me/61597044384950",
  fanpageUrl: "https://www.facebook.com/profile.php?id=61597044384950",
  email: "phuckhanhdigital@gmail.com",
  workingHours: "Luôn mở cửa",
  address: "177, Ngô Quyền, Phường An Xuyên, TP. Cà Mau",
} as const;
