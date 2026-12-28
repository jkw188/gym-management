// Kiểm thử giao diện: tiêu đề tab theo trang và cuộn về đầu khi đổi trang.
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { PageEffects, pageTitle } from "./PageEffects";

const originalScrollTo = document.documentElement.scrollTo;
afterEach(() => {
  cleanup();
  document.documentElement.scrollTo = originalScrollTo;
});

it("đặt tiêu đề theo trang; trang con dùng tên trang cha; đường dẫn lạ chỉ có JiKang", () => {
  expect(pageTitle("/")).toBe("Trang chủ · JiKang");
  expect(pageTitle("/services")).toBe("Gói dịch vụ · JiKang");
  expect(pageTitle("/shop/670000000000000000000001")).toBe("Cửa hàng · JiKang");
  expect(pageTitle("/admin/reports/cash-flow")).toBe(
    "Báo cáo thu & hoàn · JiKang",
  );
  expect(pageTitle("/staff/members/123")).toBe("Tra cứu hội viên · JiKang");
  expect(pageTitle("/khong-co-trang")).toBe("JiKang");
});

it("đổi trang thì đổi tiêu đề và cuộn về đầu; link có hash thì không cuộn về đầu", async () => {
  const scrollTo = vi.fn();
  document.documentElement.scrollTo = scrollTo as typeof originalScrollTo;
  render(
    <MemoryRouter initialEntries={["/shop"]}>
      <PageEffects />
      <Link to="/shop/1">Chi tiết</Link>
      <Link to="/#home-shop">Mục cửa hàng</Link>
    </MemoryRouter>,
  );
  expect(document.title).toBe("Cửa hàng · JiKang");

  scrollTo.mockClear();
  await userEvent.click(screen.getByRole("link", { name: "Chi tiết" }));
  expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "instant" });

  scrollTo.mockClear();
  await userEvent.click(screen.getByRole("link", { name: "Mục cửa hàng" }));
  expect(document.title).toBe("Trang chủ · JiKang");
  expect(scrollTo).not.toHaveBeenCalled();
});
