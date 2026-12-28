// Tầng giao diện – trang: đường dẫn không tồn tại (404), có nút về đúng trang chủ của người đang xem.
// Khung quanh trang (menu, chân trang) do AppLayout chọn theo vai trò.
import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../features/auth/AuthProvider';
import { rolePaths } from '../features/auth/auth.routes';

// Trang báo không tìm thấy đường dẫn (404).
export function NotFoundPage() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  // PageEffects không biết đường dẫn nào là 404 nên trang này tự đặt tiêu đề tab.
  useEffect(() => {
    document.title = "Không tìm thấy trang · JiKang";
  }, [pathname]);
  return (
    <section
      className="auth-card jk-not-found"
      aria-labelledby="not-found-title"
    >
      <h1 id="not-found-title">Không tìm thấy trang</h1>
      <p>Đường dẫn này không tồn tại hoặc đã được chuyển đi nơi khác.</p>
      <Link className="jk-button" to={user ? rolePaths[user.roleCode] : "/"}>
        Về trang chủ <span aria-hidden="true">↗</span>
      </Link>
    </section>
  );
}
