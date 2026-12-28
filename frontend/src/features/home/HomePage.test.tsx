import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { classesApi } from "../classes/classes.api";
import { servicesApi } from "../services/services.api";
import { shopApi, type PublicProduct } from "../shop/shop.api";
import { HomePage } from "./HomePage";

vi.mock("../auth/AuthProvider", () => ({ useAuth: () => ({ user: null }) }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("requests 12 products per page and replaces the first page with the last page", async () => {
  const items: PublicProduct[] = Array.from({ length: 13 }, (_, index) => ({
    id: String(index + 1),
    sku: "JK" + index,
    name: "Phụ kiện " + (index + 1),
    category: { id: "1", name: "Tập luyện" },
    price: "120000",
    version: 1,
    availability: "IN_STOCK",
    asOf: "2026-12-14T00:00:00Z",
  }));
  const list = vi
    .spyOn(shopApi, "listProducts")
    .mockImplementation(async ({ page = 1, limit = 12, q }) => {
      const matches = items.filter((item) => item.name.includes(q));
      return {
        page,
        limit,
        total: matches.length,
        totalPages: Math.ceil(matches.length / limit),
        items: matches.slice((page - 1) * limit, page * limit),
      };
    });
  vi.spyOn(servicesApi, "list").mockResolvedValue({
    items: [],
    page: 1,
    limit: 3,
    total: 0,
    totalPages: 0,
  });
  vi.spyOn(classesApi, "list").mockResolvedValue({
    items: [],
    page: 1,
    limit: 100,
    total: 0,
    totalPages: 0,
  });
  render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>,
  );
  const shop = within(
    screen.getByRole("region", { name: "Cửa hàng tại quầy" }),
  );
  expect(await shop.findAllByRole("article")).toHaveLength(12);
  expect(shop.getByText("Trang 1 / 2")).toBeTruthy();
  expect(
    (shop.getByRole("button", { name: "Trang trước" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await userEvent.click(shop.getByRole("button", { name: "Trang sau" }));
  expect(
    await shop.findByRole("heading", { name: "Phụ kiện 13" }),
  ).toBeTruthy();
  expect(shop.getAllByRole("article")).toHaveLength(1);
  expect(shop.queryByRole("heading", { name: "Phụ kiện 1" })).toBeNull();
  expect(list).toHaveBeenLastCalledWith(
    expect.objectContaining({ page: 2, limit: 12 }),
  );
  expect(
    (shop.getByRole("button", { name: "Trang sau" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await userEvent.type(
    shop.getByRole("searchbox", { name: "Tìm sản phẩm" }),
    "Phụ kiện 12",
  );
  expect(
    await shop.findByRole("heading", { name: "Phụ kiện 12" }),
  ).toBeTruthy();
  expect(
    shop.queryByRole("navigation", { name: "Phân trang cửa hàng" }),
  ).toBeNull();
});

it("paginates the free-class preview and resets the page when switching subjects", async () => {
  const items = ["Yoga", "Zumba", "Yoga"].map((subject, index) => ({
    id: String(index),
    title: `Lớp ${index + 1}`,
    subjectCode: subject.toUpperCase(),
    subjectLabel: subject,
    trainerId: "trainer",
    trainerName: null,
    location: "JiKang",
    status: "PUBLISHED" as const,
    ended: false,
    startAt: "2026-12-17T10:00:00Z",
    endAt: "2026-12-17T11:00:00Z",
  }));
  vi.spyOn(classesApi, "list").mockResolvedValue({
    items,
    page: 1,
    limit: 100,
    total: 3,
    totalPages: 1,
  });
  vi.spyOn(servicesApi, "list").mockResolvedValue({
    items: [],
    page: 1,
    limit: 3,
    total: 0,
    totalPages: 0,
  });
  vi.spyOn(shopApi, "listProducts").mockResolvedValue({
    items: [],
    page: 1,
    limit: 12,
    total: 0,
    totalPages: 0,
  });

  render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>,
  );
  const schedule = within(
    screen.getByRole("region", { name: "Lịch lớp miễn phí." }),
  );
  expect(await schedule.findByText("Lớp 1")).toBeDefined();
  expect(schedule.queryByText("Lớp 3")).toBeNull();
  await userEvent.click(
    schedule.getByRole("button", { name: "Trang lịch lớp sau" }),
  );
  expect(schedule.getByText("Lớp 3")).toBeDefined();
  expect(schedule.queryByText("Lớp 1")).toBeNull();
  await userEvent.click(schedule.getByRole("button", { name: /^Yoga$/ }));
  expect(schedule.getByText("Lớp 1")).toBeDefined();
  expect(schedule.getByText("Lớp 3")).toBeDefined();
});
