// Kiểm thử giao diện: trang 404 nằm trong khung JiKang của từng vai trò, có nút về đúng trang chủ.
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { apiClient } from "../api/client";
import { AuthProvider } from "../features/auth/AuthProvider";
import { AppLayout } from "../features/auth/RoleSidebar";
import type { AuthSnapshot, RoleCode } from "../features/auth/auth.types";
import { NotFoundPage } from "./NotFoundPage";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderAs(roleCode: RoleCode | null) {
  const snapshot: AuthSnapshot = roleCode
    ? {
        status: "authenticated",
        user: {
          id: "a".repeat(24),
          fullName: "Test User",
          phone: "+84901234567",
          roleCode,
        },
      }
    : { status: "anonymous", user: null };
  vi.spyOn(apiClient, "getSnapshot").mockReturnValue(snapshot);
  vi.spyOn(apiClient, "subscribe").mockReturnValue(() => {});
  vi.spyOn(apiClient, "restore").mockResolvedValue();
  vi.spyOn(apiClient, "request").mockRejectedValue(
    new Error("không gọi mạng trong test"),
  );
  render(
    <MemoryRouter initialEntries={["/cart"]}>
      <AuthProvider>
        <AppLayout>
          <NotFoundPage />
        </AppLayout>
      </AuthProvider>
    </MemoryRouter>,
  );
}

it.each([
  [null, "/"],
  ["MEMBER", "/member"],
  ["TRAINER", "/trainer"],
  ["STAFF", "/staff"],
  ["ADMIN", "/admin"],
] as const)(
  "vai trò %s mở đường dẫn lạ → trang 404 mới, về %s",
  (role, home) => {
    renderAs(role);
    expect(
      screen.getByRole("heading", { name: "Không tìm thấy trang" }),
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: /Về trang chủ/ }).getAttribute("href"),
    ).toBe(home);
    expect(document.title).toBe("Không tìm thấy trang · JiKang");
    expect(document.body.textContent).not.toMatch(
      /Gym Management|Kiểm tra nền tảng/,
    );
  },
);
