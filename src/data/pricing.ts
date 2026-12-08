import type { LeadPlanValue } from "@/lib/lead-fields";

export type PricingFeatureItem = {
  title: string;
  detail: string;
};

export type PricingPlan = {
  id: LeadPlanValue;
  name: string;
  subtitle: string;
  priceLabel: string;
  billingNote: string;
  badge?: string;
  featured?: boolean;
  summary: string;
  features: PricingFeatureItem[];
  ctaLabel: string;
};

export const PRICING_CONFIG: PricingPlan[] = [
  {
    id: "standard",
    name: "Dịch vụ quảng cáo Facebook & quản trị fanpage",
    subtitle: "Gói trọn gói, chúng tôi làm hết",
    priceLabel: "Liên hệ để nhận báo giá",
    billingNote: "Áp dụng cho 01 fanpage · 15–20 bài đăng mỗi tháng",
    featured: true,
    summary:
      "Bạn không cần tự nghĩ nội dung hay ngồi đăng bài nữa. Phúc Khánh Digital lo toàn bộ Fanpage Facebook của bạn: viết bài, làm ảnh, quay video, đăng đúng giờ và chạy quảng cáo. Mục tiêu là để Fanpage luôn sôi động, khách hàng thấy bạn thường xuyên và nhắn tin hỏi mua nhiều hơn.",
    features: [
      {
        title: "Lên kế hoạch nội dung",
        detail: "Chọn chủ đề và lịch đăng cả tháng, phù hợp với sản phẩm và khách hàng của bạn.",
      },
      {
        title: "Làm 15–20 bài đăng mỗi tháng",
        detail: "Chúng tôi viết bài và thiết kế hình ảnh có logo của bạn. Bạn chỉ cần xem và bấm duyệt.",
      },
      {
        title: "Chụp ảnh và quay video tại cửa hàng",
        detail:
          "Chụp ảnh, quay video sản phẩm, dịch vụ và không gian thật của bạn để dùng cho bài đăng và quảng cáo.",
      },
      {
        title: "Quản lý Fanpage hằng ngày",
        detail: "Đăng bài đúng giờ đã hẹn, cập nhật thông tin và theo dõi hoạt động của trang.",
      },
      {
        title: "Chạy quảng cáo Facebook",
        detail: "Cài đặt, theo dõi và chỉnh quảng cáo theo mục tiêu và ngân sách hai bên đã thống nhất.",
      },
      {
        title: "Báo cáo kết quả hằng tháng",
        detail: "Tổng hợp số liệu bài đăng và quảng cáo bằng lời dễ hiểu, để cùng nhau điều chỉnh tháng sau.",
      },
    ],
    ctaLabel: "Đăng ký tư vấn gói dịch vụ",
  },
];

export const pricingContent = {
  eyebrow: "Gói dịch vụ & câu hỏi thường gặp",
  title: "Dịch vụ quảng cáo Facebook & quản trị fanpage",
  description:
    "Một gói duy nhất, đủ việc cho 01 Fanpage: viết bài, thiết kế ảnh gắn logo, quay chụp, đăng bài, chạy quảng cáo và báo cáo. Bạn nhắn cho chúng tôi để nhận báo giá rõ ràng, không phát sinh.",
  cooperation: {
    title: "Làm việc minh bạch, hợp tác lâu dài",
    paragraphs: [
      "Chúng tôi đăng bài đều đặn, theo dõi kết quả quảng cáo và cải thiện dần từng tháng. Trước khi bắt đầu, hai bên thống nhất mục tiêu (ví dụ: nhiều tin nhắn hơn, nhiều khách ghé cửa hàng hơn) và cách đo kết quả.",
      "Sau 3 tháng, chúng tôi cùng bạn xem lại những gì đã làm và kết quả thật. Nếu bạn muốn làm tiếp, hai bên sẽ trao đổi và thống nhất lại chi phí trước khi tiếp tục. Không ràng buộc, không tự động gia hạn.",
    ],
  },
  note: "Lưu ý: Áp dụng cho 01 Fanpage. Tiền chạy quảng cáo trả trực tiếp cho Facebook (Meta), không nằm trong phí dịch vụ. Bạn duyệt nội dung và ngân sách trước khi chúng tôi thực hiện.",
} as const;
