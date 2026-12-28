import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import { ApiError, apiClient } from "../../api/client";
import { resolveReturnTo } from "../auth/auth.routes";
import { shopApi } from "../shop/shop.api";
import { stockReceiptsApi } from "../stock/stock-receipts.api";
import { InventoryPage } from "./InventoryPage";
import {
  inventoryApi,
  type InventoryBalance,
  type Movement,
  type MovementPage,
} from "./inventory.api";

const id = "a".repeat(24),
  sourceId = "b".repeat(24);
const balance: InventoryBalance = {
  productId: id,
  categoryId: "c".repeat(24),
  sku: "WATER",
  name: "Nước",
  productStatus: "INACTIVE",
  effectiveActive: false,
  inventoryState: "VALID",
  onHand: 10,
  reserved: 3,
  available: 7,
  version: 2,
  asOf: "2026-11-15T00:00:00Z",
};
const movement: Movement = {
  id: "d".repeat(24),
  productId: id,
  sequence: 2,
  kind: "RECEIPT_POST",
  skuSnapshot: "WATER",
  nameSnapshot: "Tên lúc nhập",
  onHandDelta: 5,
  reservedDelta: 0,
  beforeOnHand: 5,
  beforeReserved: 3,
  afterOnHand: 10,
  afterReserved: 3,
  createdAt: "2026-11-01T17:00:00Z",
  sourceType: "STOCK_RECEIPT",
  sourceId,
  sourceCode: "RCV_TEST",
  sourcePath: `/stock-receipts/${sourceId}`,
  asOf: balance.asOf,
};
const page = {
  items: [balance],
  page: 1,
  limit: 20,
  total: 1,
  totalPages: 1,
  asOf: balance.asOf,
};
const history: MovementPage = {
  items: [movement],
  page: 1,
  limit: 20,
  total: 1,
  totalPages: 1,
  range: {
    fromDate: "2026-10-17",
    toDate: "2026-11-15",
    timeZone: "Asia/Ho_Chi_Minh",
  },
  asOf: balance.asOf,
};
const show = () =>
  render(
    <MemoryRouter initialEntries={["/staff/inventory"]}>
      <InventoryPage />
    </MemoryRouter>,
  );
beforeEach(() => {
  vi.spyOn(inventoryApi, "list").mockResolvedValue(page);
  vi.spyOn(inventoryApi, "detail").mockResolvedValue(balance);
  vi.spyOn(inventoryApi, "history").mockResolvedValue(history);
  vi.spyOn(inventoryApi, "movement").mockResolvedValue(movement);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.pushState({}, "", "/");
});
// Giao diện mới (18/12): sổ biến động nằm ở tab "Biến động"; nút "Xem biến động WATER" trên dòng số dư mở thẳng tab này.
async function openMovements() {
  await userEvent.click(
    await screen.findByRole("button", { name: "Xem biến động WATER" }),
  );
}

