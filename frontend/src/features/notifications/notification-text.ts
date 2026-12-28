// Tầng giao diện – hàm dùng chung: viết lại nội dung thông báo cho hội viên dễ đọc và chọn trang liên quan.
// Nội dung gốc do server lưu, ở đây chỉ đổi cách hiển thị.
export function formatNotificationBody(body: string): string {
  return (
    body
      // Mã loại giao dịch ở đầu câu; tiêu đề đã nói rõ là gia hạn hay nâng cấp.
      .replace(/^(RENEW|UPGRADE) · /, "")
      .replace(/Gói Gói/g, "Gói")
      // 2026-12-23 → 23/12/2026
      .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, "$3/$2/$1")
      // 300000 VND → 300.000 ₫
      .replace(
        /\b(\d+) VND\b/g,
        (_match, amount: string) =>
          `${new Intl.NumberFormat("vi-VN").format(BigInt(amount))} ₫`,
      )
      // Bản xem trước chỉ có 120 ký tự nên câu có thể bị cắt giữa chừng: thay từ đầu câu đến hết.
      .replace(
        /Khoản đã thu được ghi.*$/s,
        "Nếu bạn đã thanh toán, khoản tiền đang chờ hoàn, chưa phải đã hoàn.",
      )
      .replace(
        /Nghĩa vụ đang chờ hoàn.*$/s,
        "Đơn vẫn hủy, khoản tiền đang chờ hoàn cho bạn.",
      )
  );
}

// API chỉ trả nguồn cho thông báo nhắc hạn, nên các loại còn lại chọn trang theo tiêu đề cố định của server.
const PACKAGE_TITLES = [
  "Đăng ký gói thành công",
  "Gia hạn gói thành công",
  "Nâng cấp gói thành công",
];
const BOOKING_TITLES = [
  "Đã đặt lịch PT",
  "Đã hủy lịch PT",
  "Đã xác nhận buổi PT",
];
const ORDER_TITLES = [
  "Đã tạo đơn hàng",
  "Đã lập đơn tại quầy",
  "Đơn hàng đã được chuẩn bị",
  "Đơn hàng đã được bàn giao",
  "Đơn hàng đã hủy",
  "Đã xác nhận thanh toán đơn hàng",
  "Ghi nhận khoản thu cho đơn đã hủy",
];

// Từ tiêu đề thông báo suy ra trang nên mở; không có trang phù hợp thì trả null.
export function relatedPage(
  title: string,
): { to: string; label: string } | null {
  if (PACKAGE_TITLES.includes(title))
    return { to: "/member/memberships", label: "Xem gói tập của tôi" };
  if (BOOKING_TITLES.includes(title))
    return { to: "/member/pt-bookings", label: "Xem lịch PT của tôi" };
  if (ORDER_TITLES.includes(title))
    return { to: "/member/orders", label: "Xem đơn hàng của tôi" };
  return null;
}
