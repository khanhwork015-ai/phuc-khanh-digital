export type ProcessPreview = "brandkit" | "calendar" | "editing" | "review" | "report";

export type ProcessStep = {
  number: string;
  title: string;
  body: string;
  points: string[];
  preview: ProcessPreview;
};

export const processContent = {
  eyebrow: "Cách làm việc",
  title: "Chúng tôi làm việc với bạn qua 5 bước đơn giản",
  description:
    "Mỗi khách hàng có hồ sơ riêng, lịch đăng riêng và người phụ trách riêng. Việc của bạn chỉ là xem và duyệt bài, phần còn lại chúng tôi lo.",
} as const;

export const processSteps: ProcessStep[] = [
  {
    number: "01",
    title: "Tìm hiểu cửa hàng và lập hồ sơ thương hiệu",
    body: "Chúng tôi hỏi bạn về sản phẩm, khách hàng và cách bạn hay nói chuyện với khách. Chưa có logo hay bộ nhận diện thì chúng tôi giúp bạn dựng từ đầu.",
    points: ["Chốt bảng giá và cách xưng hô với khách", "Ghi lại những từ không nên dùng", "Nhận file logo gốc của bạn"],
    preview: "brandkit",
  },
  {
    number: "02",
    title: "Lên lịch đăng bài cho cả tháng",
    body: "Cả tháng được chốt trước: đăng chủ đề gì, ngày nào. Ảnh và video ngắn xen kẽ để Fanpage không bị nhàm.",
    points: ["60% bài chia sẻ mẹo, kiến thức hữu ích cho khách", "25% bài giới thiệu sản phẩm, bán hàng", "15% bài trò chuyện, kể chuyện về cửa hàng"],
    preview: "calendar",
  },
  {
    number: "03",
    title: "Viết bài, chỉnh sửa 2 lần và làm ảnh",
    body: "Lần đầu viết đủ thông tin. Lần hai chỉnh câu chữ cho tự nhiên, dễ đọc trên điện thoại.",
    points: ["Giá, địa chỉ, ưu đãi đúng như thực tế", "Ảnh tự nhiên, chữ tiếng Việt đúng dấu", "Logo đặt đúng chỗ, không bị méo hay che"],
    preview: "editing",
  },
  {
    number: "04",
    title: "Kiểm tra kỹ rồi gửi bạn duyệt",
    body: "Mỗi bài được kiểm tra trên điện thoại trước khi gửi cho bạn. Khi có bài mới, bạn nhận đường link xem bài lúc 19:00 và bấm Duyệt hoặc ghi chú cần sửa.",
    points: ["Kiểm tra chính tả, hình ảnh, logo và thông tin", "Xem trước giống hệt bài đăng thật", "Duyệt hoặc góp ý chỉ bằng một lần bấm"],
    preview: "review",
  },
  {
    number: "05",
    title: "Đăng đúng giờ và báo cáo kết quả",
    body: "Bài bạn đã duyệt sẽ được đăng đúng giờ hẹn. Sáng Chủ nhật bạn nhận số liệu thật của tuần và hướng cải thiện cho tuần sau.",
    points: ["Bài đăng gọn gàng, không lỗi định dạng", "Số liệu lấy trực tiếp từ Fanpage của bạn", "Chọn giờ đăng theo kết quả thực tế"],
    preview: "report",
  },
];
