// Tầng giao diện – trang: trang chủ giới thiệu phòng tập.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { servicesApi, type PublicPlan } from '../services/services.api';
import { comparePlans } from '../services/plan-order';
import { shopApi, type PublicPage, type PublicProduct } from '../shop/shop.api';
import { AVAILABILITY_TEXT, ShopImage } from '../shop/ShopParts';
import { classesApi, type PublicSession } from '../classes/classes.api';
import { addDays, mondayOf, vietnamTime } from '../shifts/shift-time';
import { formatVnd } from '../../utils/money';
import { useAuth } from '../auth/AuthProvider';
import { MemberLandingCards } from './MemberLandingCards';
import './landing.css';

const slides = [
  { name: "Yoga", image: "jikang-yoga.webp" },
  { name: "Zumba", image: "jikang-zumba.webp" },
  { name: "Tập chức năng", image: "jikang-functional.webp" },
];
const productsPerPage = 12;
const classesPerPage = 2;

export const landingSections = [
  { id: "home-services", label: "Gói dịch vụ" },
  { id: "home-classes", label: "Lịch lớp miễn phí" },
  { id: "home-shop", label: "Cửa hàng" },
];

// Băng chuyền ảnh các bộ môn, kèm giờ lớp sắp tới nếu có. Không tự chạy nếu người dùng tắt hiệu ứng chuyển động.
function ClassCarousel({ sessions }: { sessions?: PublicSession[] }) {
  const [current, setCurrent] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (
      paused ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const timer = window.setInterval(
      () => setCurrent((index) => (index + 1) % slides.length),
      5200,
    );
    return () => window.clearInterval(timer);
  }, [paused]);
  const slide = slides[current];
  const upcoming = sessions?.find(
    (session) => session.subjectLabel === slide.name && !session.ended,
  );
  return (
    <div
      className="jk-class-carousel"
      aria-label="Ảnh các lớp tập"
      role="region"
    >
      <img
        key={slide.image}
        src={"/images/" + slide.image}
        alt={slide.name}
        loading="lazy"
      />
      <div className="jk-carousel-caption">
        <strong>{slide.name}</strong>
        {upcoming && (
          <small>
            {vietnamTime(upcoming.startAt)} – {vietnamTime(upcoming.endAt)} ·{" "}
            {upcoming.location}
          </small>
        )}
      </div>
      <div className="jk-carousel-bar">
        <button
          type="button"
          onClick={() =>
            setCurrent((current + slides.length - 1) % slides.length)
          }
          aria-label="Ảnh trước"
        >
          ‹
        </button>
        <div className="jk-carousel-controls">
          {slides.map(({ name }, index) => (
            <button
              key={name}
              type="button"
              className="jk-carousel-dot"
              onClick={() => setCurrent(index)}
              aria-label={"Xem ảnh " + name}
              aria-pressed={current === index}
            />
          ))}
        </div>
        <div className="jk-carousel-actions">
          <button
            type="button"
            onClick={() => setPaused(!paused)}
            aria-label={paused ? "Tiếp tục chuyển ảnh" : "Tạm dừng chuyển ảnh"}
          >
            {paused ? "▶" : "Ⅱ"}
          </button>
          <button
            type="button"
            onClick={() => setCurrent((current + 1) % slides.length)}
            aria-label="Ảnh tiếp theo"
          >
            ›
          </button>
        </div>
      </div>
    </div>
  );
}

// Hiệu ứng hiện dần từng phần khi cuộn tới; bỏ qua nếu người dùng tắt chuyển động.
function useLandingReveal() {
  useEffect(() => {
    if (
      !("IntersectionObserver" in window) ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const sections = document.querySelectorAll<HTMLElement>(
      ".jk-landing [data-reveal]",
    );
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          entry.target.classList.toggle("jk-revealed", entry.isIntersecting);
      },
      { threshold: 0.08 },
    );
    sections.forEach((section) => {
      section.classList.add("jk-reveal");
      observer.observe(section);
    });
    return () => {
      observer.disconnect();
      sections.forEach((section) =>
        section.classList.remove("jk-reveal", "jk-revealed"),
      );
    };
  }, []);
}

