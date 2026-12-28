// Tầng giao diện – thành phần: ba thẻ ở đầu trang chủ Hội viên (gói Gym, tiến độ gói PT, buổi PT tiếp theo).
// Chỉ hiển thị dữ liệu server trả về; gói nào còn hiệu lực do server quyết định (timeState).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { membershipsApi, type MyMembership } from '../memberships/memberships.api';
import { ptBookingsApi, type MyPtBooking } from '../pt-bookings/pt-bookings.api';
import { addDays, vietnamDate, vietnamTime } from '../shifts/shift-time';

const dateLabel = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "Asia/Ho_Chi_Minh",
});

// Thẻ tóm tắt cho hội viên: gói đang dùng và buổi PT sắp tới.
export function MemberLandingCards() {
  const [memberships, setMemberships] = useState<MyMembership[] | null>(); // undefined = đang tải, null = tải lỗi
  const [booking, setBooking] = useState<MyPtBooking | null>();
  useEffect(() => {
    let current = true;
    const today = vietnamDate(new Date());
    membershipsApi
      .listMemberships()
      .then((result) => {
        if (current) setMemberships(result.items);
      })
      .catch(() => {
        if (current) setMemberships(null);
      });
    ptBookingsApi
      .listBookings({
        fromDate: today,
        toDate: addDays(today, 29),
        status: "BOOKED",
        page: 1,
      })
      .then((result) => {
        if (!current) return;
        const time = Date.now();
        setBooking(
          result.items
            .filter((item) => new Date(item.startAt).getTime() >= time)
            .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))[0] ??
            null,
        );
      })
      .catch(() => {
        if (current) setBooking(null);
      });
    return () => {
      current = false;
    };
  }, []);

  const active = memberships?.filter((item) => item.timeState === "CURRENT");
  const gym = active?.find(
    (item) => item.kind === "GYM" || (!item.kind && item.sessionsQuota === 0),
  );
  const pt = active?.find(
    (item) => item.kind === "PT" || (!item.kind && item.sessionsQuota > 0),
  );
  const used =
    pt && pt.sessionsQuota > 0
      ? Math.min((pt.sessionsUsed / pt.sessionsQuota) * 100, 100)
      : 0;
  // Chưa có gói thì nói rõ là chưa có, không ghi tên gói mặc định.
  let gymTitle = "Đang tải gói tập…";
  if (gym) gymTitle = gym.planName;
  else if (memberships) gymTitle = "Chưa có gói Gym";
  else if (memberships === null) gymTitle = "Gói tập của tôi";
  return (
    <nav className="jk-hero-cards" aria-label="Quyền lợi hội viên">
      <Link to="/member/memberships">
        <small>{gym ? "Gói đang hiệu lực" : "Gói Gym"}</small>
        <strong>{gymTitle}</strong>
        <small>
          {gym
            ? "Đến " +
              dateLabel.format(new Date(gym.endDate + "T12:00:00+07:00"))
            : "Xem các gói của bạn"}
        </small>
        <span className="jk-hero-dot" aria-hidden="true">
          ↗
        </span>
      </Link>
      <Link to="/member/pt-bookings" className="jk-hero-feature">
        <div className="jk-hero-feature-head">
          <small>Tiến độ gói PT</small>
          <strong>
            {pt
              ? pt.sessionsUsed + "/" + pt.sessionsQuota + " buổi"
              : "Lịch PT"}
          </strong>
        </div>
        <div className="jk-hero-progress" aria-hidden="true">
          <span style={{ width: used + "%" }} />
        </div>
        <div className="jk-hero-feature-days">
          {pt ? (
            <>
              <small>{pt.sessionsUsed} đã tập</small>
              <small>
                {pt.sessionsAvailable} còn trống · {pt.sessionsReserved} đang
                giữ
              </small>
            </>
          ) : (
            <small>Xem lịch và chọn giờ tập</small>
          )}
        </div>
      </Link>
      <Link to="/member/pt-bookings">
        <small>Buổi PT tiếp theo</small>
        <strong>
          {booking
            ? dateLabel.format(new Date(booking.startAt)) +
              " · " +
              vietnamTime(booking.startAt)
            : booking === undefined
              ? "Đang tải lịch…"
              : "Chưa có buổi sắp tới"}
        </strong>
        {booking && <small>HLV {booking.trainerName}</small>}
        <span className="jk-hero-dot" aria-hidden="true">
          ↗
        </span>
      </Link>
    </nav>
  );
}
