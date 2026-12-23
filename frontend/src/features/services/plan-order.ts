// Tầng giao diện – hàm dùng chung: thứ tự hiển thị danh sách gói ở trang Gói dịch vụ và trang Đăng ký gói.
import type { PublicPlan } from './services.api';

// GYM trước PT, rồi thời hạn ngắn trước, rồi giá thấp trước.
export function comparePlans(a: PublicPlan, b: PublicPlan): number {
  if (a.kind !== b.kind) return a.kind === 'GYM' ? -1 : 1;
  if (a.durationDays !== b.durationDays) return a.durationDays - b.durationDays;
  return Number(a.price) - Number(b.price);
}
