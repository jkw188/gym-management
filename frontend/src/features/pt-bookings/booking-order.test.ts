// Kiểm thử giao diện (EN-04): buổi sắp tới đứng trước buổi đã hủy hoặc đã qua.
import { expect, it } from "vitest";
import { upcomingFirst } from "./booking-order";
import type { MyPtBooking } from "./pt-bookings.api";

const booking = (id: string, day: string, status: MyPtBooking["status"]) =>
  ({
    id,
    status,
    startAt: `${day}T01:00:00.000Z`,
    endAt: `${day}T02:00:00.000Z`,
  }) as MyPtBooking;

it("buổi sắp tới lên đầu, các buổi còn lại giữ thứ tự server", () => {
  const list = [
    booking("qua", "2026-12-22", "BOOKED"),
    booking("huy", "2026-12-24", "CANCELLED"),
    booking("toi1", "2026-12-25", "BOOKED"),
    booking("toi2", "2026-12-26", "BOOKED"),
  ];
  expect(
    upcomingFirst(list, Date.parse("2026-12-23T03:00:00.000Z")).map(
      (item) => item.id,
    ),
  ).toEqual(["toi1", "toi2", "qua", "huy"]);
});
