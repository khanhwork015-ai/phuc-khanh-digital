export type GuardrailKey = "spelling" | "clean-visual" | "safe-logo" | "fact-check";

export type GuardrailItem = {
  number: string;
  key: GuardrailKey;
  title: string;
  description: string;
  badge: string;
  checks: string[];
};

export const guardrailsContent = {
  eyebrow: "Cam kết chất lượng",
  title: "Mỗi bài đều được kiểm tra 4 lần trước khi lên Fanpage của bạn",
  description:
    "Bài viết và hình ảnh đều được kiểm tra trên điện thoại thật qua 4 bước dưới đây, rồi mới gửi cho bạn duyệt.",
} as const;

export const guardrailItems: GuardrailItem[] = [
  {
    number: "01",
    key: "spelling",
    title: "Đúng chính tả, đúng dấu tiếng Việt",
    description:
      "Chúng tôi kiểm tra từng dấu trên cả hình ảnh lẫn nội dung bài viết, ngay trên điện thoại thật, để không sai dấu, không xuống dòng lộn xộn.",
    badge: "Rà dấu & ngắt dòng",
    checks: ["Đúng dấu tiếng Việt trên ảnh", "Không dính ký tự lạ khi lên Facebook"],
  },
  {
    number: "02",
    key: "clean-visual",
    title: "Ảnh sạch, không lỗi, không dính logo lạ",
    description:
      "Loại bỏ ảnh bị lỗi như bàn tay méo, khuôn mặt thiếu tự nhiên, vật thể biến dạng hoặc dính logo của nơi khác.",
    badge: "Ánh sáng đời thực",
    checks: ["Tỉ lệ người và vật chuẩn xác", "Sạch dấu vết nguồn ngoài"],
  },
  {
    number: "03",
    key: "safe-logo",
    title: "Logo của bạn đặt đúng chỗ",
    description:
      "Luôn dùng file logo gốc của bạn, đặt cách lề hợp lý và dễ nhìn trên nền ảnh, không bị méo chữ hay đổi màu.",
    badge: "File gốc PNG / SVG",
    checks: ["Không méo chữ hay đổi màu logo", "Không bị che khi cắt khung feed"],
  },
  {
    number: "04",
    key: "fact-check",
    title: "Thông tin đúng sự thật",
    description:
      "Chúng tôi không tự bịa giá, địa chỉ hay khuyến mãi. Thiếu thông tin thì hỏi lại bạn. Văn bản cũng được làm gọn trước khi đăng.",
    badge: "Đối chiếu Brand Kit",
    checks: ["Giá và địa chỉ khớp hồ sơ gốc", "Bỏ định dạng thừa trước khi đăng"],
  },
];
