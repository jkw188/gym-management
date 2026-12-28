import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { ptBookingsApi } from "../pt-bookings/pt-bookings.api";
import { shiftsApi } from "../shifts/shifts.api";
import { trainerReviewsApi } from "../trainer-reviews/trainer-reviews.api";
import { TrainerDashboard } from "./TrainerDashboard";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("uses real schedule and rating sources and shows at most three upcoming rows", async () => {
  const starts = (days: number) =>
    new Date(Date.now() + days * 86400000).toISOString();
  const fixtures = [4, 3, 2, -1, 1].map((days) => ({
    id: "shift-" + days,
    startAt: starts(days),
    endAt: starts(days),
    location: "Khu tập " + days,
    status: "CONFIRMED" as const,
    version: 1,
    createdAt: starts(-2),
    updatedAt: starts(-2),
  }));
  vi.spyOn(shiftsApi, "list").mockResolvedValue({
    profileLinked: true,
    items: fixtures,
    page: 1,
    limit: 100,
    total: 5,
    totalPages: 1,
  });
  vi.spyOn(ptBookingsApi, "listTrainerBookings").mockResolvedValue({
    items: [
      {
        id: "next-booking",
        memberName: "Lê Minh An",
        startAt: starts(1),
        endAt: starts(1),
        status: "BOOKED",
        version: 1,
        permittedActions: [],
      },
    ],
  });
  vi.spyOn(trainerReviewsApi, "list").mockResolvedValue({
    profileLinked: true,
    items: [],
    page: 1,
    limit: 20,
    total: 12,
    totalPages: 1,
    asOf: starts(0),
    summary: { averageRating: 4.8, reviewCount: 12 },
  });
  render(
    <MemoryRouter>
      <TrainerDashboard name="Quốc Duy" />
    </MemoryRouter>,
  );
  expect(screen.getByRole("heading", { name: "Chào Quốc Duy!" })).toBeDefined();
  expect(await screen.findByText("Lê Minh An")).toBeDefined();
  expect(screen.getByText("4,8")).toBeDefined();
  expect(screen.getByText("12 lượt đánh giá")).toBeDefined();
  const shifts = screen
    .getByRole("heading", { name: "Ca làm tiếp theo" })
    .closest("article")!;
  // Ngày hiện đủ dạng dd/mm/yyyy và ca đã công bố ghi "Đã công bố".
  expect(within(shifts).getAllByRole("listitem")[0].textContent).toMatch(
    /^\d{2}\/\d{2}\/\d{4}.*Đã công bố$/,
  );
  expect(
    within(shifts)
      .getAllByRole("listitem")
      .map((row) => row.textContent),
  ).toEqual([
    expect.stringContaining("Khu tập 1"),
    expect.stringContaining("Khu tập 2"),
    expect.stringContaining("Khu tập 3"),
  ]);
});

it("Sửa lỗi chạy thử: nhắc số buổi chờ xác nhận và link tới trang Buổi dạy đã lọc sẵn", async () => {
  const past = new Date(Date.now() - 3 * 86400000).toISOString();
  vi.spyOn(shiftsApi, "list").mockResolvedValue({
    profileLinked: true,
    items: [],
    page: 1,
    limit: 100,
    total: 0,
    totalPages: 0,
  });
  vi.spyOn(ptBookingsApi, "listTrainerBookings").mockResolvedValue({
    items: [
      {
        id: "waiting",
        memberName: "Lê Minh An",
        startAt: past,
        endAt: past,
        status: "BOOKED",
        version: 0,
        permittedActions: ["COMPLETE"],
      },
      {
        id: "done",
        memberName: "Trần Văn Bình",
        startAt: past,
        endAt: past,
        status: "COMPLETED",
        version: 1,
        permittedActions: [],
      },
    ],
  });
  vi.spyOn(trainerReviewsApi, "list").mockRejectedValue(
    new Error("không cần cho test này"),
  );
  render(
    <MemoryRouter>
      <TrainerDashboard name="Quốc Duy" />
    </MemoryRouter>,
  );
  expect(
    await screen.findByText("1 buổi đã dạy đang chờ bạn xác nhận"),
  ).toBeDefined();
  expect(
    screen.getByRole("link", { name: /Xem và xác nhận/ }).getAttribute("href"),
  ).toBe("/trainer/bookings?view=to-confirm");
});
