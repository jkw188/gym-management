// Tầng giao diện – hàm dùng chung: đổi mã kỹ thuật server trả thành chữ tiếng Việt cho nhân viên đọc.
// Mã lạ (chưa có trong bảng) thì hiện nguyên mã để còn tra cứu được.
const labelFrom = (table: Record<string, string>) => (code: string) =>
  table[code] ?? code;

export const kindLabel = labelFrom({
  GYM: "Gói Gym",
  PT: "Gói PT",
  RETAIL: "Bán lẻ",
});
export const orderStatusLabel = labelFrom({
  PENDING: "Chờ chuẩn bị",
  CONFIRMED: "Đã chuẩn bị",
  COMPLETED: "Đã bàn giao",
  CANCELLED: "Đã hủy",
});
export const channelLabel = labelFrom({
  WEBSITE: "Đặt trên website",
  POS: "Bán tại quầy",
});
export const refundSourceLabel = labelFrom({
  RETURN: "Trả hàng",
  CANCELLATION: "Hủy đơn",
  LATE_GATEWAY_PAYMENT: "VNPay trả tiền muộn",
  EXCESS_GATEWAY_PAYMENT: "VNPay thu thừa",
});
// Trạng thái một lần thanh toán VNPay (US-68).
export const attemptStatusLabel = labelFrom({
  CREATED: "Mới tạo",
  PENDING: "Đang chờ",
  UNKNOWN: "Chưa rõ kết quả",
  SUCCEEDED: "Thành công",
  FAILED: "Thất bại",
  EXPIRED: "Hết hạn",
});

// ID 24 ký tự quá dài cho bảng: chỉ hiện 6 ký tự cuối, ví dụ "…12ab9f". Nơi dùng đặt thêm title để rê chuột thấy đủ.
export const shortId = (id: string) =>
  id.length > 12 ? `…${id.slice(-6)}` : id;
