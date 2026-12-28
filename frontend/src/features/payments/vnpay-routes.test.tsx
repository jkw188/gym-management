// Tầng kiểm thử frontend (Vitest, jsdom): US-68 bước 9 – route hàng đợi đối soát VNPay và trang kết quả, đi qua <App />.
// Spec mục 5: hàng đợi chỉ STAFF/ADMIN (mỗi vai trò một tiền tố /staff, /admin); trang kết quả /member/vnpay-result chỉ MEMBER.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../api/client";
import App from "../../App";
import type { AuthSnapshot } from "../auth/auth.types";

vi.mock("socket.io-client", () => ({
  io: vi.fn(() => ({
    on: vi.fn(),
    off: vi.fn(),
    disconnect: vi.fn(),
    connect: vi.fn(),
  })),
}));
const attemptId = "8".repeat(24);
let snapshot: AuthSnapshot, paths: string[];

beforeEach(() => {
  snapshot = {
    status: "authenticated",
    user: {
      id: "e".repeat(24),
      fullName: "Người dùng",
      phone: "0900000000",
      roleCode: "STAFF",
    },
  };
  paths = [];
  vi.spyOn(apiClient, "getSnapshot").mockImplementation(() => snapshot);
  vi.spyOn(apiClient, "subscribe").mockImplementation(() => () => undefined);
  vi.spyOn(apiClient, "restore").mockResolvedValue();
  vi.spyOn(apiClient, "request").mockImplementation(async (path: string) => {
    paths.push(path);
    if (path.startsWith("/payment-attempts?"))
      return { asOf: "2026-11-01T04:00:00.000Z", items: [] };
    if (path.startsWith("/me/payment-attempts/"))
      return {
        attemptId,
        status: "PENDING",
        transactionStatus: "PENDING",
        applicationState: "NONE",
        expiresAt: "2026-11-01T03:15:00.000Z",
      };
    if (path.startsWith("/me/notifications")) return { count: 0 };
    return { items: [], page: 1, limit: 20, total: 0, totalPages: 0 };
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

const asRole = (roleCode: "ADMIN" | "STAFF" | "TRAINER" | "MEMBER") => {
  snapshot = { ...snapshot, user: { ...snapshot.user!, roleCode } };
};
const queueRequested = () =>
  paths.some((path) => path.startsWith("/payment-attempts"));

describe("US-68 bước 9 – route hàng đợi đối soát VNPay", () => {
  it.each([
    ["STAFF", "/staff/payment-attempts"],
    ["ADMIN", "/admin/payment-attempts"],
  ] as const)(
    'US-68-TC18 (UI): %s vào %s thấy "Hàng đợi đối soát VNPay"',
    async (role, url) => {
      asRole(role);
      window.history.replaceState(null, "", url);
      render(<App />);
      expect(
        await screen.findByRole("heading", { name: "Hàng đợi đối soát VNPay" }),
      ).toBeDefined();
      expect(queueRequested()).toBe(true);
    },
  );

  it.each([
    ["MEMBER", "/staff/payment-attempts"],
    ["TRAINER", "/staff/payment-attempts"],
    ["MEMBER", "/admin/payment-attempts"],
    ["STAFF", "/admin/payment-attempts"],
  ] as const)(
    'US-68-TC18 (UI): %s vào %s → "Không có quyền truy cập", không gọi API hàng đợi',
    async (role, url) => {
      asRole(role);
      window.history.replaceState(null, "", url);
      render(<App />);
      expect(
        await screen.findByRole("heading", { name: "Không có quyền truy cập" }),
      ).toBeDefined();
      expect(queueRequested()).toBe(false);
    },
  );

  it.each(["STAFF", "ADMIN"] as const)(
    'US-68 bước 9: menu của %s có link "Đối soát VNPay" tới đúng tiền tố vai trò',
    async (role) => {
      asRole(role);
      window.history.replaceState(
        null,
        "",
        `/${role.toLowerCase()}/payment-attempts`,
      );
      render(<App />);
      await screen.findByRole("heading", { name: "Hàng đợi đối soát VNPay" });
      const links = screen.getAllByRole("link", { name: /Đối soát VNPay/ });
      expect(
        links.some(
          (link) =>
            link.getAttribute("href") ===
            `/${role.toLowerCase()}/payment-attempts`,
        ),
      ).toBe(true);
    },
  );
});

describe("US-68 bước 9 – route trang kết quả VNPAY", () => {
  it("US-68-TC05 (UI): MEMBER vào /member/vnpay-result?attempt=… thấy trang kết quả và hỏi đúng attempt", async () => {
    asRole("MEMBER");
    window.history.replaceState(
      null,
      "",
      `/member/vnpay-result?attempt=${attemptId}&vnp_ResponseCode=00`,
    );
    render(<App />);
    expect(
      await screen.findByRole("heading", { name: "Kết quả thanh toán VNPAY" }),
    ).toBeDefined();
    expect(paths).toContain(`/me/payment-attempts/${attemptId}`);
  });
});
