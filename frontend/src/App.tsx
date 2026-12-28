// Tầng giao diện: khai báo toàn bộ đường dẫn của web và trang nào hiện ở đường dẫn nào.
import { BroadcastsPage } from "./features/notifications/BroadcastsPage";
import { NotificationToast } from "./features/notifications/NotificationToast";
import { ReturnsPage } from "./features/returns/ReturnsPage";
import { StockIssuesPage } from "./features/stock/StockIssuesPage";
import { StockAdjustmentsPage } from "./features/stock/StockAdjustmentsPage";
// Tầng giao diện – khung chung: thông báo nổi, khung trang (AppLayout) và khai báo mọi route.
import { FoundationStatus } from "./features/foundation/FoundationStatus";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./features/auth/AuthProvider";
import { AccountInfoPage, HomeRedirect, ProtectedRoute, RoleShell } from "./features/auth/AuthRoutes";
import { AppLayout } from "./features/auth/RoleSidebar";
import { AccountLayout } from "./features/auth/AccountLayout";
import { PageFrame } from "./components/BackButton";
import { AuthScreen } from "./features/auth/AuthScreen";
import { LoginPage } from "./features/auth/LoginPage";
import { RegisterPage } from "./features/auth/RegisterPage";
import { ForgotPasswordPage } from "./features/auth/ForgotPasswordPage";
import { PasswordResetFlow } from "./features/auth/PasswordResetFlow";
import { ResetPasswordPage } from "./features/auth/ResetPasswordPage";
import { rolePaths } from "./features/auth/auth.routes";
import type { RoleCode } from "./features/auth/auth.types";
import { ProfilePage } from "./features/profile/ProfilePage";
import { NotificationsPage } from "./features/notifications/NotificationsPage";
import { ChangePasswordPage } from "./features/security/ChangePasswordPage";
import { UsersPage } from "./features/users/UsersPage";
import { TrainersPage } from "./features/trainers/TrainersPage";
import { ShiftsPage } from "./features/shifts/ShiftsPage";
import { TrainerAttendancePage } from "./features/trainer-attendance/TrainerAttendancePage";
import { TrainerBookingsPage } from "./features/pt-bookings/TrainerBookingsPage";
import { ClassesPage } from "./features/classes/ClassesPage";
import { AdminClassesPage } from "./features/classes/AdminClassesPage";
import { ServicesPage } from "./features/services/ServicesPage";
import { MyMembershipsPage } from "./features/memberships/MyMembershipsPage";
import { MembershipUpgradePage } from "./features/memberships/MembershipUpgradePage";
import { PtBookingsPage } from "./features/pt-bookings/PtBookingsPage";
import { ServiceRegistrationPage } from "./features/service-registrations/ServiceRegistrationPage";
import { SupportPtBookingsPage } from "./features/pt-bookings/SupportPtBookingsPage";
import { MemberDetailPage } from "./features/members/MemberDetailPage";
import { MembersPage } from "./features/members/MembersPage";
import { PlansPage } from "./features/plans/PlansPage";
import { TraineesPage } from "./features/trainees/TraineesPage";
import { TrainerReviewsPage } from "./features/trainer-reviews/TrainerReviewsPage";
import { AdminTrainerReviewsPage } from "./features/trainer-reviews/AdminTrainerReviewsPage";
import { TrainerActivityPage } from "./features/trainer-activity/TrainerActivityPage";
import { TransactionsPage } from "./features/payments/TransactionsPage";
import { RetailCatalogPage } from "./features/retail/RetailCatalogPage";
import { StockReceiptsPage } from "./features/stock/StockReceiptsPage";
import { InventoryPage } from "./features/inventory/InventoryPage";
import { OrdersPage } from "./features/orders/OrdersPage";
import { MyOrdersPage } from "./features/orders/MyOrdersPage";
import { RefundsPage } from "./features/refunds/RefundsPage";
import { PosPage } from "./features/pos/PosPage";
import { ShopPage } from "./features/shop/ShopPage";
import { ProductDetailPage } from "./features/shop/ProductDetailPage";
import { CartPage } from "./features/cart/CartPage";
import { CheckoutPage } from "./features/checkout/CheckoutPage";
import { MembershipReportsPage } from "./features/reports/MembershipReportsPage";
import { CashFlowReportsPage } from "./features/reports/CashFlowReportsPage";
import { TrainerPerformancePage } from "./features/reports/TrainerPerformancePage";
import { ReconciliationQueuePage } from "./features/payments/ReconciliationQueuePage";
import { VnpayResultPage } from "./features/payments/VnpayResultPage";
import { ChatbotPage, FloatingChatbot } from "./features/chatbot/ChatbotPage";
import { NotFoundPage } from "./components/NotFoundPage";
import { PageEffects } from "./components/PageEffects";

