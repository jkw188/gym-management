// Khung trang theo phiên đăng nhập. ProtectedRoute và API kiểm tra quyền truy cập.
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "./AuthProvider";
import { HeaderAccount, LogoutButton } from "./AuthRoutes";
import { roleNames, rolePaths } from "./auth.routes";
import type { AuthUser, RoleCode } from "./auth.types";
import { Icon, IconSvg, type IconName } from "../../components/Icon";
import {
  operationsNavigation,
  publicPages,
  type OperationsItem,
  type OperationsRole,
} from "./operations.routes";
import { landingSections } from "../home/HomePage";
import { cartApi, CART_UPDATED } from "../cart/cart.api";
import { NotificationBell } from "../notifications/NotificationBell";
import "./operations.css";
import "./workspaces.css";

interface MenuItem {
  to: string;
  label: string;
  icon: IconName;
}
interface MenuGroup {
  title: string;
  items: MenuItem[];
}

// Menu trái của Member và PT: danh sách phẳng, không icon, đúng thứ tự DESIGN.md mục 5
// (giao diện sáng riêng, KHÔNG dùng khung tối của Admin/Staff).
const MENUS: Record<
  Exclude<RoleCode, OperationsRole>,
  { to: string; label: string }[]
> = {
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

// Logo dùng chung cho thanh công khai và thanh bên.
function Brand() {
  return (
    <Link to="/" className="brand">
      <span className="brand-mark" aria-hidden="true">
        <IconSvg name="dumbbell" size={20} />
      </span>
      <span className="brand-text">
        <strong>Gym Management</strong>
        <small>Quản lý phòng tập</small>
      </span>
    </Link>
  );
}

function MemberLandingActions({
  accountId,
  loadCartCount = true,
}: {
  accountId: string;
  loadCartCount?: boolean;
}) {
  const { pathname } = useLocation();
  const [quantity, setQuantity] = useState(0);
  useEffect(() => {
    function updateCart(event: Event) {
      const detail = (event as CustomEvent<number>).detail;
      if (typeof detail === "number") setQuantity(detail);
    }
    window.addEventListener(CART_UPDATED, updateCart);
    if (
      !loadCartCount ||
      pathname === "/member/cart" ||
      pathname === "/member/checkout"
    ) {
      return () => window.removeEventListener(CART_UPDATED, updateCart);
    }
    let request: AbortController | undefined;
    function loadCart() {
      request?.abort();
      request = new AbortController();
      void cartApi.get(request.signal).catch(() => undefined);
    }
    loadCart();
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
        aria-current={
          pathname === "/member/cart" || pathname === "/member/checkout"
            ? "page"
            : undefined
        }
        aria-label={
          quantity ? "Giỏ hàng, " + quantity + " sản phẩm" : "Giỏ hàng"
        }
      >
        <img src="/images/jikang-cart.webp" alt="" />
        {quantity > 0 && (
          <span className="jk-cart-count" aria-hidden="true">
            {quantity}
          </span>
        )}
      </Link>
      <Link
        to="/member/profile"
        aria-current={
          pathname === "/member/profile" || pathname === "/member/security"
            ? "page"
            : undefined
        }
        aria-label="Hồ sơ"
      >
        <img src="/images/jikang-account.webp" alt="" />
      </Link>
    </div>
  );
}

function PublicLayout({
  children,
  member,
}: {
  children: ReactNode;
  member?: AuthUser;
}) {
  const { pathname, hash, key } = useLocation();
  const { status } = useAuth();
  const home = member ? "/member" : "/";
  const onHome = pathname === home || pathname === "/";
  const isRecovery =
    pathname === "/forgot-password" || pathname === "/reset-password";
  const shell = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(false);

  useLayoutEffect(() => {
    const header = toolbar.current;
    if (!header || !onHome) return;
    const update = () =>
      shell.current?.style.setProperty(
        "--jk-header-height",
        header.offsetHeight + "px",
      );
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(update)
        : undefined;
    if (header.offsetHeight) update();
    observer?.observe(header);
    return () => observer?.disconnect();
  }, [onHome]);

  useEffect(() => {
    if (!onHome) return;
    const update = () => setScrolled(window.scrollY > 24);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [onHome]);

  useEffect(() => {
    if (!onHome || !hash) return;
    const frame = window.requestAnimationFrame(() => {
      document
        .getElementById(hash.slice(1))
        ?.scrollIntoView?.({ block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [onHome, hash, key, status]);

  return (
    <div
      className={
        onHome
          ? "jk-public jk-public--home"
          : isRecovery
            ? "jk-public jk-public--recovery"
            : "jk-public"
      }
      ref={shell}
    >
      <header
        className="site-header jk-public-header"
        data-scrolled={scrolled}
        ref={toolbar}
      >
        <div className="site-header-inner">
          <Link
            to={home}
            className="jk-wordmark"
            aria-label="JiKang – Trang chủ"
          >
            Ji<span>Kang</span>
          </Link>
          <nav aria-label="Điều hướng chính">
            {[{ id: "home-top", label: "Trang chủ" }, ...landingSections].map(
              ({ id, label }) => (
                <Link
                  key={id}
                  to={home + "#" + id}
                  aria-current={
                    onHome && hash === "#" + id ? "location" : undefined
                  }
                >
                  {label}
                </Link>
              ),
            )}
          </nav>
          {member ? (
            <MemberLandingActions
              key={member.id}
              accountId={member.id}
              loadCartCount={onHome}
            />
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

// Chân trang nền navy (DESIGN.md mục 6): tên, giờ mở cửa, 4 link, bản quyền. Dùng cho Guest, Member, PT.
function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <div>
          <p className="site-footer-name" translate="no">
            Gym Management
          </p>
          <p>Mở cửa mỗi ngày 5:30 – 22:00</p>
        </div>
        <nav aria-label="Liên kết chân trang">
          <Link to="/classes">Lịch lớp</Link>
          <Link to="/services">Gói dịch vụ</Link>
          <Link to="/shop">Cửa hàng</Link>
          <Link to="/health">Kiểm tra nền tảng</Link>
        </nav>
        <p className="site-footer-copy">© 2026 Gym Management – Nhóm 02</p>
      </div>
    </footer>
  );
}

// Thanh bên: logo + các nhóm menu. Bấm tên nhóm để thu gọn / mở lại nhóm đó.
function Sidebar({
  groups,
  open,
  onNavigate,
}: {
  groups: MenuGroup[];
  open: boolean;
  onNavigate: () => void;
}) {
  // Tên các nhóm đang thu gọn. Mặc định mở hết.
  const [collapsed, setCollapsed] = useState<string[]>([]);
  function toggle(title: string) {
    setCollapsed((current) =>
      current.includes(title)
        ? current.filter((item) => item !== title)
        : [...current, title],
    );
  }
  return (
    <aside className={open ? "app-sidebar open" : "app-sidebar"}>
      <Brand />
      {/* NavLink "end" để /staff/members không sáng khi đang ở /staff/members/new. */}
      <nav aria-label="Menu chức năng">
        {groups.map((group) => {
          const isOpen = !collapsed.includes(group.title);
          return (
            <div key={group.title} className="nav-group">
              <button
                type="button"
                className="nav-group-title"
                aria-expanded={isOpen}
                onClick={() => toggle(group.title)}
              >
                {group.title}
                <IconSvg name="down" size={14} />
              </button>
              {isOpen &&
                group.items.map((item) => (
                  <NavLink key={item.to} to={item.to} end onClick={onNavigate}>
                    <IconSvg name={item.icon} />
                    {item.label}
                  </NavLink>
                ))}
            </div>
          );
        })}
      </nav>
    </aside>
  );
}

const normalizePageName = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/đ/g, "d")
    .trim();

// Ô "Tìm trang…": gõ chữ thì hiện các mục menu có tên khớp; Enter mở mục đầu tiên.
function PageSearch({ groups }: { groups: MenuGroup[] }) {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const allItems = groups.flatMap((group) => group.items);
  const keyword = normalizePageName(text);
  const matches = keyword
    ? allItems
        .filter((item) => normalizePageName(item.label).includes(keyword))
        .slice(0, 8)
    : [];
  function go(to: string) {
    setText("");
    navigate(to);
  }
  return (
    <div className="page-search">
      <input
        type="search"
        placeholder="Tìm trang…"
        aria-label="Tìm trang"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && matches.length > 0) go(matches[0].to);
        }}
      />
      <IconSvg name="search" size={16} />
      {keyword && (
        <ul className="page-search-results">
          {matches.length === 0 && (
            <li className="page-search-empty">Không có trang nào khớp.</li>
          )}
          {matches.map((item) => (
            <li key={item.to}>
              <button
                className="secondary"
                type="button"
                onClick={() => go(item.to)}
              >
                <IconSvg name={item.icon} size={16} />
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const normalizePath = (pathname: string) =>
  pathname.toLowerCase().replace(/\/+$/, "") || "/";
const matchesPage = (pathname: string, to: string) =>
  pathname === to || pathname.startsWith(`${to}/`);

export function AppLayout({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  if (!user && (pathname === "/login" || pathname === "/register"))
    return <main className="jk-auth-page">{children}</main>;
  if (!user) return <PublicLayout>{children}</PublicLayout>;

  const role = user.roleCode;
  const path = normalizePath(pathname);
  if (
    role === "MEMBER" &&
    (path === "/" ||
      path === "/member" ||
      path === "/chatbot" ||
      publicPages.some((page) => matchesPage(path, page.to)))
  ) {
    return <PublicLayout member={user}>{children}</PublicLayout>;
  }
  if (
    (role === "MEMBER" || role === "TRAINER") &&
    (normalizePath(pathname) === rolePaths[role] ||
      normalizePath(pathname).startsWith(rolePaths[role] + "/"))
  ) {
    return (
      <RoleWorkspace user={user} role={role}>
        {children}
      </RoleWorkspace>
    );
  }
  if (role === "ADMIN" || role === "STAFF") {
    if (
      /^\/(admin|staff)(\/|$)/.test(path) ||
      publicPages.some((page) => matchesPage(path, page.to))
    ) {
      return (
        <OperationsLayout user={user} role={role}>
          {children}
        </OperationsLayout>
      );
    }
    const { pinned, groups } = operationsNavigation(role, rolePaths[role]);
    const sidebarGroups = [
      { title: "Vào nhanh", items: pinned },
      ...groups.map(({ label, items }) => ({ title: label, items })),
    ];
    return <SignedInLayout groups={sidebarGroups}>{children}</SignedInLayout>;
  }
  return (
    <MemberTrainerLayout user={user} role={role}>
      {children}
    </MemberTrainerLayout>
  );
}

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

function RoleWorkspace({
  children,
  user,
  role,
}: {
  children: ReactNode;
  user: AuthUser;
  role: "TRAINER" | "MEMBER";
}) {
  const { pathname } = useLocation();
  const toolbar = useRef<HTMLElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  const home = rolePaths[role];
  const profile = home + "/profile";
  const onProfile = pathname === profile || pathname === home + "/security";

  useLayoutEffect(() => {
    const nav = toolbar.current;
    const marker = indicator.current;
    if (!nav || !marker) return;
    const active = nav.querySelector<HTMLAnchorElement>(
      '[aria-current="page"]',
    );
    if (!active) {
      marker.hidden = true;
      return;
    }
    function place() {
      if (!active || !nav || !marker) return;
      const rect = active.getBoundingClientRect();
      const track = nav.getBoundingClientRect();
      marker.hidden = false;
      marker.style.transform =
        "translateX(" + (rect.left - track.left + nav.scrollLeft) + "px)";
      marker.style.width = rect.width + "px";
    }
    place();
    const tabBounds = active.getBoundingClientRect();
    const trackBounds = nav.getBoundingClientRect();
    if (tabBounds.left < trackBounds.left)
      nav.scrollLeft += tabBounds.left - trackBounds.left;
    else if (tabBounds.right > trackBounds.right)
      nav.scrollLeft += tabBounds.right - trackBounds.right;
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(place)
        : undefined;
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
          <nav
            className="jk-workspace-tabs"
            aria-label="Menu chức năng"
            ref={toolbar}
          >
            <span
              ref={indicator}
              className="jk-workspace-highlight"
              aria-hidden="true"
              hidden
            />
            {MENUS[role]
              .filter((item) => workspaceLabels[item.to])
              .map((item) => (
                <NavLink key={item.to} to={item.to} aria-label={item.label}>
                  {workspaceLabels[item.to]}
                </NavLink>
              ))}
          </nav>
          {role === "MEMBER" ? (
            <MemberLandingActions key={user.id} accountId={user.id} />
          ) : (
            <div className="jk-member-quick">
              <Link
                to={profile}
                aria-current={
                  matchesPage(pathname, profile) ||
                  pathname === home + "/security"
                    ? "page"
                    : undefined
                }
                aria-label="Hồ sơ"
              >
                <img src="/images/jikang-account.webp" alt="" />
              </Link>
            </div>
          )}
        </div>
      </header>
      <main className="jk-workspace-main">
        {children}
        {onProfile && (
          <LogoutButton className="secondary jk-workspace-logout" />
        )}
      </main>
    </div>
  );
}

// Member và PT: thanh trên cùng sáng (logo | trang công khai | tài khoản), menu dọc bên trái, nội dung bên phải, chân trang.
function MemberTrainerLayout({
  children,
  user,
  role,
}: {
  children: ReactNode;
  user: AuthUser;
  role: Exclude<RoleCode, OperationsRole>;
}) {
  // Chữ cái đầu của tên (từ cuối cùng trong họ tên) để làm ảnh đại diện.
  const initial =
    user.fullName.trim().split(/\s+/).pop()?.charAt(0).toUpperCase() ?? "?";
  return (
    <>
      <header className="site-header">
        <div className="site-header-inner">
          <Brand />
          <nav aria-label="Điều hướng chính">
            <NavLink to="/" end>
              Trang chính
            </NavLink>
            <NavLink to="/classes">Lịch lớp</NavLink>
            <NavLink to="/services">Gói dịch vụ</NavLink>
            <NavLink to="/shop">Cửa hàng</NavLink>
          </nav>
          <HeaderAccount />
        </div>
      </header>
      <div className="app-with-sidebar">
        <aside className="role-sidebar">
          <div className="role-sidebar-head">
            <span className="account-avatar" aria-hidden="true">
              {initial}
            </span>
            <span>
              <strong>{user.fullName}</strong>
              <small>{roleNames[role]}</small>
            </span>
          </div>
          {/* NavLink "end" để mục cha không sáng khi đang ở trang con. */}
          <nav aria-label="Menu chức năng">
            {MENUS[role].map((item) => (
              <NavLink key={item.to} to={item.to} end>
                {item.label}
              </NavLink>
            ))}
          </nav>
        </aside>
        <main>{children}</main>
      </div>
      <SiteFooter />
    </>
  );
}

function SignedInLayout({
  children,
  groups,
}: {
  children: ReactNode;
  groups: MenuGroup[];
}) {
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="app-shell">
      <Sidebar
        groups={groups}
        open={menuOpen}
        onNavigate={() => setMenuOpen(false)}
      />
      <div className="app-main-col">
        <header className="app-topbar">
          <button
            type="button"
            className="menu-toggle"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <IconSvg name="menu" />
            <span className="sr-only">Mở menu</span>
          </button>
          {/* key: đổi trang thì ô tìm kiếm được làm mới (xóa chữ đang gõ). */}
          <PageSearch key={pathname} groups={groups} />
          <HeaderAccount />
        </header>
        <div className="app-content">
          <main>{children}</main>
          <footer className="app-footer">
            © 2026 Gym Management – Nhóm 02 ·{" "}
            <Link to="/health">Kiểm tra nền tảng</Link>
          </footer>
        </div>
      </div>
    </div>
  );
}

function OperationsLayout({
  children,
  user,
  role,
}: {
  children: ReactNode;
  user: AuthUser;
  role: OperationsRole;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const home = rolePaths[role];
  const { pinned, groups, account } = operationsNavigation(role, home);
  const pages = [...pinned, ...groups.flatMap((group) => group.items), account];
  const currentPath = normalizePath(location.pathname);
  const active =
    pages.find((item) => item.to === currentPath) ??
    pages
      .filter((item) => item.to !== home && matchesPage(currentPath, item.to))
      .sort((first, second) => second.to.length - first.to.length)[0];
  const nameParts = user.fullName.trim().split(/\s+/);
  const initials =
    (nameParts.length > 1
      ? [nameParts[0], nameParts[nameParts.length - 1]]
      : nameParts
    )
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
  const matches = keyword
    ? pages
        .filter((item) => {
          const label = normalizePageName(
            `${item.label} ${item.keywords ?? ""}`,
          );
          return terms.every((term) => label.includes(term));
        })
        .slice(0, 3)
    : [];

  useLayoutEffect(() => {
    setSearchOpen(false);
    setQuery("");
    if (drawer.current?.open) drawer.current.close();
    accountMenu.current?.removeAttribute("open");
    main.current?.scrollTo?.(0, 0);
  }, [location.pathname]);

  useEffect(() => {
    const mobile = window.matchMedia?.("(max-width: 900px)");
    const closeOnDesktop = (event: MediaQueryListEvent) => {
      if (!event.matches) drawer.current?.close();
    };
    mobile?.addEventListener("change", closeOnDesktop);
    return () => mobile?.removeEventListener("change", closeOnDesktop);
  }, []);

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (
        (!event.ctrlKey && !event.metaKey) ||
        event.key.toLowerCase() !== "f" ||
        document.querySelector("dialog[open]")
      )
        return;
      event.preventDefault();
      search.current?.focus();
      search.current?.select();
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  function openNavigation() {
    drawer.current?.showModal();
    drawer.current?.querySelector("button")?.focus();
    setDrawerOpen(true);
  }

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
  function navigation() {
    return (
      <nav key={currentPath} aria-label="Menu chức năng">
        <div className="gm-nav-primary">{pinned.map(navItem)}</div>
        {groups.map((group) => (
          <details
            className="gm-nav-group"
            key={group.label}
            open={group.items.some((item) => item.to === active?.to)}
          >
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
              if (!event.currentTarget.contains(event.relatedTarget))
                setSearchOpen(false);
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
                aria-controls={
                  searchOpen && keyword ? "gm-inline-results" : undefined
                }
                onKeyDown={(event) => {
                  if (event.key === "Escape") setSearchOpen(false);
                }}
              />
              <kbd>Ctrl F</kbd>
            </label>
            {searchOpen && keyword && (
              <div
                id="gm-inline-results"
                className="gm-inline-results"
                aria-label="Trang phù hợp"
              >
                {matches.map((item) => (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setSearchOpen(false)}
                  >
                    <Icon name={item.icon} />
                    {item.label}
                    <Icon name="next" />
                  </Link>
                ))}
                {!matches.length && (
                  <p role="status">Không tìm thấy trang phù hợp.</p>
                )}
              </div>
            )}
          </form>
          <span className="gm-toolbar-route">{active?.label}</span>
        </div>
        <details
          className="gm-account"
          ref={accountMenu}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget))
              event.currentTarget.open = false;
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && event.currentTarget.open) {
              event.currentTarget.open = false;
              event.currentTarget.querySelector("summary")?.focus();
            }
          }}
        >
          <summary
            aria-label={`Tài khoản ${user.fullName}, ${roleNames[role]}`}
          >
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
            <Link
              to={account.to}
              onClick={() => accountMenu.current?.removeAttribute("open")}
            >
              <Icon name={account.icon} />
              {account.label}
            </Link>
            <LogoutButton className="secondary" />
          </div>
        </details>
      </header>
      <main
        className="gm-main"
        ref={main}
        data-module={currentPath !== home || undefined}
      >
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
            <button
              type="button"
              className="secondary"
              onClick={() => drawer.current?.close()}
            >
              <Icon name="close" label="Đóng menu" />
            </button>
          </div>
          {navigation()}
        </div>
      </dialog>
    </div>
  );
}
