// Tầng giao diện: chặn trang theo đăng nhập và vai trò, khung trang theo vai trò, nút đăng xuất, trang tài khoản.
import { useEffect } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { SESSION_EXPIRED } from '../../api/client';
import { useAuth } from './AuthProvider';
import { roleNames, rolePaths } from './auth.routes';
import type { RoleCode } from './auth.types';
import { Icon } from '../../components/Icon';
import { HomePage } from '../home/HomePage';
import { TrainerDashboard } from '../home/TrainerDashboard';
import { OperationsHome } from '../home/OperationsHome';
import { OperationsBackLink } from './OperationsRecordLink';
import { localPhone } from '../../utils/phone';

// Màn hình chờ khi đang khôi phục phiên đăng nhập, có nút thử lại nếu lỗi.
export function AuthChecking() {
  const auth = useAuth();
  return (
    <section className="auth-card" aria-live="polite" aria-busy={!auth.error}>
      <h2>
        {auth.error
          ? "Chưa thể khôi phục phiên"
          : "Đang kiểm tra phiên đăng nhập…"}
      </h2>
      {auth.error && (
        <>
          <p role="alert">{auth.error}</p>
          <button type="button" onClick={() => void auth.retry()}>
            <Icon name="retry" label="Thử lại" />
          </button>
        </>
      )}
    </section>
  );
}

// Hàm đăng xuất dùng chung cho các nút: thành công thì về trang chủ.
function useLogoutAction() {
  const auth = useAuth();
  const navigate = useNavigate();
  return () =>
    auth.logout().then(
      () => navigate("/", { replace: true }),
      () => undefined,
    );
}

// Nút đăng xuất, chỉ hiện khi đã đăng nhập.
export function LogoutButton({ className }: { className?: string }) {
  const auth = useAuth();
  const logout = useLogoutAction();
  if (auth.status !== "authenticated") return null;
  return (
    <button
      type="button"
      className={className ?? "logout-button"}
      onClick={() => void logout()}
    >
      <Icon name="logout" label="Đăng xuất" showLabel />
    </button>
  );
}

// Màn hình hiện trong lúc đăng xuất, hoặc khi đăng xuất bị lỗi.
export function LogoutPending() {
  const auth = useAuth();
  const logout = useLogoutAction();
  return (
    <section className="auth-card" aria-live="polite" aria-busy={!auth.error}>
      <h2>{auth.error ? "Chưa xác nhận đăng xuất" : "Đang đăng xuất…"}</h2>
      {auth.error && (
        <>
          <p role="alert">{auth.error}</p>
          <button type="button" onClick={() => void logout()}>
            <Icon name="retry" label="Thử lại" />
          </button>
        </>
      )}
    </section>
  );
}

// Đăng nhập rồi nhưng sai vai trò. Tự đặt tiêu đề tab vì PageEffects chỉ biết tên trang gốc, không biết trang bị chặn.
function AccessDenied() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = "Không có quyền truy cập · JiKang";
  }, [pathname]);
  return (
    <section className="auth-card">
      <h2>Không có quyền truy cập</h2>
      <p role="alert">Tài khoản của bạn không có quyền truy cập trang này.</p>
    </section>
  );
}

// Chặn trang theo vai trò: chưa đăng nhập hoặc sai vai trò thì không cho vào.
export function ProtectedRoute({ role }: { role: RoleCode }) {
  const auth = useAuth();
  const location = useLocation();
  if (auth.status === "checking") return <AuthChecking />;
  if (auth.status === "loggingOut") return <LogoutPending />;
  const returnTo = encodeURIComponent(
    location.pathname + location.search + location.hash,
  );
  // US-42-TC11: phiên hết hiệu lực giữa chừng → báo lý do và vẫn quay lại đúng trang sau khi đăng nhập.
  if (!auth.user && auth.loginReason === SESSION_EXPIRED)
    return (
      <Navigate
        to={`/login?reason=${SESSION_EXPIRED}&returnTo=${returnTo}`}
        replace
      />
    );
  if (!auth.user && auth.loginReason)
    return <Navigate to={`/login?reason=${auth.loginReason}`} replace />;
  if (!auth.user)
    return <Navigate to={`/login?returnTo=${returnTo}`} replace />;
  if (auth.user.roleCode !== role) return <AccessDenied />;
  return (
    <>
      {(role === "ADMIN" || role === "STAFF") && <OperationsBackLink />}
      <Outlet />
    </>
  );
}

// Quyết định hiện gì ở đường dẫn "/" theo trạng thái đăng nhập.
export function HomeRedirect() {
  const auth = useAuth();
  if (auth.status === "checking") return <AuthChecking />;
  if (auth.status === "loggingOut") return <LogoutPending />;
  // Trang chủ công khai: Guest và người đã đăng nhập đều xem được (báo cáo: đăng xuất "chuyển về trang chủ (chế độ Guest)").
  // Đã đăng nhập thì các chức năng của vai trò nằm ở menu bên trái (AppLayout).
  return <HomePage />;
}

// Trang đầu tiên của từng vai trò sau khi đăng nhập.
export function RoleShell({ role }: { role: RoleCode }) {
  const { user } = useAuth();
  if (user && (role === "ADMIN" || role === "STAFF")) {
    return (
      <>
        <p className="sr-only" role="status">
          Đăng nhập thành công.
        </p>
        <OperationsHome role={role} name={user.fullName} />
      </>
    );
  }
  if (role === "MEMBER")
    return (
      <>
        <p className="sr-only" role="status">
          Đăng nhập thành công.
        </p>
        <HomePage />
      </>
    );
  if (role === "TRAINER" && user)
    return (
      <>
        <p className="sr-only" role="status">
          Đăng nhập thành công.
        </p>
        <TrainerDashboard
          key={user.id}
          name={user.fullName.trim().split(/\s+/).slice(-2).join(" ")}
        />
      </>
    );
  // Đăng nhập xong vào thẳng trang chủ; phía trên chỉ có một dòng chào. Các chức năng nằm ở menu bên trái (AppLayout).
  return (
    <div className="role-home">
      <div className="welcome-bar">
        <p role="status">Đăng nhập thành công.</p>
        <p>
          Xin chào, <strong>{user?.fullName}</strong>.
        </p>
      </div>
      <HomePage />
    </div>
  );
}

// Trang riêng hiện thông tin tài khoản đang đăng nhập (Admin/Staff), lấy từ phiên đăng nhập nên không gọi API.
export function AccountInfoPage({ role }: { role: RoleCode }) {
  const { user } = useAuth();
  const initials = user?.fullName
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((part) => part.charAt(0))
    .join("")
    .toUpperCase();
  return (
    <section
      className="gm-panel gm-account-profile"
      aria-label="Thông tin tài khoản"
    >
      <header>
        <span className="gm-avatar" aria-hidden="true">
          {initials}
        </span>
        <div>
          <h2>{user?.fullName}</h2>
          <p>{roleNames[role]}</p>
        </div>
        <span className="gm-chip" data-state="CURRENT">
          Đang hoạt động
        </span>
      </header>
      <dl className="gm-profile-facts">
        <div>
          <dt>Họ tên</dt>
          <dd>{user?.fullName}</dd>
        </div>
        <div>
          <dt>Điện thoại</dt>
          <dd>{user && localPhone(user.phone)}</dd>
        </div>
        <div>
          <dt>Email</dt>
          <dd>{user?.email || "Chưa cập nhật"}</dd>
        </div>
        <div>
          <dt>Vai trò</dt>
          <dd>{roleNames[role]}</dd>
        </div>
      </dl>
    </section>
  );
}
