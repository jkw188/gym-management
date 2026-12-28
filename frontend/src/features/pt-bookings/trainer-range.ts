// Tầng giao diện – hàm hỗ trợ: khoảng ngày của trang "Buổi dạy" và link từ trang chủ PT tới các buổi chờ xác nhận.
// Chỉ báo lỗi sớm cho dễ hiểu; server vẫn kiểm lại khoảng ngày (US-64-TC15).
import { addDays, todayInVietnam } from './pt-booking-format';

// Server cho xem tối đa 31 ngày mỗi lần, tính cả ngày đầu và ngày cuối.
const MAX_DAYS = 31;

// "2026-12-23" → "23/12/2026".
export const showDay = (day: string) => day.split("-").reverse().join("/");

// Trả về câu báo lỗi, hoặc chuỗi rỗng khi khoảng ngày hợp lệ. Ngày dạng YYYY-MM-DD nên so sánh chuỗi là đúng thứ tự.
export function dateRangeError(fromDate: string, toDate: string): string {
  if (!fromDate || !toDate) return 'Hãy chọn đủ "Từ ngày" và "Đến ngày".';
  if (toDate < fromDate) return '"Đến ngày" phải bằng hoặc sau "Từ ngày".';
  if (toDate > addDays(fromDate, MAX_DAYS - 1))
    return `Chỉ xem được tối đa ${MAX_DAYS} ngày mỗi lần. Hãy chọn khoảng ngắn hơn.`;
  return "";
}

// 31 ngày gần nhất, tính cả hôm nay.
export function recentRange() {
  const toDate = todayInVietnam();
  return { fromDate: addDays(toDate, 1 - MAX_DAYS), toDate };
}

// Trang chủ PT mở trang Buổi dạy bằng link này; trang đọc ?view=to-confirm để lọc sẵn buổi chờ xác nhận.
export const TO_CONFIRM_LINK = "/trainer/bookings?view=to-confirm";
