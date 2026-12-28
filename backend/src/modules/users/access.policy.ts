// Xác thực: bảng quyền cố định (vai trò nào được làm gì) và nhãn @FixedPermission gắn lên API.
import { applyDecorators, SetMetadata } from '@nestjs/common';
import { Roles } from '../auth/auth.decorators';
import { RoleCode } from './schemas/role.schema';

// Fixed module policy: decorators and the explanatory DB catalog use this same source.
// Other modules add their permissions only with their own requirements and tests.
export const ACCESS_POLICY = {
  "reports.trainers.read": {
    name: "Xem báo cáo hiệu suất huấn luyện viên",
    roles: ["ADMIN"],
  },
  "reports.cashFlow.read": {
    name: "Xem báo cáo khoản thu và hoàn tiền",
    roles: ["ADMIN"],
  },
  "reports.memberships.read": {
    name: "Xem báo cáo hội viên và quyền gói theo thời điểm",
    roles: ["ADMIN"],
  },
  "attendance.read": {
    name: "Tra cứu ca và chấm công PT",
    roles: ["STAFF", "ADMIN"],
  },
  "attendance.record": {
    name: "Ghi giờ vào ra của PT",
    roles: ["STAFF", "ADMIN"],
  },
  "attendance.correct": {
    name: "Sửa sai chấm công PT có lịch sử",
    roles: ["ADMIN"],
  },
  "notifications.broadcast": {
    name: "Xem trước và gửi thông báo nhóm",
    roles: ["ADMIN"],
  },
  "returns.manage": {
    name: "Tiếp nhận và đối soát hàng trả",
    roles: ["STAFF", "ADMIN"],
  },
  "refunds.confirmPayout": {
    name: "Xác minh thực chi hoàn tiền",
    roles: ["STAFF", "ADMIN"],
  },
  "pos.create": {
    name: "Lập đơn bán sản phẩm tại quầy",
    roles: ["STAFF", "ADMIN"],
  },
  "orders.cancelOwn": { name: "Hủy đơn hàng của mình", roles: ["MEMBER"] },
  // US-41-TC02: chỉ MEMBER tạo đơn website của chính mình; Staff/Admin lập đơn qua POS.
  "orders.createOwn": { name: "Tạo đơn website của mình", roles: ["MEMBER"] },
  "orders.readOwn": { name: "Xem đơn hàng của mình", roles: ["MEMBER"] },
  "orders.cancelSupport": {
    name: "Hủy đơn hàng hỗ trợ",
    roles: ["STAFF", "ADMIN"],
  },
  "refunds.read": {
    name: "Đối soát nghĩa vụ hoàn tiền",
    roles: ["STAFF", "ADMIN"],
  },
  "orders.read": { name: "Tra cứu đơn hàng nội bộ", roles: ["STAFF", "ADMIN"] },
  "orders.prepare": {
    name: "Xác nhận chuẩn bị đơn website",
    roles: ["STAFF", "ADMIN"],
  },
  "orders.fulfill": {
    name: "Xác nhận bàn giao đơn website",
    roles: ["STAFF", "ADMIN"],
  },
  "pos.fulfill": {
    name: "Xác nhận bàn giao đơn tại quầy",
    roles: ["STAFF", "ADMIN"],
  },
  "stockAdjustments.manage": {
    name: "Kiểm kê và điều chỉnh chênh lệch kho",
    roles: ["ADMIN"],
  },
  "stockIssues.manage": {
    name: "Lập và ghi sổ phiếu xuất ngoài bán",
    roles: ["ADMIN"],
  },
  "stockReceipts.manage": {
    name: "Lập và ghi sổ phiếu nhập",
    roles: ["STAFF", "ADMIN"],
  },
  "inventory.read": { name: "Tra cứu kho nội bộ", roles: ["STAFF", "ADMIN"] },
  "categories.manage": { name: "Quản lý danh mục bán lẻ", roles: ["ADMIN"] },
  "products.manage": { name: "Quản lý sản phẩm bán lẻ", roles: ["ADMIN"] },
  "publicSessions.manage": {
    name: "Quản lý lớp tập miễn phí",
    roles: ["ADMIN"],
  },
  "trainers.manage": {
    name: "Quản lý hồ sơ và trạng thái PT",
    roles: ["ADMIN"],
  },
  "trainers.activity.read": {
    name: "Đối chiếu ca, chấm công và buổi PT",
    roles: ["ADMIN"],
  },
  "trainers.reviews.read": {
    name: "Tổng hợp đánh giá huấn luyện viên",
    roles: ["ADMIN"],
  },
  "accounts.read": {
    name: "Xem tài khoản và danh mục vai trò",
    roles: ["ADMIN"],
  },
  "accounts.create": { name: "Tạo tài khoản", roles: ["ADMIN"] },
  "accounts.update": { name: "Sửa thông tin tài khoản", roles: ["ADMIN"] },
  "accounts.changeStatus": {
    name: "Khóa / mở khóa tài khoản",
    roles: ["ADMIN"],
  },
  "accounts.changeRole": { name: "Phân quyền tài khoản", roles: ["ADMIN"] },
  "profile.readOwn": {
    name: "Xem hồ sơ của mình",
    roles: ["TRAINER", "MEMBER"],
  },
  "profile.updateOwn": {
    name: "Sửa hồ sơ của mình",
    roles: ["TRAINER", "MEMBER"],
  },
  "auth.me": {
    name: "Xem phiên đăng nhập của mình",
    roles: ["ADMIN", "STAFF", "TRAINER", "MEMBER"],
  },
  "auth.logout": {
    name: "Đăng xuất phiên của mình",
    roles: ["ADMIN", "STAFF", "TRAINER", "MEMBER"],
  },
  "members.read": { name: "Xem hội viên", roles: ["ADMIN", "STAFF"] },
  "members.create": { name: "Tạo hội viên", roles: ["ADMIN", "STAFF"] },
  "members.update": { name: "Sửa hội viên", roles: ["ADMIN", "STAFF"] },
  "members.link": {
    name: "Liên kết tài khoản hội viên",
    roles: ["ADMIN", "STAFF"],
  },
  "serviceSales.read": {
    name: "Xem lần bán dịch vụ",
    roles: ["ADMIN", "STAFF"],
  },
  "serviceSales.create": {
    name: "Đăng ký bán dịch vụ",
    roles: ["ADMIN", "STAFF"],
  },
  "serviceSales.cancel": {
    name: "Hủy lần bán dịch vụ",
    roles: ["ADMIN", "STAFF"],
  },
  "transactions.read": { name: "Xem giao dịch", roles: ["ADMIN", "STAFF"] },
  "transactions.confirmPayment": {
    name: "Xác nhận thu tiền",
    roles: ["ADMIN", "STAFF"],
  },
  "invoices.read": { name: "Xem chứng từ", roles: ["ADMIN", "STAFF"] },
  // US-17: Member chỉ xem dữ liệu gói/giao dịch/chứng từ của chính mình.
  "memberships.readOwn": { name: "Xem gói tập của mình", roles: ["MEMBER"] },
  "serviceSales.readOwn": {
    name: "Xem lần mua gói của mình",
    roles: ["MEMBER"],
  },
  "transactions.readOwn": { name: "Xem giao dịch của mình", roles: ["MEMBER"] },
  "invoices.readOwn": { name: "Xem chứng từ của mình", roles: ["MEMBER"] },
  // US-18-F01: Member tự xem trước/tạo yêu cầu mua gói cho chính mình; quyền xác nhận thu vẫn chỉ STAFF/ADMIN.
  "serviceSales.registerOwn": { name: "Tự đăng ký mua gói", roles: ["MEMBER"] },
  // US-18-F04: Member chỉ hủy yêu cầu SELF_SERVICE đang chờ do chính mình tạo; xem hướng dẫn trả của giao dịch của mình.
  "serviceSales.cancelOwn": {
    name: "Hủy yêu cầu mua gói của mình",
    roles: ["MEMBER"],
  },
  "transactions.instructionsOwn": {
    name: "Xem hướng dẫn thanh toán của mình",
    roles: ["MEMBER"],
  },
  // US-68 bước 4: Member tạo lần thanh toán VNPAY Sandbox cho giao dịch của mình.
  "payments.vnpayOwn": {
    name: "Thanh toán VNPAY Sandbox giao dịch của mình",
    roles: ["MEMBER"],
  },
  // US-68 bước 7: Staff/Admin đối soát lần thanh toán VNPAY (QUERYDR) và xem hàng đợi đối soát.
  "payments.vnpayReconcile": {
    name: "Đối soát thanh toán VNPAY Sandbox",
    roles: ["STAFF", "ADMIN"],
  },
  // US-19-F01: Member tự xem trước/tạo kỳ gia hạn cho gói của chính mình.
  "serviceSales.renewOwn": { name: "Tự gia hạn gói", roles: ["MEMBER"] },
  // US-20-F01: Member tự xem gói đích, xem trước/tạo đề nghị nâng cấp gói của chính mình.
  "serviceSales.upgradeOwn": { name: "Tự nâng cấp gói", roles: ["MEMBER"] },
  // US-27: Member xem danh mục PT khả dụng và giờ trống của PT (chỉ xem, không giữ chỗ).
  "ptTrainers.readAvailable": {
    name: "Xem danh mục PT khả dụng",
    roles: ["MEMBER"],
  },
  "ptAvailability.read": { name: "Xem giờ trống của PT", roles: ["MEMBER"] },
  "ptBookings.readOwn": { name: "Xem lịch PT của mình", roles: ["MEMBER"] },
  // US-28: Member đặt slot PT bằng gói của chính mình.
  "ptBookings.createOwn": { name: "Đặt lịch PT", roles: ["MEMBER"] },
  // US-29-TC03: Member tự hủy lịch của mình; Staff/Admin tra cứu và hủy hỗ trợ. PT không có quyền nào ở đây.
  "ptBookings.cancelOwn": { name: "Hủy lịch PT của mình", roles: ["MEMBER"] },
  "ptBookings.readSupport": {
    name: "Tra cứu lịch PT để hỗ trợ",
    roles: ["STAFF", "ADMIN"],
  },
  "ptBookings.cancelSupport": {
    name: "Hủy lịch PT hỗ trợ",
    roles: ["STAFF", "ADMIN"],
  },
  // US-64-F01: chỉ PT xác nhận buổi mình đã dạy; Member, Staff, Admin gọi lệnh này → 403.
  "ptBookings.completeOwn": {
    name: "Xác nhận buổi PT đã dạy",
    roles: ["TRAINER"],
  },
  // US-64-C01, C02: chỉ Admin xác nhận hỗ trợ hoặc rút xác nhận sai, và xem chi tiết kèm lịch sử hoàn tất.
  "ptBookings.correct": {
    name: "Xử lý sai xác nhận buổi PT",
    roles: ["ADMIN"],
  },
  // US-64 bước 4 (spec 1.1): PT xem danh sách buổi dạy của chính mình (UI /trainer/bookings).
  "ptBookings.readTrainerOwn": {
    name: "Xem buổi dạy của mình",
    roles: ["TRAINER"],
  },
  // US-30: PT tra cứu học viên có booking BOOKED/COMPLETED với mình (UI /trainer/trainees).
  "trainees.readRelated": {
    name: "Xem học viên có booking với mình",
    roles: ["TRAINER"],
  },
  // US-65: chỉ Member chủ booking gửi và xem lại đánh giá của mình; PT/Admin/Staff không viết hộ (403).
  "ptReviews.createOwn": {
    name: "Gửi đánh giá buổi PT của mình",
    roles: ["MEMBER"],
  },
  "ptReviews.readOwn": {
    name: "Xem đánh giá buổi PT của mình",
    roles: ["MEMBER"],
  },
  // US-31-F01: chỉ PT xem đánh giá của các buổi mình đã dạy; Member/Staff/Admin → 403 (US-31-TC03).
  "trainers.reviews.readOwn": {
    name: "Xem đánh giá học viên gửi cho mình",
    roles: ["TRAINER"],
  },
  // US-40-F01: chỉ Member dùng giỏ của chính mình; Staff/Admin/PT không làm hộ.
  "cart.readOwn": { name: "Xem giỏ hàng của mình", roles: ["MEMBER"] },
  "cart.writeOwn": {
    name: "Thêm, sửa, xóa dòng giỏ hàng của mình",
    roles: ["MEMBER"],
  },
  "plans.manage": { name: "Quản lý gói dịch vụ", roles: ["ADMIN"] },
  "planPolicies.manage": { name: "Quản lý chính sách gói", roles: ["ADMIN"] },
  "knowledge.manage": {
    name: "Quản lý nguồn tri thức chatbot",
    roles: ["ADMIN"],
  },
} satisfies Record<string, { name: string; roles: RoleCode[] }>;

export type PermissionCode = keyof typeof ACCESS_POLICY;
export const FIXED_PERMISSION = "access:fixed-permission";
export const FixedPermission = (code: PermissionCode) =>
  applyDecorators(
    SetMetadata(FIXED_PERMISSION, code),
    // Logout accepts an access token OR a refresh cookie and is idempotent even after
    // expiration. AuthService validates ownership; preserve US-02's public HTTP policy.
    ...(code === "auth.logout" ? [] : [Roles(...ACCESS_POLICY[code].roles)]),
  );