// Khung ngoài cùng của web: bọc đăng nhập, khung trang rồi chọn trang theo đường dẫn.
export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <PageEffects />
        <NotificationToast />
        <AppLayout>
          <PageFrame scope="main">
            <Routes>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/notifications"
                  element={<BroadcastsPage />}
                />
                <Route
                  path="/admin/notifications/new"
                  element={<BroadcastsPage />}
                />
                <Route
                  path="/admin/notifications/:id"
                  element={<BroadcastsPage />}
                />
              </Route>
              <Route path="/" element={<HomeRedirect />} />
              <Route element={<AuthScreen />}>
                <Route path="/login" element={<LoginPage embedded />} />
                <Route path="/register" element={<RegisterPage embedded />} />
              </Route>
              <Route path="/health" element={<FoundationStatus />} />
              {/* US-26: lịch lớp miễn phí công khai, KHÔNG bọc ProtectedRoute nên Guest xem được. */}
              <Route path="/classes" element={<ClassesPage />} />
              {/* US-13: danh mục gói GYM/PT công khai, KHÔNG bọc ProtectedRoute nên Guest xem được. */}
              <Route path="/services" element={<ServicesPage />} />
              <Route path="/chatbot" element={<ChatbotPage />} />
              {/* US-35: cửa hàng bán lẻ công khai, KHÔNG bọc ProtectedRoute nên Guest xem được. */}
              <Route path="/shop" element={<ShopPage />} />
              <Route path="/shop/:id" element={<ProductDetailPage />} />
              {/* US-05: hai trang con dùng chung PasswordResetFlow để giữ challenge trong bộ nhớ khi chuyển trang. */}
              <Route element={<PasswordResetFlow />}>
                <Route
                  path="/forgot-password"
                  element={<ForgotPasswordPage />}
                />
                <Route path="/reset-password" element={<ResetPasswordPage />} />
              </Route>
              {/* Trang riêng xem thông tin tài khoản của Admin/Staff (trước đây hiện ngay trên trang chính). */}
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/account"
                  element={<AccountInfoPage role="ADMIN" />}
                />
              </Route>
              <Route element={<ProtectedRoute role="STAFF" />}>
                <Route
                  path="/staff/account"
                  element={<AccountInfoPage role="STAFF" />}
                />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route path="/admin/users" element={<UsersPage />} />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/reports/memberships"
                  element={<MembershipReportsPage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/reports/cash-flow"
                  element={<CashFlowReportsPage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/reports/trainers"
                  element={<TrainerPerformancePage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route path="/admin/trainers" element={<TrainersPage />} />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/trainers/activity"
                  element={<TrainerActivityPage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="STAFF" />}>
                <Route
                  path="/staff/trainer-attendance"
                  element={<TrainerAttendancePage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/trainer-attendance"
                  element={<TrainerAttendancePage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/trainer-reviews"
                  element={<AdminTrainerReviewsPage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route path="/admin/classes" element={<AdminClassesPage />} />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route path="/admin/plans" element={<PlansPage />} />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/categories"
                  element={
                    <RetailCatalogPage key="categories" kind="categories" />
                  }
                />
                <Route
                  path="/admin/products"
                  element={<RetailCatalogPage key="products" kind="products" />}
                />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/transactions"
                  element={<TransactionsPage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="STAFF" />}>
                <Route
                  path="/staff/transactions"
                  element={<TransactionsPage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="STAFF" />}>
                <Route path="/staff/orders" element={<OrdersPage />} />
              </Route>
              <Route element={<ProtectedRoute role="STAFF" />}>
                <Route path="/staff/pos" element={<PosPage />} />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route path="/admin/pos" element={<PosPage />} />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route path="/admin/orders" element={<OrdersPage />} />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route path="/admin/returns" element={<ReturnsPage />} />
              </Route>
              <Route element={<ProtectedRoute role="STAFF" />}>
                <Route path="/staff/returns" element={<ReturnsPage />} />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route path="/admin/refunds" element={<RefundsPage />} />
              </Route>
              <Route element={<ProtectedRoute role="STAFF" />}>
                <Route path="/staff/refunds" element={<RefundsPage />} />
              </Route>
              {/* US-68 bước 9: hàng đợi đối soát VNPay Sandbox – STAFF/ADMIN (spec mục 5), mỗi vai trò một tiền tố như các trang khác. */}
              <Route element={<ProtectedRoute role="STAFF" />}>
                <Route
                  path="/staff/payment-attempts"
                  element={<ReconciliationQueuePage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/payment-attempts"
                  element={<ReconciliationQueuePage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="STAFF" />}>
                <Route
                  path="/staff/stock-receipts"
                  element={<StockReceiptsPage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/stock-receipts"
                  element={<StockReceiptsPage />}
                />
                <Route
                  path="/admin/stock-issues"
                  element={<StockIssuesPage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/stock-adjustments"
                  element={<StockAdjustmentsPage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="STAFF" />}>
                <Route path="/staff/inventory" element={<InventoryPage />} />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route path="/admin/inventory" element={<InventoryPage />} />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route path="/admin/members" element={<MembersPage />} />
              </Route>
              <Route element={<ProtectedRoute role="STAFF" />}>
                <Route path="/staff/members" element={<MembersPage />} />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/members/new"
                  element={
                    <Navigate
                      to="/admin/members"
                      replace
                      state={{ createMember: true }}
                    />
                  }
                />
              </Route>
              <Route element={<ProtectedRoute role="STAFF" />}>
                <Route
                  path="/staff/members/new"
                  element={
                    <Navigate
                      to="/staff/members"
                      replace
                      state={{ createMember: true }}
                    />
                  }
                />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/members/:id"
                  element={<MemberDetailPage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="STAFF" />}>
                <Route
                  path="/staff/members/:id"
                  element={<MemberDetailPage />}
                />
              </Route>
              {/* US-29: Staff/Admin tra cứu và hủy hỗ trợ lịch PT (server kiểm quyền ptBookings.readSupport/cancelSupport). */}
              <Route element={<ProtectedRoute role="STAFF" />}>
                <Route
                  path="/staff/pt-bookings"
                  element={<SupportPtBookingsPage />}
                />
              </Route>
              <Route element={<ProtectedRoute role="ADMIN" />}>
                <Route
                  path="/admin/pt-bookings"
                  element={<SupportPtBookingsPage />}
                />
              </Route>
              {/* Trang tài khoản của Member: mọi trang con nằm trong khung AccountLayout (menu bên trái). */}
              <Route element={<ProtectedRoute role="MEMBER" />}>
                <Route element={<AccountLayout role="MEMBER" />}>
                  {/* Thông tin tài khoản và đổi mật khẩu (US-67) chung một trang; /member/security vẫn giữ cho link cũ. */}
                  <Route
                    path="/member/profile"
                    element={
                      <div className="account-stack jk-profile-columns">
                        <ProfilePage role="MEMBER" />
                        <ChangePasswordPage embedded />
                      </div>
                    }
                  />
                  <Route
                    path="/member/security"
                    element={<ChangePasswordPage />}
                  />
                  {/* US-47: inbox thông báo của member. */}
                  <Route
                    path="/member/notifications"
                    element={<NotificationsPage />}
                  />
                  {/* US-17: gói tập, lịch sử mua và chứng từ của member (chỉ đọc). */}
                  <Route
                    path="/member/memberships"
                    element={<MyMembershipsPage />}
                  />
                  {/* US-20: member so sánh gói, xem báo giá và gửi đề nghị nâng cấp gói của mình. */}
                  <Route
                    path="/member/memberships/:id/upgrade"
                    element={<MembershipUpgradePage />}
                  />
                  {/* US-18: member tự đăng ký gói, xem hướng dẫn chờ thu và tự hủy yêu cầu đang chờ. */}
                  <Route
                    path="/member/service-registrations"
                    element={<ServiceRegistrationPage />}
                  />
                  {/* US-68 bước 9: trang kết quả sau khi VNPAY Sandbox chuyển về (chỉ đọc trạng thái backend). */}
                  <Route
                    path="/member/vnpay-result"
                    element={<VnpayResultPage />}
                  />
                  {/* US-27: lịch PT riêng và xem giờ trống của PT. */}
                  <Route
                    path="/member/pt-bookings"
                    element={<PtBookingsPage />}
                  />
                  <Route path="/member/orders" element={<MyOrdersPage />} />
                  {/* US-40: giỏ hàng của Member; vai trò khác bị ProtectedRoute chặn, không gọi API giỏ. */}
                  <Route path="/member/cart" element={<CartPage />} />
                  {/* US-41-TC18: đặt hàng từ giỏ chỉ cho MEMBER; vai trò khác thấy "Không có quyền truy cập", không gọi API đặt đơn. */}
                  <Route path="/member/checkout" element={<CheckoutPage />} />
                </Route>
              </Route>
              {/* Trang của PT: cùng khung AccountLayout với menu riêng của PT. */}
              <Route element={<ProtectedRoute role="TRAINER" />}>
                <Route element={<AccountLayout role="TRAINER" />}>
                  <Route
                    path="/trainer/profile"
                    element={
                      <div className="account-stack jk-profile-columns">
                        <ProfilePage role="TRAINER" />
                        <ChangePasswordPage embedded />
                      </div>
                    }
                  />
                  <Route
                    path="/trainer/security"
                    element={<ChangePasswordPage />}
                  />
                  {/* US-24: lịch tuần và ca nháp của PT. */}
                  <Route path="/trainer/shifts" element={<ShiftsPage />} />
                  {/* US-64 bước 4: PT xem buổi dạy và xác nhận buổi đã dạy; chỉ TRAINER. */}
                  <Route
                    path="/trainer/bookings"
                    element={<TrainerBookingsPage />}
                  />
                  {/* US-30 bước 3: PT tra cứu học viên có buổi với mình; chỉ TRAINER. */}
                  <Route path="/trainer/trainees" element={<TraineesPage />} />
                  {/* US-31 bước 3: PT xem điểm và nhận xét học viên gửi cho mình; chỉ TRAINER. */}
                  <Route
                    path="/trainer/reviews"
                    element={<TrainerReviewsPage />}
                  />
                </Route>
              </Route>
              {(Object.entries(rolePaths) as [RoleCode, string][]).map(
                ([role, path]) => (
                  <Route key={role} element={<ProtectedRoute role={role} />}>
                    <Route path={path} element={<RoleShell role={role} />} />
                  </Route>
                ),
              )}
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </PageFrame>
        </AppLayout>
        <FloatingChatbot />
      </AuthProvider>
    </BrowserRouter>
  );
}
