import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiError } from "../../api/client";
import { OrderCancellation } from "./OrderCancellation";
import { cancellationApi, type CancelResult } from "./order-cancellation.api";
import { MyOrdersPage } from "./MyOrdersPage";
import {
  myOrdersApi,
  type OwnOrderDetail,
  type OwnOrderListItem,
} from "./my-orders.api";
import { orderMoney } from "./orders.api";
import { MemoryRouter } from "react-router-dom";
import { RefundsPage } from "../refunds/RefundsPage";
import { refundsApi } from "../refunds/refunds.api";
import { resolveReturnTo } from "../auth/auth.routes";

const target = {
  id: "a".repeat(24),
  status: "PENDING",
  version: 2,
  total: "50000",
  transactionStatus: "SETTLED",
  reservationState: "HELD",
  refunds: [],
};
const result: CancelResult = {
  id: target.id,
  code: `ORD-${target.id}`,
  status: "CANCELLED",
  version: 3,
  reservationState: "RELEASED",
  cancelledAt: "2035-11-14T17:00:00Z",
  transactionStatus: "SETTLED",
  refundState: "PENDING",
  refundAmount: "50000",
  refundId: "b".repeat(24),
  notificationState: "STORED",
};
beforeEach(() => {
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
});
// Nhân viên hủy hộ phải tích ô xác nhận; Member (own) thì không có ô này.
const confirm = async (own = false) => {
  await userEvent.type(
    screen.getByLabelText("Lý do hủy"),
    "  Khách yêu cầu hủy toàn bộ đơn  ",
  );
  if (own) expect(screen.queryByRole("checkbox")).toBeNull();
  else
    await userEvent.click(
      screen.getByLabelText("Tôi xác nhận hủy toàn bộ đơn chưa bàn giao"),
    );
  await userEvent.click(
    screen.getByRole("button", { name: "Xác nhận hủy đơn" }),
  );
};
describe("US-45 TC16: deliberate cancel, immutable recovery keys and financial wording", () => {
  it("returns to the requested own-order/refund route after login and restricts other roles", () => {
    expect(resolveReturnTo("/member/orders?page=2", "MEMBER")).toBe(
      "/member/orders?page=2",
    );
    expect(resolveReturnTo("/staff/refunds", "STAFF")).toBe("/staff/refunds");
    expect(resolveReturnTo("/admin/refunds", "ADMIN")).toBe("/admin/refunds");
    expect(resolveReturnTo("/staff/refunds", "MEMBER")).toBe("/member");
  });
  it("member: requires reason (no acknowledgement checkbox), prevents double submit and labels pending refund correctly", async () => {
    let finish!: (value: CancelResult) => void;
    const send = vi.spyOn(cancellationApi, "send").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const changed = vi.fn().mockResolvedValue(undefined),
      lock = vi.fn();
    render(
      <OrderCancellation
        order={target}
        own
        onLockedChange={lock}
        onChanged={changed}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Xác nhận hủy đơn" }),
    ).toHaveProperty("disabled", true);
    await confirm(true);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]).toEqual([
      target.id,
      {
        key: expect.any(String),
        operation: "ORDER_CANCEL_OWN",
        body: { version: 2, reason: "Khách yêu cầu hủy toàn bộ đơn" },
      },
    ]);
    expect(
      screen.queryByRole("button", { name: "Xác nhận hủy đơn" }),
    ).toBeNull();
    finish(result);
    await screen.findByText(/Đã hủy đơn.*Chờ hoàn/);
    expect(changed).toHaveBeenCalledOnce();
    expect(sessionStorage.length).toBe(0);
    expect(screen.queryByText(/Đã hoàn/)).toBeNull();
    expect(screen.queryByLabelText(/Tham chiếu ngân hàng/)).toBeNull();
  });
  it("network loss and lookup404 keep the original payload across remount; replay uses the same key", async () => {
    const send = vi
      .spyOn(cancellationApi, "send")
      .mockRejectedValueOnce(new ApiError("Mất phản hồi"))
      .mockResolvedValueOnce(result);
    const lookup = vi
      .spyOn(cancellationApi, "lookup")
      .mockRejectedValue(
        new ApiError(
          "Chưa thấy kết quả",
          404,
          undefined,
          undefined,
          undefined,
          "OPERATION_UNKNOWN",
        ),
      );
    const changed = vi.fn().mockResolvedValue(undefined);
    render(
      <OrderCancellation
        order={target}
        onLockedChange={vi.fn()}
        onChanged={changed}
      />,
    );
    await confirm();
    await screen.findByText("Mất phản hồi");
    const first = send.mock.calls[0][1];
    cleanup();
    render(
      <OrderCancellation
        order={{ ...target, version: 5 }}
        onLockedChange={vi.fn()}
        onChanged={changed}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Tra cứu kết quả" }),
    );
    await screen.findByText("Chưa thấy kết quả");
    expect(lookup).toHaveBeenCalledWith(first);
    expect(sessionStorage.length).toBe(1);
    await userEvent.click(screen.getByRole("button", { name: "Gửi lại" }));
    await screen.findByText(/Đã hủy đơn/);
    expect(send.mock.calls[1][1]).toEqual(first);
  });
  it.each([401, 403])(
    "revoked auth %s keeps recovery key and prevents retry as a new command",
    async (status) => {
      vi.spyOn(cancellationApi, "send").mockRejectedValue(
        new ApiError("Phiên hoặc quyền đã thay đổi", status),
      );
      render(
        <OrderCancellation
          order={target}
          onLockedChange={vi.fn()}
          onChanged={vi.fn()}
        />,
      );
      await confirm();
      await screen.findByText("Phiên hoặc quyền đã thay đổi");
      expect(screen.getByRole("button", { name: "Gửi lại" })).toHaveProperty(
        "disabled",
        true,
      );
      expect(sessionStorage.length).toBe(1);
    },
  );
  it("completed order has no cancellation; cancelled order exposes a separate late transfer form with VN timestamp", async () => {
    const changed = vi.fn().mockResolvedValue(undefined),
      lock = vi.fn();
    const { rerender } = render(
      <OrderCancellation
        order={{ ...target, status: "COMPLETED", reservationState: "CONSUMED" }}
        onLockedChange={lock}
        onChanged={changed}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Xác nhận hủy đơn" }),
    ).toBeNull();
    rerender(
      <OrderCancellation
        order={{
          ...target,
          status: "CANCELLED",
          transactionStatus: "CANCELLED",
          reservationState: "RELEASED",
        }}
        onLockedChange={lock}
        onChanged={changed}
      />,
    );
    const send = vi
      .spyOn(cancellationApi, "send")
      .mockRejectedValue(
        new ApiError(
          "Cần đối soát khoản thu",
          409,
          undefined,
          undefined,
          undefined,
          "PAYMENT_REFERENCE_USED",
        ),
      );
    fireEvent.change(screen.getByLabelText("Mã tài khoản nhận *"), {
      target: { value: "GYM_MAIN" },
    });
    fireEvent.change(screen.getByLabelText("Tham chiếu ngân hàng *"), {
      target: { value: "BANK-REAL-REFERENCE" },
    });
    fireEvent.change(screen.getByLabelText("Thời điểm báo có (VN) *"), {
      target: { value: "2035-11-15T00:00" },
    });
    fireEvent.change(screen.getByLabelText("Căn cứ đối soát *"), {
      target: { value: "Đối soát chứng từ nhận tiền thật" },
    });
    await userEvent.click(
      screen.getByLabelText("Tôi đã đối chiếu chứng từ khoản chuyển thực tế"),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Ghi khoản muộn" }),
    );
    await screen.findByText("Cần đối soát khoản thu");
    expect(send.mock.calls[0][1]).toMatchObject({
      operation: "RETAIL_LATE_RECEIPT",
      body: {
        method: "TRANSFER",
        amount: "50000",
        receivedAt: "2035-11-14T17:00:00.000Z",
      },
    });
    // Giao diện mới bỏ đoạn nhắc dài; lỗi đối soát vẫn hiện và không tạo lệnh mới.
    expect(send).toHaveBeenCalledOnce();
  });
  // Cập nhật 20/11/2026 theo API US-42 1.0.1: trang Member đọc qua myOrdersApi, khoản hoàn là refundState/refundAmount (không còn refunds[]).
  // Ý của ca giữ nguyên: đơn đã thu hết hạn khi worker chưa chạy → hiện "Đã hết hạn giữ hàng"; tải lại sau khi hệ thống hủy → "Chờ hoàn", không lộ tham chiếu ngân hàng.
  it("member sees own expired held state and pending amount, with no bank reference", async () => {
    const item: OwnOrderListItem = {
      id: target.id,
      code: result.code,
      channel: "POS",
      status: "PENDING",
      transactionStatus: "SETTLED",
      total: "50000",
      reservationExpiresAt: result.cancelledAt,
      refundState: "NONE",
      createdAt: "2035-11-13T17:00:00Z",
    };
    const expired: OwnOrderDetail = {
      id: target.id,
      code: result.code,
      channel: "POS",
      status: "PENDING",
      version: 2,
      createdAt: item.createdAt,
      confirmedAt: null,
      fulfilledAt: null,
      cancelledAt: null,
      cancellationReason: null,
      reservationState: "HELD",
      reservationExpiresAt: result.cancelledAt,
      expired: true,
      cancelAllowed: true,
      paymentAllowed: false,
      preferredPaymentMethod: "CASH",
      recipientName: "Người nhận snapshot",
      recipientPhone: null,
      pickupLocation: "Quầy lễ tân",
      items: [],
      total: "50000",
      transactionStatus: "SETTLED",
      refundState: "NONE",
      refundAmount: "0",
      invoiceId: "c".repeat(24),
      asOf: result.cancelledAt,
    };
    const cancelled: OwnOrderDetail = {
      ...expired,
      status: "CANCELLED",
      version: 3,
      reservationState: "RELEASED",
      cancelledAt: result.cancelledAt,
      cancellationReason: "Hết hạn giữ hàng 24 giờ",
      cancelAllowed: false,
      refundState: "PENDING",
      refundAmount: "50000",
    };
    vi.spyOn(myOrdersApi, "list").mockResolvedValue({
      memberLinked: true,
      items: [item],
      page: 1,
      limit: 20,
      total: 1,
      totalPages: 1,
      asOf: result.cancelledAt,
    });
    vi.spyOn(myOrdersApi, "detail")
      .mockResolvedValueOnce(expired)
      .mockResolvedValue(cancelled);
    const instructions = vi.spyOn(myOrdersApi, "paymentInstructions");
    render(<MyOrdersPage />);
    await userEvent.click(
      await screen.findByRole("button", { name: `Xem ${item.code}` }),
    );
    await screen.findByText(/Đã hết hạn giữ hàng/);
    await userEvent.click(screen.getByRole("button", { name: "Tải lại đơn" }));
    await screen.findByText(/Chờ hoàn/);
    expect(screen.queryByLabelText(/Tham chiếu ngân hàng/)).toBeNull();
    expect(screen.queryByText(/Đã hết hạn giữ hàng/)).toBeNull();
    expect(screen.queryByText(/Đã hoàn/)).toBeNull();
    expect(instructions).not.toHaveBeenCalled();
  });
  it("refund queue supports empty/loading/detail and requires explicit US46 payout confirmation", async () => {
    const item = {
      id: result.refundId!,
      orderId: target.id,
      paymentId: "c".repeat(24),
      returnId: null,
      source: "CANCELLATION",
      reference: `RF:${result.refundId}`,
      amount: "50000",
      status: "PENDING",
      createdAt: result.cancelledAt,
      refundedAt: null,
    };
    const list = vi
      .spyOn(refundsApi, "list")
      .mockResolvedValueOnce({ items: [], total: 0, totalPages: 0 })
      .mockResolvedValueOnce({ items: [item], total: 1, totalPages: 1 });
    vi.spyOn(refundsApi, "detail").mockResolvedValue({
      ...item,
      createdBy: null,
      actorType: "SYSTEM",
      orderCode: result.code,
      cancellationReason: "Hết hạn giữ hàng",
      cancelledAt: result.cancelledAt,
      payment: null,
    });
    render(
      <MemoryRouter initialEntries={["/staff/refunds"]}>
        <RefundsPage />
      </MemoryRouter>,
    );
    await screen.findByText("Không có nghĩa vụ phù hợp.");
    await userEvent.click(screen.getByRole("button", { name: "Tải lại" }));
    await userEvent.click(
      await screen.findByRole("button", { name: `Xem ${item.reference}` }),
    );
    await screen.findByRole("heading", {
      name: `Chi tiết · ${item.reference}`,
    });
    expect(
      screen.getByRole("button", { name: "Xác nhận đã hoàn tiền" }),
    ).toHaveProperty("disabled", true);
    expect(list).toHaveBeenCalledTimes(2);
    // US-45-F04: nghĩa vụ chưa phải thực chi → "Đã hoàn" 0 và còn phải hoàn đủ số tiền.
    await waitFor(() =>
      expect(
        screen.getByText("Còn phải hoàn").nextElementSibling?.textContent,
      ).toContain(orderMoney(item.amount)),
    );
  });
});
