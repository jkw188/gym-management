// Khung trang theo phiên đăng nhập. ProtectedRoute và API kiểm tra quyền truy cập.
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthProvider';
import { LogoutButton } from './AuthRoutes';
import { roleNames, rolePaths } from './auth.routes';
import type { AuthUser, RoleCode } from './auth.types';
import { Icon } from '../../components/Icon';
import { operationsNavigation, type OperationsItem, type OperationsRole } from './operations.routes';
import { landingSections } from '../home/HomePage';
import { cartApi, CART_UPDATED } from '../cart/cart.api';
import { NotificationBell } from '../notifications/NotificationBell';
import './operations.css';
import './workspaces.css';

// Menu trái của Member và PT: danh sách phẳng, không icon, đúng thứ tự DESIGN.md mục 5
// (giao diện sáng riêng, KHÔNG dùng khung tối của Admin/Staff).
const MENUS: Record<Exclude<RoleCode, OperationsRole>, { to: string; label: string }[]> = {
  MEMBER: [
    // US-17: gói tập, lịch sử mua và chứng từ. US-18: tự đăng ký mua gói. US-27: lịch PT và giờ trống của PT.
    { to: "/member/memberships", label: "Gói tập của tôi" },
    { to: "/member/service-registrations", label: "Đăng ký gói tập" },
    { to: "/chatbot", label: "Tư vấn gói tập" },
    { to: "/member/pt-bookings", label: "Lịch PT của tôi" },
    { to: "/member/cart", label: "Giỏ hàng của tôi" },
    { to: "/member/orders", label: "Đơn hàng của tôi" },
    { to: "/member/notifications", label: "Hộp thư thông báo" },
    // US-67: hồ sơ (kèm đổi mật khẩu) và trang đổi mật khẩu riêng – hai route có sẵn trong App.tsx.
    { to: "/member/profile", label: "Hồ sơ" },
    { to: "/member/security", label: "Bảo mật" },
  ],
  TRAINER: [
    // US-64: buổi dạy. US-24: ca làm việc. US-30: học viên. US-31: đánh giá của học viên.
    { to: "/trainer/shifts", label: "Ca làm việc" },
    { to: "/trainer/bookings", label: "Buổi dạy của tôi" },
    { to: "/trainer/trainees", label: "Học viên của tôi" },
    { to: "/trainer/reviews", label: "Đánh giá của học viên" },
    { to: "/trainer/profile", label: "Hồ sơ" },
    { to: "/trainer/security", label: "Bảo mật" },
  ],
};

