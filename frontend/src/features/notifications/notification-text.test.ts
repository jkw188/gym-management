// Kiểm thử giao diện: nội dung thông báo viết lại cho dễ đọc, chọn đúng trang liên quan.
import { expect, it } from "vitest";
import { formatNotificationBody, relatedPage } from "./notification-text";

it.each([
  [
    "Gói Gói PT 8 buổi: 2026-12-23 – 2027-02-20. Giao dịch TX-1.",
    "Gói PT 8 buổi: 23/12/2026 – 20/02/2027. Giao dịch TX-1.",
  ],
  [
    "RENEW · Gói Gym 1 tháng: 2026-12-23 – 2027-01-21.",
    "Gói Gym 1 tháng: 23/12/2026 – 21/01/2027.",
  ],
  ["Đơn ORD-1 đã thanh toán 300000 VND.", "Đơn ORD-1 đã thanh toán 300.000 ₫."],
  [
    "Đơn ORD-1 đã hủy. Khoản đã thu được ghi nghĩa vụ chờ hoàn để đối soát, chưa phải tiền đã hoàn.",
    "Đơn ORD-1 đã hủy. Nếu bạn đã thanh toán, khoản tiền đang chờ hoàn, chưa phải đã hoàn.",
  ],
  [
    "Đơn ORD-1 đã hủy. Khoản đã thu được ghi nghĩa vụ chờ hoàn để…",
    "Đơn ORD-1 đã hủy. Nếu bạn đã thanh toán, khoản tiền đang chờ hoàn, chưa phải đã hoàn.",
  ],
  ["Phòng tập nghỉ lễ ngày mai.", "Phòng tập nghỉ lễ ngày mai."],
])("%s", (body, expected) => {
  expect(formatNotificationBody(body)).toBe(expected);
});

it("tiêu đề của hệ thống có trang liên quan, thông báo chung thì không", () => {
  expect(relatedPage("Đăng ký gói thành công")?.to).toBe("/member/memberships");
  expect(relatedPage("Đã đặt lịch PT")?.to).toBe("/member/pt-bookings");
  expect(relatedPage("Đã tạo đơn hàng")?.to).toBe("/member/orders");
  expect(relatedPage("Thông báo nghỉ lễ")).toBeNull();
});
