// Tầng giao diện – thành phần dùng chung: mỗi khi đổi trang thì đặt tiêu đề tab và cuộn về đầu trang.
// Không hiện gì trên màn hình; đặt một lần trong App.tsx nên từng trang không phải tự làm.
import { useEffect, useLayoutEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { operationsNavigation } from '../features/auth/operations.routes';

const BRAND = "JiKang";

// Trang công khai, trang tài khoản, trang Hội viên và PT: đường dẫn → tiêu đề.
const PAGE_TITLES: Record<string, string> = {
  "/": "Trang chủ",
  "/login": "Đăng nhập",
  "/register": "Đăng ký",
  "/forgot-password": "Quên mật khẩu",
  "/reset-password": "Đặt lại mật khẩu",
  "/health": "Kiểm tra nền tảng",
  "/services": "Gói dịch vụ",
  "/classes": "Lịch lớp",
  "/shop": "Cửa hàng",
  "/chatbot": "Trợ lý Gym",
  "/member": "Trang chủ",
  "/member/memberships": "Gói tập của tôi",
  "/member/service-registrations": "Đăng ký gói tập",
  "/member/vnpay-result": "Kết quả thanh toán",
  "/member/pt-bookings": "Lịch PT của tôi",
  "/member/orders": "Đơn hàng của tôi",
  "/member/cart": "Giỏ hàng",
  "/member/checkout": "Đặt hàng",
  "/member/notifications": "Thông báo",
  "/member/profile": "Hồ sơ",
  "/member/security": "Bảo mật",
  "/trainer": "Trang chủ",
  "/trainer/shifts": "Ca làm việc",
  "/trainer/bookings": "Buổi dạy của tôi",
  "/trainer/trainees": "Học viên của tôi",
  "/trainer/reviews": "Đánh giá của học viên",
  "/trainer/profile": "Hồ sơ",
  "/trainer/security": "Bảo mật",
};

// Trang Admin và Nhân viên: lấy luôn tên trong menu để tiêu đề và menu không lệch nhau.
for (const { role, home } of [
  { role: "ADMIN", home: "/admin" },
  { role: "STAFF", home: "/staff" },
] as const) {
  const { pinned, groups, account } = operationsNavigation(role, home);
  for (const item of [
    ...pinned,
    ...groups.flatMap((group) => group.items),
    account,
  ]) {
    if (item.to.startsWith(home)) PAGE_TITLES[item.to] = item.label;
  }
}

// Trang con không có tên riêng thì dùng tên của trang cha, ví dụ /shop/123 → /shop.
export function pageTitle(pathname: string): string {
  let path = pathname.toLowerCase().replace(/\/+$/, "") || "/";
  while (path && !PAGE_TITLES[path])
    path = path.slice(0, path.lastIndexOf("/"));
  return path ? `${PAGE_TITLES[path]} · ${BRAND}` : BRAND;
}

// Không vẽ gì ra màn hình; chỉ đổi tiêu đề tab và vị trí cuộn mỗi khi chuyển trang.
export function PageEffects() {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    document.title = pageTitle(pathname);
  }, [pathname]);

  useLayoutEffect(() => {
    // Có hash (ví dụ /#home-shop) thì trang chủ tự cuộn tới đúng mục, không kéo về đầu.
    if (hash) return;
    // Trang công khai cuộn cả cửa sổ; trang sau đăng nhập cuộn trong thẻ <main>.
    // 'instant': trang chủ bật cuộn mượt, đổi trang thì cần về đầu ngay.
    document.documentElement.scrollTo?.({ top: 0, behavior: "instant" });
    document.querySelector("main")?.scrollTo?.({ top: 0, behavior: "instant" });
    // Chỉ chạy khi đổi trang; đổi hash trong cùng trang không tính là đổi trang.
  }, [pathname]);

  return null;
}
