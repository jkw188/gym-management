// Tầng giao diện – trang: trang chủ của PT với lịch dạy, ca làm, học viên và đánh giá.
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { IconSvg, type IconName } from '../../components/Icon';
import { ptBookingsApi, type TrainerBooking } from '../pt-bookings/pt-bookings.api';
import { recentRange, TO_CONFIRM_LINK } from '../pt-bookings/trainer-range';
import { shiftsApi, type Shift } from '../shifts/shifts.api';
import { addDays, vietnamDate, vietnamTime } from '../shifts/shift-time';
import { trainerReviewsApi, type TrainerReviewSummary } from '../trainer-reviews/trainer-reviews.api';
import './trainer-dashboard.css';

const date = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "Asia/Ho_Chi_Minh",
});
const rating = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });
const shortcuts: { label: string; path: string; icon: IconName }[] = [
  { label: "Buổi dạy", path: "/trainer/bookings", icon: "clock" },
  { label: "Ca làm", path: "/trainer/shifts", icon: "calendar" },
  { label: "Học viên", path: "/trainer/trainees", icon: "users" },
  { label: "Đánh giá", path: "/trainer/reviews", icon: "star" },
];

// Khung một thẻ trên trang chủ PT, có thể kèm liên kết "Xem tất cả".
function DashboardCard({
  title,
  to,
  children,
}: {
  title: string;
  to?: string;
  children: ReactNode;
}) {
  return (
    <article className="pt-dash-card">
      <header>
        <h2>{title}</h2>
        {to && (
          <Link to={to} className="pt-dash-more">
            Xem tất cả <span aria-hidden="true">→</span>
          </Link>
        )}
      </header>
      {children}
    </article>
  );
}

interface ScheduleItem {
  id: string;
  starts: string;
  title: string;
  detail: string;
  status: string;
}

// Danh sách lịch trong thẻ: null là tải lỗi, undefined là đang tải.
function Schedule({
  items,
  empty,
}: {
  items?: ScheduleItem[] | null;
  empty: string;
}) {
  if (!items?.length)
    return (
      <p>
        {items === null ? "Chưa tải được lịch." : items ? empty : "Đang tải…"}
      </p>
    );
  return (
    <ul className="pt-dash-schedule">
      {items.map((item) => (
        <li key={item.id}>
          <span className="pt-dash-date">
            {date.format(new Date(item.starts))}
          </span>
          <span className="pt-dash-event">
            <strong>{item.title}</strong>
            <small>{item.detail}</small>
          </span>
          <span className="pt-dash-tag">{item.status}</span>
        </li>
      ))}
    </ul>
  );
}

function upcoming<T extends { startAt: string }>(items: T[], now: number): T[] {
  return items
    .filter((item) => Date.parse(item.startAt) >= now)
    .sort((left, right) => Date.parse(left.startAt) - Date.parse(right.startAt))
    .slice(0, 3);
}

