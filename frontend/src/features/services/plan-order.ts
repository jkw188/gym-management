// Tầng giao diện – hàm dùng chung: thứ tự hiển thị danh sách gói ở trang Gói dịch vụ, Đăng ký gói và Gói tập của Admin.
import type { PublicPlan } from './services.api';

type OrderedPlan = Pick<PublicPlan, "kind" | "durationDays" | "price">;

// GYM trước PT, rồi thời hạn ngắn trước, rồi giá thấp trước.
export function comparePlans(a: OrderedPlan, b: OrderedPlan): number {
  if (a.kind !== b.kind) return a.kind === "GYM" ? -1 : 1;
  if (a.durationDays !== b.durationDays) return a.durationDays - b.durationDays;
  return Number(a.price) - Number(b.price);
}