describe("US-37 TC14: inventory UI, historical snapshots, loading/error/empty and protected source navigation", () => {
  it("chọn tên danh mục qua các trang và giữ lọc ID danh mục ngừng bán", async () => {
    const oldId = "e".repeat(24);
    vi.spyOn(shopApi, "listCategories")
      .mockResolvedValueOnce({
        items: [],
        page: 1,
        limit: 100,
        total: 101,
        totalPages: 2,
      })
      .mockResolvedValueOnce({
        items: [{ id: balance.categoryId, name: "Đồ uống" }],
        page: 2,
        limit: 100,
        total: 101,
        totalPages: 2,
      });
    show();
    await userEvent.click(screen.getByRole("button", { name: "Bộ lọc" }));
    const select = screen.getByLabelText("Chọn danh mục theo tên");
    fireEvent.focus(select);
    await screen.findByRole("option", { name: "Đồ uống" });
    await userEvent.selectOptions(select, balance.categoryId);
    await userEvent.click(screen.getByRole("button", { name: "Áp dụng" }));
    expect(inventoryApi.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ categoryId: balance.categoryId }),
      expect.any(AbortSignal),
    );
    await userEvent.click(screen.getByRole("button", { name: "Bộ lọc" }));
    fireEvent.change(screen.getByLabelText(/Mã danh mục/), {
      target: { value: oldId },
    });
    await userEvent.click(screen.getByRole("button", { name: "Áp dụng" }));
    expect(inventoryApi.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ categoryId: oldId }),
      expect.any(AbortSignal),
    );
  });
  it("shows current balances, inactive status, submits literal filters and handles empty/error/retry", async () => {
    show();
    expect(screen.getByRole("status").textContent).toContain(
      "Đang tải tồn kho",
    );
    const row = (
      await screen.findByRole("button", { name: "Xem số dư WATER" })
    ).closest("tr")!;
    expect(within(row).getByText("Nước")).toBeDefined();
    expect(within(row).getByText("10")).toBeDefined();
    expect(within(row).getByText("3")).toBeDefined();
    expect(within(row).getByText("7")).toBeDefined();
    expect(within(row).getByText("Đang ngừng bán")).toBeDefined();
    expect(screen.queryByRole("button", { name: /Sửa tồn/ })).toBeNull();
    vi.mocked(inventoryApi.list).mockResolvedValueOnce({
      ...page,
      items: [],
      total: 0,
      totalPages: 0,
    });
    fireEvent.change(screen.getByLabelText("Tìm SKU / tên sản phẩm"), {
      target: { value: " WATER.* " },
    });
    await userEvent.click(screen.getByRole("button", { name: "Bộ lọc" }));
    fireEvent.change(screen.getByLabelText("Trạng thái sản phẩm"), {
      target: { value: "INACTIVE" },
    });
    fireEvent.change(screen.getByLabelText("Tình trạng tồn"), {
      target: { value: "ERROR" },
    });
    await userEvent.click(screen.getByRole("button", { name: "Áp dụng" }));
    await screen.findByText("Không có sản phẩm phù hợp.");
    expect(inventoryApi.list).toHaveBeenLastCalledWith(
      expect.objectContaining({
        q: "WATER.*",
        productStatus: "INACTIVE",
        stockState: "ERROR",
        page: 1,
      }),
      expect.any(AbortSignal),
    );
    vi.mocked(inventoryApi.list).mockRejectedValueOnce(
      new ApiError("Kho tạm không sẵn sàng", 503),
    );
    await userEvent.click(screen.getByRole("button", { name: "Tải lại kho" }));
    await screen.findByRole("alert");
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    await screen.findByRole("button", { name: "Xem số dư WATER" });
  });
  it.each(["MISSING", "INCONSISTENT"] as const)(
    "warns %s and displays unknown balances as dashes, never fabricated zero",
    async (inventoryState) => {
      const invalid = {
        ...balance,
        inventoryState,
        onHand: null,
        reserved: null,
        available: null,
        version: null,
      };
      vi.mocked(inventoryApi.list).mockResolvedValue({
        ...page,
        items: [invalid],
      });
      vi.mocked(inventoryApi.detail).mockResolvedValue(invalid);
      show();
      await userEvent.click(
        await screen.findByRole("button", { name: "Xem số dư WATER" }),
      );
      await screen.findByText(/Dữ liệu kho cần đối chiếu/);
      // Hộp thoại số dư: tồn thực tế, đang giữ, khả dụng, phiên bản đều là "—".
      expect(
        within(
          screen.getByRole("dialog", { name: "Chi tiết · WATER" }),
        ).getAllByText("—"),
      ).toHaveLength(4);
    },
  );
  it("keeps current balance independent of period/page, preserves stored before/after and opens the exact allowlisted source", async () => {
    vi.mocked(inventoryApi.history).mockResolvedValue({
      ...history,
      total: 21,
      totalPages: 2,
    });
    show();
    await openMovements();
    await screen.findByRole("button", { name: "Xem biến động 2" });
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "SPAN" && element.textContent === "Khả dụng: 7",
      ),
    ).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Bộ lọc" }));
    fireEvent.change(screen.getByLabelText("Từ ngày biến động"), {
      target: { value: "2026-11-01" },
    });
    fireEvent.change(screen.getByLabelText("Đến ngày biến động"), {
      target: { value: "2026-11-01" },
    });
    await userEvent.click(screen.getByRole("button", { name: "Áp dụng" }));
    await waitFor(() =>
      expect(inventoryApi.history).toHaveBeenLastCalledWith(
        id,
        expect.objectContaining({
          fromDate: "2026-11-01",
          toDate: "2026-11-01",
          page: 1,
        }),
        expect.any(AbortSignal),
      ),
    );
    await userEvent.click(
      within(
        screen.getByRole("navigation", { name: "Phân trang biến động kho" }),
      ).getByRole("button", { name: "Trang sau" }),
    );
    await waitFor(() =>
      expect(inventoryApi.history).toHaveBeenLastCalledWith(
        id,
        expect.objectContaining({ page: 2 }),
        expect.any(AbortSignal),
      ),
    );
    // Số dư hiện tại không đổi theo kỳ/trang lọc.
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "SPAN" && element.textContent === "Khả dụng: 7",
      ),
    ).toBeDefined();
    await userEvent.click(
      await screen.findByRole("button", { name: "Xem biến động 2" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Chi tiết · #2" });
    // Tồn trước/sau lấy đúng snapshot đã lưu của biến động.
    expect(within(dialog).getByText("5 (giữ 3)")).toBeDefined();
    expect(within(dialog).getByText("10 (giữ 3)")).toBeDefined();
    const link = within(dialog).getByRole("link", {
      name: "Mở nghiệp vụ nguồn",
    });
    expect(link.getAttribute("href")).toBe(
      `/staff/stock-receipts?documentId=${sourceId}`,
    );
    expect(screen.queryByText(/VND/)).toBeNull();
  });
  it("handles empty history and failed detail/history loads with retry; refreshes data on window focus", async () => {
    vi.mocked(inventoryApi.history).mockRejectedValueOnce(
      new ApiError("Không tải được sổ"),
    );
    vi.mocked(inventoryApi.detail).mockRejectedValueOnce(
      new ApiError("Không tải được số dư"),
    );
    show();
    await openMovements();
    await screen.findByText("Không tải được sổ");
    // Giao diện mới: đọc số dư lỗi thì giữ số dư vừa đọc từ danh sách (không quy về 0).
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "SPAN" && element.textContent === "Khả dụng: 7",
      ),
    ).toBeDefined();
    vi.mocked(inventoryApi.history).mockResolvedValue({
      ...history,
      items: [],
      total: 0,
      totalPages: 0,
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Tải lại biến động" }),
    );
    await screen.findByText("Chưa có biến động trong kỳ đã chọn.");
    const count = vi.mocked(inventoryApi.list).mock.calls.length;
    fireEvent(window, new Event("focus"));
    await waitFor(() =>
      expect(inventoryApi.list).toHaveBeenCalledTimes(count + 1),
    );
  });
  it("never renders a foreign/untrusted source URL", async () => {
    vi.mocked(inventoryApi.movement).mockResolvedValue({
      ...movement,
      sourcePath: "https://untrusted.invalid/cost",
    });
    show();
    await openMovements();
    await userEvent.click(
      await screen.findByRole("button", { name: "Xem biến động 2" }),
    );
    await screen.findByRole("dialog", { name: "Chi tiết · #2" });
    expect(
      screen.queryByRole("link", { name: "Mở nghiệp vụ nguồn" }),
    ).toBeNull();
  });
  it.each(["/admin", "/staff"])(
    "opens verified ISSUE source only for Admin (%s)",
    async (home) => {
      vi.mocked(inventoryApi.movement).mockResolvedValue({
        ...movement,
        kind: "ISSUE_POST",
        sourceType: "STOCK_ISSUE",
        sourcePath: `/stock-issues/${sourceId}`,
      });
      render(
        <MemoryRouter initialEntries={[`${home}/inventory`]}>
          <InventoryPage />
        </MemoryRouter>,
      );
      await openMovements();
      await userEvent.click(
        await screen.findByRole("button", { name: "Xem biến động 2" }),
      );
      await screen.findByRole("dialog", { name: "Chi tiết · #2" });
      const link = screen.queryByRole("link", { name: "Mở nghiệp vụ nguồn" });
      if (home === "/admin")
        expect(link?.getAttribute("href")).toBe(
          `/admin/stock-issues?documentId=${sourceId}`,
        );
      else expect(link).toBeNull();
    },
  );
  it.each(["/admin", "/staff"])(
    "opens verified ADJUSTMENT source only for Admin (%s)",
    async (home) => {
      vi.mocked(inventoryApi.movement).mockResolvedValue({
        ...movement,
        kind: "ADJUSTMENT_POST",
        sourceType: "STOCK_ADJUST",
        sourcePath: `/stock-adjustments/${sourceId}`,
      });
      render(
        <MemoryRouter initialEntries={[`${home}/inventory`]}>
          <InventoryPage />
        </MemoryRouter>,
      );
      await openMovements();
      await userEvent.click(
        await screen.findByRole("button", { name: "Xem biến động 2" }),
      );
      await screen.findByRole("dialog", { name: "Chi tiết · #2" });
      const link = screen.queryByRole("link", { name: "Mở nghiệp vụ nguồn" });
      if (home === "/admin")
        expect(link?.getAttribute("href")).toBe(
          `/admin/stock-adjustments?documentId=${sourceId}`,
        );
      else expect(link).toBeNull();
    },
  );
  it.each(["MEMBER", "TRAINER"] as const)(
    "rejects %s before issuing any inventory reads",
    async (roleCode) => {
      authenticate(roleCode);
      for (const path of ["/staff/inventory", "/admin/inventory"]) {
        window.history.pushState({}, "", path);
        render(<App />);
        await screen.findByRole("heading", { name: "Không có quyền truy cập" });
        cleanup();
      }
      expect(inventoryApi.list).not.toHaveBeenCalled();
    },
  );
  it.each(["STAFF", "ADMIN"] as const)(
    "supports %s routes/returnTo and respects source endpoint 403",
    async (roleCode) => {
      authenticate(roleCode);
      const home = `/${roleCode.toLowerCase()}`,
        path = `${home}/inventory`;
      expect(resolveReturnTo(path, roleCode)).toBe(path);
      window.history.pushState({}, "", path);
      render(<App />);
      await screen.findByRole("button", { name: "Xem số dư WATER" });
      cleanup();
      vi.spyOn(stockReceiptsApi, "detail").mockRejectedValue(
        new ApiError("Không có quyền xem phiếu nguồn", 403),
      );
      vi.spyOn(stockReceiptsApi, "list").mockResolvedValue({
        items: [],
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
      });
      window.history.pushState(
        {},
        "",
        `${home}/stock-receipts?documentId=${sourceId}`,
      );
      render(<App />);
      await screen.findByText("Không có quyền xem phiếu nguồn");
      expect(stockReceiptsApi.detail).toHaveBeenCalledWith(
        sourceId,
        expect.any(AbortSignal),
      );
      expect(screen.queryByText(/5.000 VND/)).toBeNull();
    },
  );
});
function authenticate(roleCode: "STAFF" | "ADMIN" | "MEMBER" | "TRAINER") {
  vi.spyOn(apiClient, "getSnapshot").mockReturnValue({
    status: "authenticated",
    user: { id, fullName: "Test", phone: "0901234567", roleCode },
  });
  vi.spyOn(apiClient, "subscribe").mockImplementation(() => () => {});
  vi.spyOn(apiClient, "restore").mockResolvedValue();
  vi.spyOn(apiClient, "request").mockResolvedValue({
    unreadCount: 0,
    items: [],
  });
}