// Bấm avatar mở menu tài khoản: hồ sơ, đổi mật khẩu, đăng xuất (Hội viên và PT).
function AccountMenu({ home }: { home: string }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const onAccountPage = pathname === home + "/profile" || pathname === home + "/security";

  // Chuyển trang, bấm ra ngoài hoặc bấm Esc thì đóng menu.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);
  useEffect(() => {
    // Menu đang đóng thì không cần nghe chuột và phím.
    if (!open) return;
    function onMouseDown(event: MouseEvent) {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    // Đóng menu thì gỡ bộ nghe, để không bị nghe chồng nhiều lần.
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="jk-account-menu" ref={wrapper}>
      <button
        type="button"
        className="jk-account-toggle"
        aria-label="Tài khoản"
        aria-expanded={open}
        aria-current={onAccountPage ? "page" : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <img src="/images/jikang-account.webp" alt="" />
      </button>
      {open && (
        <div className="jk-account-panel">
          <Link to={home + "/profile"} onClick={() => setOpen(false)}>
            Hồ sơ
          </Link>
          <Link to={home + "/security"} onClick={() => setOpen(false)}>
            Đổi mật khẩu
          </Link>
          <LogoutButton className="secondary" />
        </div>
      )}
    </div>
  );
}

// Cụm nút của hội viên trên thanh đầu trang, có số sản phẩm trong giỏ.
function MemberLandingActions({ accountId, loadCartCount = true }: { accountId: string; loadCartCount?: boolean }) {
  const { pathname } = useLocation();
  const [quantity, setQuantity] = useState(0);
  useEffect(() => {
    // Nơi khác vừa đổi giỏ thì phát sự kiện kèm số lượng; ở đây chỉ nhận số đó.
    function updateCart(event: Event) {
      const detail = (event as CustomEvent<number>).detail;
      if (typeof detail === "number") setQuantity(detail);
    }
    window.addEventListener(CART_UPDATED, updateCart);
    // Trang giỏ và trang đặt hàng đã tự tải giỏ, nên ở đây không tải lần nữa.
    if (!loadCartCount || pathname === "/member/cart" || pathname === "/member/checkout") {
      return () => window.removeEventListener(CART_UPDATED, updateCart);
    }
    let request: AbortController | undefined;
    // Tải giỏ để lấy số lượng. Lỗi thì bỏ qua, vì đây chỉ là con số trên biểu tượng.
    function loadCart() {
      request?.abort();
      request = new AbortController();
      void cartApi.get(request.signal).catch(() => undefined);
    }
    loadCart();
    // Quay lại tab thì tải lại, phòng khi giỏ đã đổi ở tab khác.
    window.addEventListener("focus", loadCart);
    return () => {
      request?.abort();
      window.removeEventListener("focus", loadCart);
      window.removeEventListener(CART_UPDATED, updateCart);
    };
  }, [accountId, pathname, loadCartCount]);
  return (
    <div className="jk-member-quick">
      <NotificationBell iconSrc="/images/jikang-bell.webp" />
      <Link
        to="/member/cart"
        aria-current={pathname === "/member/cart" || pathname === "/member/checkout" ? "page" : undefined}
        aria-label={quantity ? "Giỏ hàng, " + quantity + " sản phẩm" : "Giỏ hàng"}
      >
        <img src="/images/jikang-cart.webp" alt="" />
        {quantity > 0 && (
          <span className="jk-cart-count" aria-hidden="true">
            {quantity}
          </span>
        )}
      </Link>
      <AccountMenu home="/member" />
    </div>
  );
}

// Khung trang công khai (đầu trang, menu), dùng cho khách và hội viên.
function PublicLayout({ children, member }: { children: ReactNode; member?: AuthUser }) {
  const { pathname, hash, key } = useLocation();
  const { status } = useAuth();
  const home = member ? "/member" : "/";
  const onHome = pathname === home || pathname === "/";
  const isRecovery = pathname === "/forgot-password" || pathname === "/reset-password";
  const shell = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(false);

  // Đo chiều cao thanh đầu trang và đưa cho CSS, để phần nội dung không bị che.
  useLayoutEffect(() => {
    const header = toolbar.current;
    if (!header || !onHome) return;
    const update = () => shell.current?.style.setProperty("--jk-header-height", header.offsetHeight + "px");
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(update) : undefined;
    if (header.offsetHeight) update();
    observer?.observe(header);
    return () => observer?.disconnect();
  }, [onHome]);

  // Cuộn xuống quá 24px thì đổi kiểu thanh đầu trang.
  useEffect(() => {
    if (!onHome) return;
    const update = () => setScrolled(window.scrollY > 24);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [onHome]);

  // Địa chỉ có #tên-mục thì cuộn tới mục đó sau khi trang đã vẽ xong.
  useEffect(() => {
    if (!onHome || !hash) return;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [onHome, hash, key, status]);

  return (
    <div className={onHome ? "jk-public jk-public--home" : isRecovery ? "jk-public jk-public--recovery" : "jk-public"} ref={shell}>
      <header className="site-header jk-public-header" data-scrolled={scrolled} ref={toolbar}>
        <div className="site-header-inner">
          <Link to={home} className="jk-wordmark" aria-label="JiKang – Trang chủ">
            Ji<span>Kang</span>
          </Link>
          <nav aria-label="Điều hướng chính">
            {[{ id: "home-top", label: "Trang chủ" }, ...landingSections].map(({ id, label }) => (
              <Link key={id} to={home + "#" + id} aria-current={onHome && hash === "#" + id ? "location" : undefined}>
                {label}
              </Link>
            ))}
          </nav>
          {member ? (
            <MemberLandingActions key={member.id} accountId={member.id} loadCartCount={onHome} />
          ) : (
            <Link to="/login" className="jk-button">
              Đăng nhập <span aria-hidden="true">↗</span>
            </Link>
          )}
        </div>
      </header>
      <main>{children}</main>
      <footer className="jk-footer">
        <div className="jk-footer-grid">
          <section>
            <Link to={home} className="jk-wordmark">
              Ji<span>Kang</span>
            </Link>
            <span>Gói Gym, huấn luyện cá nhân và lớp tập nhóm.</span>
          </section>
          <section>
            <h2>Khám phá</h2>
            {landingSections.map(({ id, label }) => (
              <Link key={id} to={home + "#" + id}>
                {label}
              </Link>
            ))}
          </section>
          <section>
            <h2>Tài khoản</h2>
            {member ? (
              <>
                <Link to="/member/profile">Hồ sơ cá nhân</Link>
                <Link to="/member/pt-bookings" aria-label="Lịch PT của tôi">
                  Lịch PT
                </Link>
                <LogoutButton className="jk-footer-logout" />
              </>
            ) : (
              <>
                <Link to="/login">Đăng nhập</Link>
                <Link to="/register">Đăng ký hội viên</Link>
              </>
            )}
          </section>
          <section>
            <h2>Giờ mở cửa</h2>
            <p>05:30 – 22:00</p>
            <Link to={home + "#home-shop"}>Nhận sản phẩm tại quầy</Link>
          </section>
        </div>
        <div className="jk-footer-bottom">
          <span>© JiKang</span>
          <Link to={home + "#home-top"}>Về đầu trang ↑</Link>
        </div>
      </footer>
    </div>
  );
}

// Bỏ dấu và viết thường, để gõ "bao cao" vẫn tìm ra "Báo cáo".
const normalizePageName = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/đ/g, "d")
    .trim();

// Bỏ dấu / ở cuối và viết thường, để so sánh đường dẫn cho đúng.
const normalizePath = (pathname: string) => pathname.toLowerCase().replace(/\/+$/, "") || "/";
// Đường dẫn là chính trang đó hoặc là trang con của nó.
const matchesPage = (pathname: string, to: string) => pathname === to || pathname.startsWith(`${to}/`);

// Chọn khung trang phù hợp: đăng nhập, công khai, hội viên, PT hay Admin/Nhân viên.
export function AppLayout({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  // Chưa đăng nhập: trang đăng nhập/đăng ký có khung riêng, còn lại dùng khung công khai.
  if (!user && (pathname === "/login" || pathname === "/register")) return <main className="jk-auth-page">{children}</main>;
  if (!user) return <PublicLayout>{children}</PublicLayout>;

  const role = user.roleCode;
  const path = normalizePath(pathname);
  // Admin và Nhân viên luôn dùng khung vận hành; PT luôn dùng khung làm việc riêng.
  if (role === "ADMIN" || role === "STAFF")
    return (
      <OperationsLayout user={user} role={role}>
        {children}
      </OperationsLayout>
    );
  if (role === "TRAINER")
    return (
      <RoleWorkspace user={user} role={role}>
        {children}
      </RoleWorkspace>
    );
  // Hội viên: trang con /member/... dùng khung làm việc; trang chủ, trang công khai khác và đường dẫn lạ (404) dùng khung công khai.
  // Cửa hàng cũng dùng khung làm việc để hội viên không bị mất menu khi đi mua hàng.
  if (path.startsWith("/member/") || matchesPage(path, "/shop"))
    return (
      <RoleWorkspace user={user} role={role}>
        {children}
      </RoleWorkspace>
    );
  return <PublicLayout member={user}>{children}</PublicLayout>;
}

// Tên ngắn của các tab, vì thanh tab hẹp.
const workspaceLabels: Partial<Record<string, string>> = {
  "/member/memberships": "Gói tập",
  "/member/service-registrations": "Đăng ký gói",
  "/member/pt-bookings": "Lịch PT",
  "/member/orders": "Đơn hàng",
  "/trainer/bookings": "Buổi dạy",
  "/trainer/shifts": "Ca làm",
  "/trainer/trainees": "Học viên",
  "/trainer/reviews": "Đánh giá",
};

// Khung trang làm việc của PT và hội viên.
function RoleWorkspace({ children, user, role }: { children: ReactNode; user: AuthUser; role: "TRAINER" | "MEMBER" }) {
  const { pathname } = useLocation();
  const toolbar = useRef<HTMLElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  const home = rolePaths[role];
  const profile = home + "/profile";
  const onProfile = pathname === profile || pathname === home + "/security";

  // Đặt vạch đánh dấu ngay dưới tab đang mở.
  useLayoutEffect(() => {
    const nav = toolbar.current;
    const marker = indicator.current;
    if (!nav || !marker) return;
    const active = nav.querySelector<HTMLAnchorElement>('[aria-current="page"]');
    // Trang hiện tại không có trên thanh tab thì ẩn vạch.
    if (!active) {
      marker.hidden = true;
      return;
    }
    // Đo vị trí và độ rộng của tab rồi dời vạch tới đó.
    function place() {
      if (!active || !nav || !marker) return;
      const rect = active.getBoundingClientRect();
      const track = nav.getBoundingClientRect();
      marker.hidden = false;
      marker.style.transform = "translateX(" + (rect.left - track.left + nav.scrollLeft) + "px)";
      marker.style.width = rect.width + "px";
    }
    place();
    // Tab đang mở bị khuất thì cuộn thanh tab cho thấy.
    const tabBounds = active.getBoundingClientRect();
    const trackBounds = nav.getBoundingClientRect();
    if (tabBounds.left < trackBounds.left) nav.scrollLeft += tabBounds.left - trackBounds.left;
    else if (tabBounds.right > trackBounds.right) nav.scrollLeft += tabBounds.right - trackBounds.right;
    // Màn hình đổi kích thước thì đo lại.
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(place) : undefined;
    observer?.observe(nav);
    observer?.observe(active);
    return () => observer?.disconnect();
  }, [pathname]);

  return (
    <div className="jk-workspace">
      <header className="jk-workspace-toolbar">
        <Link to={home} className="jk-wordmark" aria-label="JiKang – Trang chủ">
          Ji<span>Kang</span>
        </Link>
        <div className="jk-workspace-controls">
          <nav className="jk-workspace-tabs" aria-label="Menu chức năng" ref={toolbar}>
            <span ref={indicator} className="jk-workspace-highlight" aria-hidden="true" hidden />
            {MENUS[role]
              .filter((item) => workspaceLabels[item.to])
              .map((item) => (
                <NavLink key={item.to} to={item.to} aria-label={item.label}>
                  {workspaceLabels[item.to]}
                </NavLink>
              ))}
          </nav>
          {/* Trang cửa hàng không tự tải giỏ (US-35-TC11); số trên giỏ cập nhật khi thêm hàng. */}
          {role === "MEMBER" ? (
            <MemberLandingActions key={user.id} accountId={user.id} loadCartCount={!matchesPage(pathname, "/shop")} />
          ) : (
            <div className="jk-member-quick">
              <AccountMenu home={home} />
            </div>
          )}
        </div>
      </header>
      <main className="jk-workspace-main">
        {children}
        {onProfile && <LogoutButton className="secondary jk-workspace-logout" />}
      </main>
    </div>
  );
}

// Khung trang làm việc của Admin và Nhân viên, có menu theo vai trò.
function OperationsLayout({ children, user, role }: { children: ReactNode; user: AuthUser; role: OperationsRole }) {
  const location = useLocation();
  const navigate = useNavigate();
  const home = rolePaths[role];
  const { pinned, groups, account } = operationsNavigation(role, home);
  const pages = [...pinned, ...groups.flatMap((group) => group.items), account];
  const currentPath = normalizePath(location.pathname);
  // Mục menu đang mở: ưu tiên đúng đường dẫn, không có thì lấy mục cha khớp dài nhất.
  const active =
    pages.find((item) => item.to === currentPath) ??
    pages.filter((item) => item.to !== home && matchesPage(currentPath, item.to)).sort((first, second) => second.to.length - first.to.length)[0];
  const nameParts = user.fullName.trim().split(/\s+/);
  // Chữ cái đầu của họ và tên, dùng làm ảnh đại diện.
  const initials =
    (nameParts.length > 1 ? [nameParts[0], nameParts[nameParts.length - 1]] : nameParts)
      .map((part) => part.charAt(0))
      .join("")
      .toUpperCase() || "?";
  const search = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const accountMenu = useRef<HTMLDetailsElement>(null);
  const main = useRef<HTMLElement>(null);
  const [query, setQuery] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const keyword = normalizePageName(query);
  const terms = keyword.split(/\s+/);
  // Tìm trang theo tên: phải chứa mọi từ đã gõ, lấy tối đa 3 kết quả.
  const matches = keyword
    ? pages
        .filter((item) => {
          const label = normalizePageName(`${item.label} ${item.keywords ?? ""}`);
          return terms.every((term) => label.includes(term));
        })
        .slice(0, 3)
    : [];

  // Sang trang khác thì đóng ô tìm, menu và cuộn về đầu trang.
  useLayoutEffect(() => {
    setSearchOpen(false);
    setQuery("");
    if (drawer.current?.open) drawer.current.close();
    accountMenu.current?.removeAttribute("open");
    main.current?.scrollTo?.(0, 0);
  }, [location.pathname]);

  // Mở rộng màn hình lên cỡ máy tính thì đóng menu trượt của điện thoại.
  useEffect(() => {
    const mobile = window.matchMedia?.("(max-width: 900px)");
    const closeOnDesktop = (event: MediaQueryListEvent) => {
      if (!event.matches) drawer.current?.close();
    };
    mobile?.addEventListener("change", closeOnDesktop);
    return () => mobile?.removeEventListener("change", closeOnDesktop);
  }, []);

  // Ctrl+F (hoặc Cmd+F) đưa con trỏ vào ô tìm trang, trừ khi đang mở hộp thoại.
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.key.toLowerCase() !== "f" || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      search.current?.focus();
      search.current?.select();
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  // Mở menu trượt trên điện thoại.
  function openNavigation() {
    drawer.current?.showModal();
    drawer.current?.querySelector("button")?.focus();
    setDrawerOpen(true);
  }

  // Vẽ một mục menu.
  function navItem(item: OperationsItem) {
    return (
      <Link
        className="gm-nav-link"
        key={item.to}
        to={item.to}
        aria-current={item.to === active?.to ? "page" : undefined}
        onClick={() => {
          if (drawer.current?.open) drawer.current.close();
        }}
      >
        <span className="gm-nav-icon">
          <Icon name={item.icon} />
        </span>
        <span className="gm-nav-label">{item.label}</span>
      </Link>
    );
  }
  // Vẽ toàn bộ menu theo nhóm; dùng chung cho cột trái và menu trượt.
  function navigation() {
    return (
      <nav key={currentPath} aria-label="Menu chức năng">
        <div className="gm-nav-primary">{pinned.map(navItem)}</div>
        {groups.map((group) => (
          <details className="gm-nav-group" key={group.label} open={group.items.some((item) => item.to === active?.to)}>
            <summary>
              {group.label}
              <Icon name="down" />
            </summary>
            <div className="gm-nav-children">{group.items.map(navItem)}</div>
          </details>
        ))}
      </nav>
    );
  }
  // Vẽ logo ở đầu menu.
  function brand() {
    return (
      <Link
        className="gm-brand"
        to={home}
        aria-label="JiKang – Trang chủ"
        onClick={() => {
          if (drawer.current?.open) drawer.current.close();
        }}
      >
        <span className="gm-brand-icon">
          <span className="gm-brand-mark">
            <Icon name="weights" />
          </span>
        </span>
        <span className="gm-brand-copy">
          <span className="jk-wordmark">
            Ji<span>Kang</span>
          </span>
          <small>Quản lý phòng tập</small>
        </span>
      </Link>
    );
  }
  return (
    <div className="gm-shell">
      <aside className="gm-sidebar">
        {brand()}
        {navigation()}
      </aside>
      <header className="gm-toolbar">
        <div className="gm-toolbar-start">
          <button
            className="gm-drawer-toggle secondary"
            type="button"
            aria-haspopup="dialog"
            aria-controls="gm-navigation"
            aria-expanded={drawerOpen}
            onClick={openNavigation}
          >
            <Icon name="menu" label="Mở menu" />
          </button>
          <form
            className="gm-inline-search"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              if (matches[0]) {
                setSearchOpen(false);
                navigate(matches[0].to);
              }
            }}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false);
            }}
          >
            <label className="gm-inline-search-field">
              <Icon name="search" />
              <input
                type="search"
                ref={search}
                aria-label="Tìm trang"
                placeholder="Tìm trang…"
                autoComplete="off"
                value={query}
                onFocus={() => setSearchOpen(true)}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setSearchOpen(true);
                }}
                aria-expanded={searchOpen && Boolean(keyword)}
                aria-controls={searchOpen && keyword ? "gm-inline-results" : undefined}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setSearchOpen(false);
                }}
              />
              <kbd>Ctrl F</kbd>
            </label>
            {searchOpen && keyword && (
              <div id="gm-inline-results" className="gm-inline-results" aria-label="Trang phù hợp">
                {matches.map((item) => (
                  <Link key={item.to} to={item.to} onClick={() => setSearchOpen(false)}>
                    <Icon name={item.icon} />
                    {item.label}
                    <Icon name="next" />
                  </Link>
                ))}
                {!matches.length && <p role="status">Không tìm thấy trang phù hợp.</p>}
              </div>
            )}
          </form>
          <span className="gm-toolbar-route">{active?.label}</span>
        </div>
        <details
          className="gm-account"
          ref={accountMenu}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && event.currentTarget.open) {
              event.currentTarget.open = false;
              event.currentTarget.querySelector("summary")?.focus();
            }
          }}
        >
          <summary aria-label={`Tài khoản ${user.fullName}, ${roleNames[role]}`}>
            <span className="gm-avatar" data-role={role} aria-hidden="true">
              {initials}
            </span>
            <span className="gm-account-name">
              <strong>{user.fullName}</strong>
              <small>{roleNames[role]}</small>
            </span>
            <Icon name="down" />
          </summary>
          <div className="gm-account-actions">
            <Link to={account.to} onClick={() => accountMenu.current?.removeAttribute("open")}>
              <Icon name={account.icon} />
              {account.label}
            </Link>
            <LogoutButton className="secondary" />
          </div>
        </details>
      </header>
      <main className="gm-main" ref={main} data-module={currentPath !== home || undefined}>
        {children}
      </main>
      <dialog
        className="gm-dialog gm-drawer"
        id="gm-navigation"
        aria-label="Điều hướng"
        ref={drawer}
        onClose={(event) => setDrawerOpen(event.currentTarget.open)}
        onClick={(event) => {
          if (event.target === event.currentTarget) drawer.current?.close();
        }}
      >
        <div className="gm-drawer-body">
          <div className="gm-dialog-head">
            {brand()}
            <button type="button" className="secondary" onClick={() => drawer.current?.close()}>
              <Icon name="close" label="Đóng menu" />
            </button>
          </div>
          {navigation()}
        </div>
      </dialog>
    </div>
  );
}