// Trang chủ: giới thiệu, gói tập, lớp tập và sản phẩm.
export function HomePage() {
  const { user } = useAuth();
  const member = user?.roleCode === "MEMBER";
  const [plans, setPlans] = useState<PublicPlan[]>();
  const [sessions, setSessions] = useState<PublicSession[]>();
  const [shop, setShop] = useState<PublicPage<PublicProduct>>();
  const [planKind, setPlanKind] = useState<"" | "GYM" | "PT">("");
  const [subject, setSubject] = useState("");
  const [classPage, setClassPage] = useState(1);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [animateShopPage, setAnimateShopPage] = useState(false);
  const [shopError, setShopError] = useState(false);
  const [shopPending, setShopPending] = useState(true);
  const [shopAttempt, setShopAttempt] = useState(0);
  const [weekStart] = useState(() => mondayOf(new Date()));
  const [showTop, setShowTop] = useState(false);
  useLandingReveal();

  useEffect(() => {
    let cancelled = false;
    servicesApi
      .list({
        kind: planKind,
        q: "",
        minPrice: "",
        maxPrice: "",
        page: 1,
        limit: 3,
      })
      .then((result) => {
        if (!cancelled) setPlans([...result.items].sort(comparePlans));
      })
      .catch(() => {
        if (!cancelled) setPlans([]);
      });
    return () => {
      cancelled = true;
    };
  }, [planKind]);

  useEffect(() => {
    let cancelled = false;
    const query = {
      fromDate: weekStart,
      toDate: addDays(weekStart, 6),
      limit: 100,
    };
    async function loadWeek() {
      const first = await classesApi.list(query);
      const items = [...first.items];
      for (let page = 2; page <= first.totalPages && !cancelled; page++) {
        const next = await classesApi.list({ ...query, page });
        items.push(...next.items);
      }
      if (!cancelled) setSessions(items);
    }
    void loadWeek().catch(() => {
      if (!cancelled) setSessions([]);
    });
    return () => {
      cancelled = true;
    };
  }, [weekStart]);

  useEffect(() => {
    let cancelled = false;
    setShopPending(true);
    setShopError(false);
    const timer = window.setTimeout(
      () => {
        shopApi
          .listProducts({
            q: query.trim(),
            categoryId: "",
            availability: "",
            page,
            limit: productsPerPage,
          })
          .then((result) => {
            if (!cancelled) setShop(result);
          })
          .catch(() => {
            if (!cancelled) setShopError(true);
          })
          .finally(() => {
            if (!cancelled) setShopPending(false);
          });
      },
      query ? 240 : 0,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [page, query, shopAttempt]);

  useEffect(() => {
    const update = () => setShowTop(window.scrollY > 350);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  const subjects = [
    ...new Set([
      ...slides.map((slide) => slide.name),
      ...(sessions?.map((session) => session.subjectLabel) ?? []),
    ]),
  ];
  const schedule = sessions?.filter(
    (session) => !subject || session.subjectLabel === subject,
  );
  const classPages = Math.max(
    1,
    Math.ceil((schedule?.length ?? 0) / classesPerPage),
  );
  const currentClassPage = Math.min(classPage, classPages);
  const classOffset = (currentClassPage - 1) * classesPerPage;
  const classDays = [
    ...new Set(
      sessions?.map((session) =>
        new Intl.DateTimeFormat("vi-VN", {
          weekday: "long",
          timeZone: "Asia/Ho_Chi_Minh",
        }).format(new Date(session.startAt)),
      ),
    ),
  ];
  const heroImage = member
    ? "/images/jikang-member.webp"
    : "/images/jikang-hero.webp";

  return (
    <div className="jk-landing">
      <section
        id="home-top"
        className={member ? "jk-hero jk-member-hero" : "jk-hero"}
        aria-labelledby="jk-home-title"
      >
        <img
          className="jk-hero-fill"
          src={heroImage}
          alt=""
          aria-hidden="true"
        />
        <img
          className="jk-hero-image"
          src={heroImage}
          alt=""
          fetchPriority="high"
        />
        <div className="jk-hero-body">
          <h1 id="jk-home-title">
            {member ? "Sẵn sàng tập." : "Tập đúng cách."}
            <span>
              {member ? (
                <>
                  Sẵn sàng tiến
                  <br className="jk-member-title-break" /> bộ.
                </>
              ) : (
                "Khỏe mỗi ngày."
              )}
            </span>
          </h1>
          <p>
            {member
              ? `${user.fullName}, lịch tập và quyền lợi của bạn đã sẵn sàng.`
              : "Tập theo nhịp của bạn với gói Gym, huấn luyện cá nhân và các lớp nhóm tại JiKang."}
          </p>
          <div className="jk-actions">
            {member ? (
              <Link className="jk-button" to="/member/memberships">
                Gói tập của tôi <span aria-hidden="true">↗</span>
              </Link>
            ) : (
              <Link className="jk-button" to="#home-services">
                Khám phá gói tập <span aria-hidden="true">↗</span>
              </Link>
            )}
            <Link className="jk-button jk-outline" to="#home-classes">
              Xem lịch lớp <span aria-hidden="true">↗</span>
            </Link>
          </div>
        </div>
        {member ? (
          <MemberLandingCards key={user.id} />
        ) : (
          <nav className="jk-hero-cards" aria-label="Truy cập nhanh">
            <Link to="#home-services">
              <small>Giờ mở cửa</small>
              <strong>5:30 – 22:00</strong>
              <small>Xem gói Gym và PT</small>
              <span className="jk-hero-dot" aria-hidden="true">
                ↗
              </span>
            </Link>
            <Link to="#home-classes" className="jk-hero-feature">
              <div className="jk-hero-feature-head">
                <small>Lịch lớp tuần này</small>
                <strong>
                  {sessions ? sessions.length + " lớp" : "Lịch tập nhóm"}
                </strong>
              </div>
              <div className="jk-hero-progress" aria-hidden="true">
                <span
                  style={{
                    width: Math.min((classDays.length / 7) * 100, 100) + "%",
                  }}
                />
              </div>
              <div className="jk-hero-feature-days">
                {(classDays.length
                  ? classDays.slice(0, 3)
                  : ["Xem lịch theo bộ môn"]
                ).map((day) => (
                  <small key={day}>{day}</small>
                ))}
              </div>
            </Link>
            <Link to="#home-classes">
              <small>Miễn phí</small>
              <strong>Lớp nhóm</strong>
              <div className="jk-hero-tags">
                <span>Yoga</span>
                <span>Zumba</span>
                <span>Functional</span>
              </div>
              <span className="jk-hero-dot" aria-hidden="true">
                ↗
              </span>
            </Link>
          </nav>
        )}
      </section>

      <section
        id="home-services"
        className="jk-band jk-programs"
        data-reveal
        aria-labelledby="jk-plans-title"
      >
        <div className="jk-section-copy">
          <h2 id="jk-plans-title">
            Gói tập <span>phù hợp với bạn.</span>
          </h2>
          <p>
            Chọn thời hạn, số buổi và hình thức tập phù hợp với lịch của mình.
          </p>
          <Link className="jk-context-link" to="/services">
            Xem tất cả gói tập ↗
          </Link>
        </div>
        <div>
          <div className="jk-tabs" role="group" aria-label="Loại gói">
            {(
              [
                { label: "Tất cả", value: "" },
                { label: "Gym", value: "GYM" },
                { label: "PT", value: "PT" },
              ] as const
            ).map(({ label, value }) => (
              <button
                key={value}
                type="button"
                aria-pressed={planKind === value}
                onClick={() => setPlanKind(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="jk-program-grid">
            {plans?.map((plan) => (
              <article key={plan.id} className="jk-program">
                <img
                  src={
                    plan.kind === "GYM"
                      ? "/images/jikang-gym.webp"
                      : "/images/jikang-pt.webp"
                  }
                  alt=""
                  loading="lazy"
                />
                <h3>{plan.name}</h3>
                <p>
                  {plan.durationDays} ngày
                  {plan.kind === "PT" && " · " + plan.sessionsQuota + " buổi"} ·{" "}
                  {plan.benefits}
                </p>
                <strong>{formatVnd(plan.price)}</strong>
                <Link
                  className="jk-button jk-outline"
                  to={member ? "/member/service-registrations" : "/login"}
                >
                  Đăng ký gói <span aria-hidden="true">↗</span>
                </Link>
              </article>
            ))}
            {!plans && <p role="status">Đang tải gói tập…</p>}
            {plans?.length === 0 && <p>Chưa có gói tập để hiển thị.</p>}
          </div>
        </div>
      </section>

      <section
        id="home-classes"
        className="jk-band jk-editorial"
        data-reveal
        aria-labelledby="jk-classes-title"
      >
        <ClassCarousel sessions={sessions} />
        <div className="jk-section-copy jk-calendar">
          <h2 id="jk-classes-title">
            Lịch lớp <span>miễn phí.</span>
          </h2>
          <p>Xem lịch các lớp nhóm đã công bố trong tuần.</p>
          <div className="jk-tabs" role="group" aria-label="Lọc theo bộ môn">
            {["", ...subjects].map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={subject === name}
                onClick={() => {
                  setSubject(name);
                  setClassPage(1);
                }}
              >
                {name || "Tất cả"}
              </button>
            ))}
          </div>
          <ul className="jk-schedule">
            {schedule
              ?.slice(classOffset, classOffset + classesPerPage)
              .map((session) => (
                <li key={session.id}>
                  <strong>{session.title}</strong>
                  <small>
                    {new Date(session.startAt).toLocaleDateString("vi-VN", {
                      weekday: "short",
                      day: "numeric",
                      month: "numeric",
                      timeZone: "Asia/Ho_Chi_Minh",
                    })}
                    {" · "}
                    {vietnamTime(session.startAt)} –{" "}
                    {vietnamTime(session.endAt)} · {session.location}
                  </small>
                </li>
              ))}
            {!schedule?.length && (
              <li>
                {schedule ? "Chưa có lớp phù hợp." : "Đang tải lịch lớp…"}
              </li>
            )}
          </ul>
          <div className="jk-class-footer">
            <Link to="/classes">Xem lịch đầy đủ ↗</Link>
            <nav
              aria-label="Phân trang lịch lớp"
              className="jk-class-pagination"
              hidden={classPages <= 1}
            >
              <button
                type="button"
                aria-label="Trang lịch lớp trước"
                disabled={currentClassPage <= 1}
                onClick={() => setClassPage(currentClassPage - 1)}
              >
                ‹
              </button>
              <output aria-live="polite">
                {currentClassPage} / {classPages}
              </output>
              <button
                type="button"
                aria-label="Trang lịch lớp sau"
                disabled={currentClassPage >= classPages}
                onClick={() => setClassPage(currentClassPage + 1)}
              >
                ›
              </button>
            </nav>
          </div>
        </div>
      </section>

      <section
        id="home-shop"
        className="jk-band jk-shop"
        data-reveal
        aria-labelledby="jk-shop-title"
      >
        <div className="jk-shop-heading">
          <div className="jk-section-copy">
            <h2 id="jk-shop-title">Cửa hàng tại quầy</h2>
            <p>Xem phụ kiện tập luyện và nhận trực tiếp tại phòng.</p>
          </div>
          <label>
            Tìm sản phẩm
            <input
              type="search"
              value={query}
              placeholder="Nhập tên sản phẩm"
              maxLength={100}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
                setAnimateShopPage(false);
              }}
            />
          </label>
        </div>
        <div className="jk-shop-window" aria-busy={shopPending}>
          {!shopError && !!shop?.items.length && (
            <div
              key={shop.page}
              className={
                animateShopPage
                  ? "jk-shop-grid jk-shop-grid--slide"
                  : "jk-shop-grid"
              }
            >
              {shop.items.map((product) => (
                <article key={product.id} className="jk-product">
                  <Link
                    className="jk-product-photo"
                    to={"/shop/" + product.id}
                    aria-label={product.name}
                  >
                    <ShopImage
                      url={product.imageUrl}
                      name={product.name}
                      size={320}
                    />
                  </Link>
                  <div className="jk-product-copy">
                    <h3>{product.name}</h3>
                    <small>
                      {product.category.name}
                      {product.availability !== "IN_STOCK" &&
                        " · " + AVAILABILITY_TEXT[product.availability]}
                    </small>
                    <strong>{formatVnd(product.price)}</strong>
                    <Link
                      className="jk-button jk-light"
                      to={"/shop/" + product.id}
                    >
                      Xem sản phẩm <span aria-hidden="true">↗</span>
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          )}
          {shopError ? (
            <p role="alert">
              Chưa tải được sản phẩm.{" "}
              <button
                type="button"
                onClick={() => setShopAttempt((value) => value + 1)}
              >
                Thử lại
              </button>
            </p>
          ) : !shop ? (
            <p role="status">Đang tải sản phẩm…</p>
          ) : (
            !shop.items.length && <p>Không tìm thấy sản phẩm phù hợp.</p>
          )}
        </div>
        {!shopError && shop && shop.totalPages > 1 && (
          <nav className="jk-shop-pagination" aria-label="Phân trang cửa hàng">
            <button
              type="button"
              aria-label="Trang trước"
              disabled={shopPending || page <= 1}
              onClick={() => {
                setAnimateShopPage(true);
                setPage(page - 1);
              }}
            >
              ‹
            </button>
            <output aria-live="polite">
              Trang {shop.page} / {shop.totalPages}
            </output>
            <button
              type="button"
              aria-label="Trang sau"
              disabled={shopPending || page >= shop.totalPages}
              onClick={() => {
                setAnimateShopPage(true);
                setPage(page + 1);
              }}
            >
              ›
            </button>
          </nav>
        )}
      </section>

      {(!user || member) && (
        <section className="jk-band jk-home-cta" data-reveal>
          <div className="jk-section-copy">
            <h2>
              {member
                ? "Lên lịch cho buổi tập kế tiếp."
                : "Hẹn bạn ở buổi tập đầu tiên."}
            </h2>
            <p>
              {member
                ? "Kiểm tra các khung giờ PT còn trống."
                : "Tạo tài khoản hội viên để đăng ký gói và đặt lịch."}
            </p>
          </div>
          <Link
            to={member ? "/member/pt-bookings" : "/register"}
            className="jk-button"
          >
            {member ? "Đặt lịch PT" : "Tạo tài khoản"}{" "}
            <span aria-hidden="true">↗</span>
          </Link>
        </section>
      )}
      {showTop && (
        <Link to="#home-top" className="jk-back-top" aria-label="Lên đầu trang">
          <svg
            viewBox="0 0 24 24"
            width="25"
            height="25"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 19V5m-6 6 6-6 6 6" />
          </svg>
        </Link>
      )}
    </div>
  );
}
