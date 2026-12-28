// Tầng giao diện: khung chung (ảnh và bố cục) cho các trang đăng nhập, đăng ký, quên mật khẩu.
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { Link, NavLink, useLocation, useOutlet } from 'react-router-dom';

// Khung chung của trang đăng nhập và đăng ký, có hiệu ứng khi chuyển qua lại giữa hai trang.
export function AuthScreen() {
  const { pathname } = useLocation();
  const outlet = useOutlet();
  const mode = pathname === "/register" ? "register" : "login";
  const last = useRef({ mode, outlet });
  const [outgoing, setOutgoing] = useState<{
    mode: string;
    outlet: ReactElement | null;
  }>();
  useLayoutEffect(() => {
    if (last.current.mode !== mode) setOutgoing(last.current);
    last.current = { mode, outlet };
  }, [mode, outlet]);
  useEffect(() => {
    if (!outgoing) return;
    const timer = window.setTimeout(() => setOutgoing(undefined), 910);
    return () => window.clearTimeout(timer);
  }, [outgoing]);

  return (
    <div className="jk-auth-background">
      <section
        className="jk-auth-surface"
        data-mode={mode}
        aria-label="Tài khoản JiKang"
      >
        <figure className="jk-auth-photo">
          <img src="/images/jikang-auth.webp" alt="" fetchPriority="high" />
          <figcaption>
            Tập theo nhịp của bạn.<span>Cùng JiKang.</span>
          </figcaption>
        </figure>
        {outgoing && (
          <div
            className="jk-auth-side jk-auth-outgoing"
            data-side={outgoing.mode}
            aria-hidden="true"
            inert
          >
            <div className="jk-auth-form">{outgoing.outlet}</div>
          </div>
        )}
        <div
          className={"jk-auth-side" + (outgoing ? " jk-auth-incoming" : "")}
          data-side={mode}
        >
          <div className="jk-auth-toolbar">
            <Link
              to="/"
              className="jk-wordmark"
              aria-label="JiKang – Trang chủ"
            >
              Ji<span>Kang</span>
            </Link>
            <Link to="/" className="jk-auth-home">
              Về trang chủ
            </Link>
          </div>
          <nav className="jk-auth-modes" aria-label="Đăng nhập hoặc đăng ký">
            <NavLink to="/login">Đăng nhập</NavLink>
            <NavLink to="/register">Đăng ký</NavLink>
          </nav>
          <div className="jk-auth-form">{outlet}</div>
        </div>
      </section>
    </div>
  );
}