// Trang chủ PT: tải ca, buổi dạy và các số cần chú ý.
export function TrainerDashboard({ name }: { name: string }) {
  const [shifts, setShifts] = useState<Shift[] | null>();
  const [bookings, setBookings] = useState<TrainerBooking[] | null>();
  // Số buổi đã dạy xong đang chờ PT xác nhận trong 31 ngày gần nhất; null là không tải được.
  const [toConfirm, setToConfirm] = useState<number | null>(0);
  const [reviews, setReviews] = useState<TrainerReviewSummary | null>();

  useEffect(() => {
    let current = true;
    const now = new Date();
    const fromDate = vietnamDate(now);
    const toDate = addDays(fromDate, 13);
    shiftsApi
      .list({ fromDate, toDate, limit: 100 })
      .then((result) => {
        if (current)
          setShifts(
            upcoming(
              result.items.filter(
                (item) =>
                  item.status === "SCHEDULED" || item.status === "CONFIRMED",
              ),
              now.getTime(),
            ),
          );
      })
      .catch(() => {
        if (current) setShifts(null);
      });
    ptBookingsApi
      .listTrainerBookings(fromDate, toDate)
      .then((result) => {
        if (current)
          setBookings(
            upcoming(
              result.items.filter((item) => item.status === "BOOKED"),
              now.getTime(),
            ),
          );
      })
      .catch(() => {
        if (current) setBookings(null);
      });
    // Buổi nào được xác nhận do server quyết định (permittedActions), trang chỉ đếm.
    const recent = recentRange();
    ptBookingsApi
      .listTrainerBookings(recent.fromDate, recent.toDate)
      .then((result) => {
        if (current)
          setToConfirm(
            result.items.filter((item) =>
              item.permittedActions.includes("COMPLETE"),
            ).length,
          );
      })
      .catch(() => {
        if (current) setToConfirm(null);
      });
    trainerReviewsApi
      .list({ fromDate: "", toDate: "", rating: "", page: 1 })
      .then((result) => {
        if (current) setReviews(result.summary);
      })
      .catch(() => {
        if (current) setReviews(null);
      });
    return () => {
      current = false;
    };
  }, []);

  return (
    <div className="pt-dashboard">
      <section className="pt-dash-banner" aria-labelledby="pt-dash-title">
        <div>
          <p>Lịch huấn luyện</p>
          <h1 id="pt-dash-title">Chào {name}!</h1>
          <Link to="/trainer/bookings">
            Xem lịch buổi dạy <span aria-hidden="true">→</span>
          </Link>
        </div>
      </section>
      {toConfirm === null && (
        <p className="pt-dash-alert">
          Chưa kiểm tra được buổi chờ xác nhận. Hãy mở trang Buổi dạy để xem.
        </p>
      )}
      {toConfirm !== null && toConfirm > 0 && (
        <p className="pt-dash-alert">
          <span>
            <strong>{toConfirm} buổi đã dạy đang chờ bạn xác nhận</strong> trong
            31 ngày gần nhất.
          </span>
          <Link to={TO_CONFIRM_LINK}>
            Xem và xác nhận <span aria-hidden="true">→</span>
          </Link>
        </p>
      )}
      <div className="pt-dash-grid">
        <DashboardCard title="Ca làm tiếp theo" to="/trainer/shifts">
          <Schedule
            items={
              shifts &&
              shifts.map((item) => ({
                id: item.id,
                starts: item.startAt,
                title:
                  vietnamTime(item.startAt) + "–" + vietnamTime(item.endAt),
                detail: item.location,
                status: item.status === "CONFIRMED" ? "Đã công bố" : "Nháp",
              }))
            }
            empty="Chưa có ca làm sắp tới."
          />
        </DashboardCard>
        <DashboardCard title="Buổi dạy tiếp theo" to="/trainer/bookings">
          <Schedule
            items={
              bookings &&
              bookings.map((item) => ({
                id: item.id,
                starts: item.startAt,
                title: item.memberName,
                detail: vietnamTime(item.startAt),
                status: "Đã đặt",
              }))
            }
            empty="Chưa có buổi dạy sắp tới."
          />
        </DashboardCard>
        <DashboardCard title="Truy cập nhanh">
          <nav className="pt-dash-links" aria-label="Truy cập nhanh">
            {shortcuts.map((item) => (
              <Link key={item.path} to={item.path}>
                <IconSvg name={item.icon} size={18} />
                {item.label}
              </Link>
            ))}
          </nav>
        </DashboardCard>
        <DashboardCard title="Đánh giá hiện tại" to="/trainer/reviews">
          {reviews ? (
            <>
              <div className="pt-score">
                <strong>
                  {reviews.averageRating == null
                    ? "—"
                    : rating.format(reviews.averageRating)}
                </strong>
                <span>/ 5</span>
              </div>
              <div className="pt-stars" aria-hidden="true">
                <span>★★★★★</span>
                <span
                  style={{
                    width: ((reviews.averageRating ?? 0) / 5) * 100 + "%",
                  }}
                >
                  ★★★★★
                </span>
              </div>
              <p>{reviews.reviewCount} lượt đánh giá</p>
            </>
          ) : (
            <p>{reviews === null ? "Chưa tải được đánh giá." : "Đang tải…"}</p>
          )}
        </DashboardCard>
      </div>
    </div>
  );
}
