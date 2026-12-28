// Kiểm thử giao diện (EN-04): menu tài khoản mở từ avatar và khung trang cửa hàng của hội viên.
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiClient } from "../../api/client";
import { AuthProvider } from "./AuthProvider";
import { AppLayout } from "./RoleSidebar";
import type { RoleCode } from "./auth.types";

vi.mock("socket.io-client", () => ({ io: vi.fn(), default: vi.fn() }));

function openAs(roleCode: RoleCode, path: string) {
  // useSyncExternalStore cần cùng một object ở mọi lần đọc.
  const snapshot = {
    status: "authenticated" as const,
    user: {
      id: "a".repeat(24),
      fullName: "Nguyễn An",
      phone: "+84901234567",
      roleCode,
    },
  };
  vi.spyOn(apiClient, "getSnapshot").mockReturnValue(snapshot);
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <AppLayout>
          <p>Nội dung</p>
        </AppLayout>
      </AuthProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.spyOn(apiClient, "subscribe").mockImplementation(() => () => {});
  vi.spyOn(apiClient, "restore").mockResolvedValue();
  vi.spyOn(apiClient, "request").mockRejectedValue(
    new Error("Test này không cần dữ liệu"),
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([
  ["MEMBER", "/member/orders", "/member"],
  ["TRAINER", "/trainer/shifts", "/trainer"],
] as const)(
  "%s bấm avatar thấy hồ sơ, đổi mật khẩu, đăng xuất; bấm Esc thì đóng",
  async (role, path, home) => {
    openAs(role, path);
    expect(screen.queryByRole("button", { name: "Đăng xuất" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Tài khoản" }));

    expect(
      screen.getByRole("link", { name: "Hồ sơ" }).getAttribute("href"),
    ).toBe(`${home}/profile`);
    expect(
      screen.getByRole("link", { name: "Đổi mật khẩu" }).getAttribute("href"),
    ).toBe(`${home}/security`);
    expect(screen.getByRole("button", { name: "Đăng xuất" })).toBeDefined();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("button", { name: "Đăng xuất" })).toBeNull();
  },
);

it("hội viên vào cửa hàng vẫn thấy menu chức năng", () => {
  openAs("MEMBER", "/shop");
  expect(
    screen.getByRole("navigation", { name: "Menu chức năng" }),
  ).toBeDefined();
});
