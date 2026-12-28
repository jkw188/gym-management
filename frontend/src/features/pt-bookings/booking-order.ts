// Tầng giao diện – hàm dùng chung: thứ tự hiển thị bảng "Lịch của tôi".
import type { MyPtBooking } from "./pt-bookings.api";

// Buổi đã đặt và chưa kết thúc lên đầu; hai nhóm vẫn giữ thứ tự ngày giờ server trả về.
export function upcomingFirst(
  bookings: MyPtBooking[],
  now: number,
): MyPtBooking[] {
  const isUpcoming = (booking: MyPtBooking) =>
    booking.status === "BOOKED" && Date.parse(booking.endAt) > now;
  return [
    ...bookings.filter(isUpcoming),
    ...bookings.filter((booking) => !isUpcoming(booking)),
  ];
}
