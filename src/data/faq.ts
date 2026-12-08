export type FaqItem = {
  id: string;
  question: string;
  answer: string;
};

export const faqContent = {
  eyebrow: "Câu hỏi thường gặp",
  title: "Những điều chủ cửa hàng thường hỏi trước khi bắt đầu",
} as const;

export const faqItems: FaqItem[] = [
  {
    id: "no-brandkit",
    question: "Cửa hàng tôi chưa có logo hay bộ nhận diện thì có làm được không?",
    answer:
      "Hoàn toàn được. Lần đầu, chúng tôi trao đổi nhanh 20-30 phút để hiểu sản phẩm, bảng giá, cách bạn xưng hô với khách và màu sắc bạn đang dùng. Nếu bạn mới chỉ có file logo hoặc vài ảnh cửa hàng, chúng tôi sẽ tổng hợp thành một hồ sơ thương hiệu (Brand Kit) trước khi viết bài đầu tiên.",
  },
  {
    id: "approval-time",
    question: "Tôi phải mất bao nhiêu thời gian để duyệt bài?",
    answer:
      "Thường chỉ khoảng 3-5 phút trên điện thoại. Khi có bài mới (khoảng 19:00), bạn mở đường link riêng của mình, nhập mã PIN 4 số, xem bài hiển thị giống hệt trên Facebook rồi bấm Duyệt hoặc gõ ghi chú cần sửa.",
  },
  {
    id: "urgent-changes",
    question: "Cần sửa nội dung hoặc đổi lịch đăng đột xuất thì xử lý thế nào?",
    answer:
      "Với bài đang chờ duyệt, bạn bấm Yêu cầu sửa và gõ nội dung cần đổi ngay trên trang duyệt bài. Nếu có tin gấp, khuyến mãi đột xuất hoặc muốn dời giờ đăng, bạn nhắn thẳng vào nhóm trao đổi riêng, chúng tôi cập nhật trong ngày.",
  },
  {
    id: "data-security",
    question: "Ảnh, bảng giá và tài khoản Fanpage của tôi có được giữ bí mật không?",
    answer:
      "Có. Mỗi khách hàng có hồ sơ riêng và trang duyệt bài riêng bảo vệ bằng mã PIN, không dùng chung dữ liệu với bất kỳ ai. Chúng tôi chỉ được cấp quyền đăng và lên lịch bài theo quy định của Facebook, bạn vẫn là chủ và giữ quyền quản trị cao nhất của Fanpage.",
  },
  {
    id: "onboarding-leadtime",
    question: "Sau khi đồng ý hợp tác, bao lâu thì có bài đầu tiên?",
    answer:
      "Từ 3 đến 5 ngày làm việc. Ngày 1-2: lập hồ sơ thương hiệu và chốt lịch nội dung cả tháng. Ngày 3-4: gửi bạn xem trước loạt bài đầu tiên. Ngay khi bạn bấm Duyệt, bài được lên lịch và đăng đều đặn theo kế hoạch.",
  },
];
