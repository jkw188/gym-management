import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClient, ApiError } from "../../api/client";
import { ReturnsPage } from "./ReturnsPage";
import { returnsApi } from "./returns.api";
import { RefundPayout } from "../refunds/RefundPayout";
import { RefundsPage } from "../refunds/RefundsPage";
import { refundsApi, type RefundDetail } from "../refunds/refunds.api";
import { resolveReturnTo } from "../auth/auth.routes";

const id = "a".repeat(24),
  itemId = "b".repeat(24),
  refundId = "c".repeat(24);
const eligibility = {
  id,
  code: `ORD-${id}`,
  channel: "POS",
  status: "COMPLETED",
  version: 3,
  fulfilledAt: "2026-11-16T10:00:00Z",
  returnDeadline: "2026-11-22T17:00:00Z",
  eligible: true,
  items: [
    {
      id: itemId,
      name: "Sản phẩm gốc",
      sku: "SKU1",
      quantity: 2,
      remaining: 1,
      unitPrice: "25000",
    },
  ],
};
const refund: RefundDetail = {
  id: refundId,
  orderId: id,
  paymentId: itemId,
  returnId: id,
  source: "RETURN",
  reference: `RF:${refundId}`,
  amount: "25000",
  status: "PENDING",
  version: 0,
  createdAt: "2026-11-16T10:00:00Z",
  refundedAt: null,
  createdBy: id,
  actorType: "USER",
  orderCode: eligibility.code,
  cancellationReason: null,
  cancelledAt: null,
  payment: null,
};
beforeEach(() => {
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
});
async function fillReturn() {
  fireEvent.change(screen.getByLabelText("ID đơn gốc"), {
    target: { value: id },
  });
  await userEvent.click(screen.getByRole("button", { name: "Tìm đơn gốc" }));
  await screen.findByText(/Còn trả: 1\/2/);
  fireEvent.change(screen.getByLabelText("Số nhận SKU1"), {
    target: { value: "1" },
  });
  fireEvent.change(screen.getByLabelText("Tình trạng SKU1"), {
    target: { value: "Hộp bị hỏng, không bán lại được" },
  });
  fireEvent.change(screen.getByLabelText("Lý do nhận trả"), {
    target: { value: "Khách yêu cầu trả sau khi kiểm hàng" },
  });
  await userEvent.click(
    screen.getByLabelText("Đã thực nhận và kiểm tra tình trạng từng sản phẩm"),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Xác nhận nhận hàng" }),
  );
}
async function fillPayout() {
  fireEvent.change(
    screen.getByLabelText("Bằng chứng đối soát (10–500 ký tự) *"),
    { target: { value: "Đã kiểm tra phiếu chi thực tế" } },
  );
  fireEvent.change(screen.getByLabelText("Thời điểm thực chi (VN) *"), {
    target: { value: "2026-11-17T09:00" },
  });
  fireEvent.change(screen.getByLabelText("Số phiếu chi *"), {
    target: { value: "PC-0001" },
  });
  await userEvent.click(
    screen.getByLabelText(
      "Đã xác minh tiền được trả thật, chứng từ chưa dùng cho khoản khác",
    ),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Xác nhận đã hoàn tiền" }),
  );
}
describe("US46 UI", () => {
  it.each([
    [
      "SUCCEEDED",
      "SUCCEEDED",
      { open: 0, failed: 0 },
      "VNPay đã xác nhận hoàn tiền thành công.",
      "Đã hoàn",
    ],
    [
      "UNKNOWN",
      "PENDING",
      { open: 1, failed: 0 },
      "Chưa xác minh được kết quả hoàn tiền từ VNPay.",
      "Chờ hoàn",
    ],
    [
      "FAILED",
      "PENDING",
      { open: 0, failed: 1 },
      "VNPay đã từ chối lệnh hoàn.",
      "Chờ hoàn",
    ],
  ])(
    "TC_NV11: hiển thị kết quả %s và tải lại chi tiết nghĩa vụ",
    async (status, refundStatus, vnpay, message, label) => {
      const pending = {
        ...refund,
        source: "LATE_GATEWAY_PAYMENT",
        vnpay: { open: 0, failed: 0 },
      };
      const request = vi
        .spyOn(apiClient, "request")
        .mockResolvedValueOnce(pending)
        .mockResolvedValueOnce({
          refundId,
          attemptId: itemId,
          status,
          refundStatus,
        })
        .mockResolvedValueOnce({ ...pending, status: refundStatus, vnpay });
      render(
        <MemoryRouter initialEntries={[`/staff/refunds?refundId=${refundId}`]}>
          <RefundsPage />
        </MemoryRouter>,
      );
      expect(
        screen.queryByRole("button", { name: "Xác nhận đã chi" }),
      ).toBeNull();
      await userEvent.click(
        await screen.findByRole("button", { name: "Gửi lệnh hoàn qua VNPay" }),
      );
      expect(
        await screen.findByText((text) => text.startsWith(message)),
      ).toBeTruthy();
      expect(
        await screen.findByText(label, { selector: ".gm-chip" }),
      ).toBeTruthy();
      expect(request.mock.calls[1]).toEqual([
        `/refunds/${refundId}/vnpay-refund`,
        { method: "POST", headers: { "Idempotency-Key": expect.any(String) } },
      ]);
      expect(request.mock.calls[2][0]).toBe(`/refunds/${refundId}`);
      if (status === "FAILED")
        expect(
          screen.getByRole("button", { name: "Xác nhận đã chi" }),
        ).toBeTruthy();
      else
        expect(
          screen.queryByRole("button", { name: "Gửi lệnh hoàn qua VNPay" }),
        ).toBeNull();
    },
  );

  it("TC_NV11: giữ Idempotency-Key khi chưa nhận được phản hồi", async () => {
    const request = vi
      .spyOn(apiClient, "request")
      .mockRejectedValueOnce(new ApiError("Mất phản hồi"))
      .mockResolvedValueOnce({
        refundId,
        attemptId: itemId,
        status: "UNKNOWN",
        refundStatus: "PENDING",
      });
    render(
      <RefundPayout
        refund={{ ...refund, source: "EXCESS_GATEWAY_PAYMENT" }}
        onChanged={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Gửi lệnh hoàn qua VNPay" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Gửi lại cùng yêu cầu VNPay" }),
    );
    expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
  });

  it("tự tải điều kiện trả hàng và lọc lịch sử theo đơn từ liên kết", async () => {
    const history = vi
      .spyOn(returnsApi, "list")
      .mockResolvedValue({ items: [], total: 0, totalPages: 0 });
    const find = vi
      .spyOn(returnsApi, "eligibility")
      .mockResolvedValue(eligibility);
    render(
      <MemoryRouter initialEntries={[`/staff/returns?orderId=${id}`]}>
        <ReturnsPage />
      </MemoryRouter>,
    );
    await screen.findByText(/Còn trả: 1\/2/);
    expect(screen.getByLabelText("ID đơn gốc")).toHaveProperty("value", id);
    expect(find).toHaveBeenCalledWith(id, expect.any(AbortSignal));
    // Giao diện mới: lịch sử nằm ở thẻ "Lịch sử", mở thẻ mới tải (vẫn lọc theo đơn từ liên kết).
    await userEvent.click(screen.getByRole("button", { name: "Lịch sử" }));
    await waitFor(() => expect(history).toHaveBeenCalled());
    expect(history).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: id }),
      expect.any(AbortSignal),
    );
  });
  it("Sửa lỗi chạy thử: dán mã ORD-… đang hiện trên màn hình vẫn tìm được đơn", async () => {
    const find = vi
      .spyOn(returnsApi, "eligibility")
      .mockResolvedValue(eligibility);
    render(
      <MemoryRouter initialEntries={["/staff/returns"]}>
        <ReturnsPage />
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByLabelText("ID đơn gốc"), {
      target: { value: ` ORD-${id} ` },
    });
    fireEvent.submit(screen.getByLabelText("ID đơn gốc").closest("form")!);
    await screen.findByText(/Còn trả: 1\/2/);
    expect(find).toHaveBeenCalledWith(id);
  });
  it("Sửa lỗi chạy thử: đơn đã trả hết thì không hiện form nhận trả", async () => {
    vi.spyOn(returnsApi, "eligibility").mockResolvedValue({
      ...eligibility,
      items: [{ ...eligibility.items[0], remaining: 0 }],
    });
    render(
      <MemoryRouter initialEntries={[`/staff/returns?orderId=${id}`]}>
        <ReturnsPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Đơn đã trả hết/)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Xác nhận nhận hàng" }),
    ).toBeNull();
  });
  it("Sửa lỗi chạy thử: trang hoàn tiền ghi rõ đang xem gì; mã RF: mở chi tiết; mã sai báo tại chỗ, bảng còn nguyên", async () => {
    const list = vi
      .spyOn(refundsApi, "list")
      .mockResolvedValue({ items: [refund], total: 1, totalPages: 1 });
    const detail = vi.spyOn(refundsApi, "detail").mockResolvedValue(refund);
    render(
      <MemoryRouter initialEntries={["/staff/refunds"]}>
        <RefundsPage />
      </MemoryRouter>,
    );
    expect(
      await screen.findByText(/Đang xem: Chờ hoàn · 30 ngày gần nhất/),
    ).toBeTruthy();
    const search = screen.getByLabelText("ID đơn");
    const find = (value: string) => {
      fireEvent.change(search, { target: { value } });
      fireEvent.submit(search.closest("form")!);
    };
    await screen.findByText(/Trả hàng/);
    find("RF:123");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Mã chưa đúng",
    );
    expect(screen.getByText(/Trả hàng/)).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(1);
    find(`RF:${refundId}`);
    await screen.findByRole("heading", { name: `Chi tiết · RF:${refundId}` });
    expect(detail).toHaveBeenCalledWith(refundId);
    expect(list).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
    fireEvent.click(screen.getByRole("button", { name: "Xem mọi trạng thái" }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "" }),
        expect.any(AbortSignal),
      ),
    );
    expect(screen.getByText(/Đang xem: Tất cả trạng thái/)).toBeTruthy();
  });
  it("routes only Staff/Admin to returns", () => {
    expect(resolveReturnTo("/staff/returns", "STAFF")).toBe("/staff/returns");
    expect(resolveReturnTo("/admin/returns", "ADMIN")).toBe("/admin/returns");
    expect(resolveReturnTo("/staff/returns", "MEMBER")).toBe("/member");
  });
  it("receives actual condition with snapshot version, keeps goods and money wording separate", async () => {
    vi.spyOn(returnsApi, "list").mockResolvedValue({
      items: [],
      total: 0,
      totalPages: 0,
    });
    vi.spyOn(returnsApi, "eligibility").mockResolvedValue(eligibility);
    const send = vi
      .spyOn(apiClient, "request")
      .mockResolvedValue({
        returnId: id,
        refundId,
        amount: "25000",
        refundState: "PENDING",
        movementIds: [],
        orderVersion: 4,
      });
    render(
      <MemoryRouter initialEntries={["/staff/returns"]}>
        <ReturnsPage />
      </MemoryRouter>,
    );
    await screen.findByLabelText("ID đơn gốc");
    await fillReturn();
    await screen.findByText(
      "Đã nhận hàng trả. Khoản hoàn được đối soát và xác minh thực chi riêng.",
    );
    expect(
      screen
        .getByRole("link", { name: "Mở nghĩa vụ hoàn tiền" })
        .getAttribute("href"),
    ).toBe(`/staff/refunds?refundId=${refundId}`);
    expect(send).toHaveBeenCalledOnce();
    const input = send.mock.calls[0][1]!;
    expect(JSON.parse(input.body as string)).toMatchObject({
      version: 3,
      items: [
        {
          orderItemId: itemId,
          quantity: 1,
          restockable: false,
          conditionNote: "Hộp bị hỏng, không bán lại được",
        },
      ],
    });
    expect(sessionStorage.length).toBe(0);
  });
  it("lost response/remount/lookup404 retains original version, target and key", async () => {
    const request = vi
      .spyOn(apiClient, "request")
      .mockRejectedValueOnce(new ApiError("Mất phản hồi"))
      .mockRejectedValueOnce(new ApiError("Chưa thấy kết quả", 404))
      .mockResolvedValueOnce({ id: refundId });
    const changed = vi.fn().mockResolvedValue(undefined);
    render(<RefundPayout refund={refund} onChanged={changed} />);
    await fillPayout();
    await screen.findByText("Mất phản hồi");
    const first = request.mock.calls[0];
    expect(JSON.parse(first[1]!.body as string)).toMatchObject({
      version: 0,
      paidOutAt: "2026-11-17T02:00:00.000Z",
      amount: "25000",
      cashVoucherReference: "PC-0001",
    });
    cleanup();
    render(
      <RefundPayout refund={{ ...refund, version: 8 }} onChanged={changed} />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Tra cứu kết quả" }),
    );
    await screen.findByText("Chưa thấy kết quả");
    expect(sessionStorage.length).toBe(1);
    await userEvent.click(
      screen.getByRole("button", { name: "Gửi lại cùng yêu cầu" }),
    );
    await screen.findByText("Đã xác minh thực chi hoàn tiền.");
    expect(request.mock.calls[2]).toEqual(first);
    expect(changed).toHaveBeenCalledOnce();
  });
  it.each([401, 403])(
    "auth %s prevents replay and preserves unresolved key",
    async (status) => {
      vi.spyOn(apiClient, "request").mockRejectedValue(
        new ApiError("Phiên hoặc quyền đã đổi", status),
      );
      render(<RefundPayout refund={refund} onChanged={vi.fn()} />);
      await fillPayout();
      await screen.findByText("Phiên hoặc quyền đã đổi");
      expect(
        screen.getByRole("button", { name: "Gửi lại cùng yêu cầu" }),
      ).toHaveProperty("disabled", true);
      expect(sessionStorage.length).toBe(1);
    },
  );
  it("clears previous actor evidence when account changes", async () => {
    let actor = "old";
    const listeners = new Set<() => void>();
    let auth = {
      ...apiClient.getSnapshot(),
      user: { id: actor } as NonNullable<
        ReturnType<typeof apiClient.getSnapshot>["user"]
      >,
    };
    vi.spyOn(apiClient, "getSnapshot").mockImplementation(() => auth);
    vi.spyOn(apiClient, "subscribe").mockImplementation((listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    });
    vi.spyOn(returnsApi, "list").mockResolvedValue({
      items: [],
      total: 0,
      totalPages: 0,
    });
    vi.spyOn(returnsApi, "eligibility").mockResolvedValue(eligibility);
    render(
      <MemoryRouter initialEntries={["/staff/returns"]}>
        <ReturnsPage />
      </MemoryRouter>,
    );
    await screen.findByLabelText("ID đơn gốc");
    fireEvent.change(screen.getByLabelText("ID đơn gốc"), {
      target: { value: id },
    });
    await userEvent.click(screen.getByRole("button", { name: "Tìm đơn gốc" }));
    await screen.findByText(/Còn trả: 1\/2/);
    fireEvent.change(screen.getByLabelText("Tình trạng SKU1"), {
      target: { value: "Nội dung chỉ nhân viên cũ thấy" },
    });
    act(() => {
      actor = "new";
      auth = { ...auth, user: { ...auth.user, id: actor } };
      listeners.forEach((listener) => listener());
    });
    await waitFor(() =>
      expect(
        screen.queryByDisplayValue("Nội dung chỉ nhân viên cũ thấy"),
      ).toBeNull(),
    );
  });
});
