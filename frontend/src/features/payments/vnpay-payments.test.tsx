// Tầng kiểm thử frontend (Vitest, jsdom): US-68 bước 9 – nút thanh toán VNPAY, trang kết quả (poll hữu hạn, nhãn Sandbox),
// hàng đợi đối soát của Staff (TC05 phần giao diện, TC16/TC18 phần màn hình, F04, F11).
// Hợp đồng test đặt ra cho Builder (US-68 bước 9; spec không ghi tên file/nhãn nên test chốt các tên dưới đây):
//   src/features/payments/vnpay.api.ts – gọi backend qua apiClient.request:
//     POST /me/transactions/:id/vnpay-attempts   body ĐÚNG {version} + header Idempotency-Key → {attemptId, paymentUrl, expiresAt}
//     GET  /me/payment-attempts/:id               → {attemptId, status, transactionStatus, applicationState, refundState?, expiresAt}
//     GET  /payment-attempts?reconciliation=open  → {items:[{attemptId, transactionId, status, reconciliationState, expectedAmount, openCases:[{cause}]}], asOf}
//     POST /payment-attempts/:id/reconcile        body {} + header Idempotency-Key
//   src/features/payments/VnpayPayButton.tsx: export function VnpayPayButton({ transactionId, transactionVersion })
//     - nút "Thanh toán qua VNPAY"; bấm → tạo attempt rồi window.location.assign(paymentUrl); đang gửi thì nút bị khóa.
//     - 503 VNPAY_NOT_CONFIGURED → "VNPAY hiện không khả dụng"; 409 PAYMENT_IN_PROGRESS → "đang có một lần thanh toán VNPAY chờ kết quả";
//       409 QUOTE_EXPIRED / RESERVATION_EXPIRED → "đã hết hạn"; lỗi mạng → role="alert" + nút "Thử lại" gửi lại CÙNG Idempotency-Key.
//   src/features/payments/VnpayResultPage.tsx: export function VnpayResultPage() – route /member/vnpay-result?attempt=<id>
//     - luôn có nhãn "Sandbox"; chỉ đọc tham số `attempt`, KHÔNG đọc vnp_* trên URL (F04: Return không quyết định đã thu).
//     - poll GET /me/payment-attempts/:id mỗi 3 giây, tối đa 20 lần; dừng khi status SUCCEEDED/FAILED/EXPIRED hoặc
//       transactionStatus SETTLED/CANCELLED. Luôn có nút "Làm mới" (gọi lại một lần).
//     - đang chờ → "Đang xác minh"; SUCCEEDED + APPLIED → "Thanh toán thành công"; FAILED → "Thanh toán không thành công";
//       applicationState UNAPPLIED → "chưa được áp dụng" + refundState PENDING → "Chờ hoàn tiền";
//       thiếu `attempt` hoặc 404 → "Không tìm thấy lần thanh toán"; lỗi mạng → "Chưa xác minh được" (F11: không báo thất bại).
//   src/features/payments/ReconciliationQueuePage.tsx: export function ReconciliationQueuePage() – route /staff/payment-attempts
//     - tiêu đề h2 "Hàng đợi đối soát VNPay", nhãn "Sandbox"; mỗi attempt là một dòng có số tiền dạng 500.000,
//       nhãn case AMOUNT_MISMATCH "Lệch số tiền", LATE_PAYMENT "Tiền đến muộn", reconciliationState MANUAL "Cần xử lý tay";
//       nút "Đối soát" → POST reconcile (Idempotency-Key) rồi tải lại hàng đợi; rỗng → "Không có lần thanh toán cần đối soát".
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiClient } from "../../api/client";
import type { AuthSnapshot, AuthUser } from "../auth/auth.types";
import { ReconciliationQueuePage } from "./ReconciliationQueuePage";
import { VnpayPayButton } from "./VnpayPayButton";
import { VnpayResultPage } from "./VnpayResultPage";

const member: AuthUser = {
  id: "a".repeat(24),
  fullName: "Hội viên A",
  phone: "+84901234567",
  roleCode: "MEMBER",
};
const staff: AuthUser = {
  id: "e".repeat(24),
  fullName: "Nhân viên",
  phone: "+84900000000",
  roleCode: "STAFF",
};
const transactionId = "7".repeat(24);
const attemptId = "8".repeat(24);
const paymentUrl =
  "https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?vnp_TxnRef=abc&vnp_SecureHash=xyz";

type Call = {
  path: string;
  route: string;
  method: string;
  body?: Record<string, unknown>;
  headers: Headers;
};
type Handler = (call: Call) => unknown;

let snapshot: AuthSnapshot;
let calls: Call[];
let handlers: Record<string, Handler>;
let assign: ReturnType<typeof vi.fn>;
const originalLocation = window.location;

async function fakeServer(
  path: string,
  init: RequestInit | AbortSignal = {},
): Promise<unknown> {
  const options = init instanceof AbortSignal ? {} : init;
  const route = path.split("?")[0].replace(/[a-f0-9]{24}/g, ":id");
  const call: Call = {
    path,
    route,
    method: (options.method ?? "GET").toUpperCase(),
    body: options.body ? JSON.parse(String(options.body)) : undefined,
    headers: new Headers(options.headers),
  };
  calls.push(call);
  const handler = handlers[`${call.method} ${route}`];
  if (!handler)
    throw new Error(
      `Đường dẫn không có trong hợp đồng US-68 bước 9: ${call.method} ${path}`,
    );
  return handler(call);
}
const apiError = (status: number, errorCode: string, message = "Lỗi") =>
  new ApiError(message, status, "req-1", undefined, undefined, errorCode);
const networkError = () => new ApiError("Không kết nối được máy chủ.");
const callsTo = (method: string, route: string) =>
  calls.filter((call) => call.method === method && call.route === route);
const view = (extra: Record<string, unknown> = {}) => ({
  attemptId,
  status: "PENDING",
  transactionStatus: "PENDING",
  applicationState: "NONE",
  expiresAt: "2026-11-01T03:15:00.000Z",
  ...extra,
});

beforeEach(() => {
  snapshot = { status: "authenticated", user: member };
  calls = [];
  handlers = {
    "POST /me/transactions/:id/vnpay-attempts": () => ({
      attemptId,
      paymentUrl,
      expiresAt: "2026-11-01T03:15:00.000Z",
    }),
    "GET /me/payment-attempts/:id": () => view(),
  };
  vi.spyOn(apiClient, "getSnapshot").mockImplementation(() => snapshot);
  vi.spyOn(apiClient, "subscribe").mockImplementation(() => () => undefined);
  const spy = vi.fn(fakeServer);
  vi.spyOn(apiClient, "request").mockImplementation(spy as never);
  vi.spyOn(apiClient, "requestOnce").mockImplementation(spy as never);
  // window.location.assign của jsdom không đổi được trực tiếp → thay location bằng bản có assign giả.
  assign = vi.fn();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...originalLocation, assign },
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: originalLocation,
  });
});

// ---------------- Nút thanh toán VNPAY ----------------
describe("US-68 bước 9 – VnpayPayButton", () => {
  const renderButton = (version = 3) =>
    render(
      <VnpayPayButton
        transactionId={transactionId}
        transactionVersion={version}
      />,
    );
  const button = () =>
    screen.getByRole("button", { name: "Thanh toán qua VNPAY" });

  it("US-68-TC05: bấm nút → POST vnpay-attempts body đúng {version} + Idempotency-Key, rồi chuyển trình duyệt tới paymentUrl của server", async () => {
    const user = userEvent.setup();
    renderButton(3);
    await user.click(button());

    await waitFor(() => expect(assign).toHaveBeenCalledWith(paymentUrl));
    const [call] = callsTo("POST", "/me/transactions/:id/vnpay-attempts");
    expect(call.path).toBe(`/me/transactions/${transactionId}/vnpay-attempts`);
    expect(call.body).toEqual({ version: 3 });
    expect(call.headers.get("Idempotency-Key")).toBeTruthy();
  });

  it("US-68-TC04 (UI): đang gửi thì nút bị khóa, bấm kép chỉ tạo một request", async () => {
    let release!: () => void;
    handlers["POST /me/transactions/:id/vnpay-attempts"] = () =>
      new Promise((resolve) => {
        release = () =>
          resolve({
            attemptId,
            paymentUrl,
            expiresAt: "2026-11-01T03:15:00.000Z",
          });
      });
    const user = userEvent.setup();
    renderButton();
    await user.click(button());
    await user.click(button());
    expect((button() as HTMLButtonElement).disabled).toBe(true);
    expect(callsTo("POST", "/me/transactions/:id/vnpay-attempts")).toHaveLength(
      1,
    );
    await act(async () => release());
  });

  it.each([
    [503, "VNPAY_NOT_CONFIGURED", /VNPAY hiện không khả dụng/],
    [
      409,
      "PAYMENT_IN_PROGRESS",
      /đang có một lần thanh toán VNPAY chờ kết quả/,
    ],
    [409, "QUOTE_EXPIRED", /đã hết hạn/],
    [409, "RESERVATION_EXPIRED", /đã hết hạn/],
  ])(
    "US-68-TC03/TC04 (UI): lỗi %s %s → báo đúng nội dung, không chuyển trang",
    async (status, code, text) => {
      handlers["POST /me/transactions/:id/vnpay-attempts"] = () => {
        throw apiError(status, code);
      };
      const user = userEvent.setup();
      renderButton();
      await user.click(button());
      expect(await screen.findByText(text)).toBeDefined();
      expect(assign).not.toHaveBeenCalled();
    },
  );

  it('US-68-TC04 (UI): lỗi mạng → role="alert" + "Thử lại" gửi lại CÙNG Idempotency-Key', async () => {
    let first = true;
    handlers["POST /me/transactions/:id/vnpay-attempts"] = () => {
      if (first) {
        first = false;
        throw networkError();
      }
      return { attemptId, paymentUrl, expiresAt: "2026-11-01T03:15:00.000Z" };
    };
    const user = userEvent.setup();
    renderButton();
    await user.click(button());
    expect(await screen.findByRole("alert")).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Thử lại" }));

    await waitFor(() => expect(assign).toHaveBeenCalledWith(paymentUrl));
    const keys = callsTo("POST", "/me/transactions/:id/vnpay-attempts").map(
      (call) => call.headers.get("Idempotency-Key"),
    );
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });
});

// ---------------- Trang kết quả ----------------
describe("US-68 bước 9 – VnpayResultPage", () => {
  const renderResult = (search = `?attempt=${attemptId}`) =>
    render(
      <MemoryRouter initialEntries={[`/member/vnpay-result${search}`]}>
        <VnpayResultPage />
      </MemoryRouter>,
    );
  const flush = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  const wait = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const polls = () => callsTo("GET", "/me/payment-attempts/:id").length;

  it('US-68-TC05: URL có vnp_ResponseCode=00 nhưng backend còn chờ → "Đang xác minh" + nhãn Sandbox, không báo thành công; chỉ gọi attempt của tham số `attempt`', async () => {
    vi.useFakeTimers();
    renderResult(
      `?attempt=${attemptId}&vnp_ResponseCode=00&vnp_TransactionStatus=00`,
    );
    await flush();
    expect(screen.getByText(/Sandbox/)).toBeDefined();
    expect(screen.getByText(/Đang xác minh/)).toBeDefined();
    expect(screen.queryByText(/Thanh toán thành công/)).toBeNull();
    expect(calls[0].path).toBe(`/me/payment-attempts/${attemptId}`);
  });

  it('US-68-TC05: poll mỗi 3 giây; khi backend báo SUCCEEDED + SETTLED → "Thanh toán thành công" và dừng poll', async () => {
    vi.useFakeTimers();
    let round = 0;
    handlers["GET /me/payment-attempts/:id"] = () =>
      ++round >= 3
        ? view({
            status: "SUCCEEDED",
            transactionStatus: "SETTLED",
            applicationState: "APPLIED",
          })
        : view();
    renderResult();
    await flush();
    expect(polls()).toBe(1);
    await wait(3000);
    expect(polls()).toBe(2);
    await wait(3000);
    expect(screen.getByText(/Thanh toán thành công/)).toBeDefined();
    await wait(30_000);
    expect(polls()).toBe(3);
  });

  it('US-68-TC05 (F04): poll hữu hạn – tối đa 20 lần rồi dừng, vẫn còn nút "Làm mới" để hỏi lại một lần', async () => {
    vi.useFakeTimers();
    renderResult();
    await flush();
    await wait(10 * 60_000);
    expect(polls()).toBe(20);
    expect(screen.getByText(/Đang xác minh/)).toBeDefined();
    await act(async () => {
      screen.getByRole("button", { name: "Làm mới" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(polls()).toBe(21);
  });

  it('US-68-TC17 (UI): attempt FAILED → "Thanh toán không thành công", dừng poll', async () => {
    vi.useFakeTimers();
    handlers["GET /me/payment-attempts/:id"] = () => view({ status: "FAILED" });
    renderResult();
    await flush();
    expect(screen.getByText(/Thanh toán không thành công/)).toBeDefined();
    await wait(30_000);
    expect(polls()).toBe(1);
  });

  it('US-68-TC10 (UI): tiền đến muộn UNAPPLIED → báo "chưa được áp dụng" và "Chờ hoàn tiền", không báo thành công', async () => {
    vi.useFakeTimers();
    handlers["GET /me/payment-attempts/:id"] = () =>
      view({
        status: "SUCCEEDED",
        transactionStatus: "CANCELLED",
        applicationState: "UNAPPLIED",
        refundState: "PENDING",
      });
    renderResult();
    await flush();
    expect(screen.getByText(/chưa được áp dụng/)).toBeDefined();
    expect(screen.getByText(/Chờ hoàn tiền/)).toBeDefined();
    expect(screen.queryByText(/Thanh toán thành công/)).toBeNull();
  });

  it('US-68-TC18 (UI): thiếu tham số attempt → "Không tìm thấy lần thanh toán", không gọi API', async () => {
    vi.useFakeTimers();
    renderResult("");
    await flush();
    expect(screen.getByText(/Không tìm thấy lần thanh toán/)).toBeDefined();
    expect(polls()).toBe(0);
  });

  it('US-68-TC18 (UI): attempt của người khác (404) → "Không tìm thấy lần thanh toán", dừng poll', async () => {
    vi.useFakeTimers();
    handlers["GET /me/payment-attempts/:id"] = () => {
      throw apiError(404, "NOT_FOUND");
    };
    renderResult();
    await flush();
    expect(screen.getByText(/Không tìm thấy lần thanh toán/)).toBeDefined();
    await wait(30_000);
    expect(polls()).toBe(1);
  });

  it('US-68-F11 (UI): lỗi mạng khi hỏi trạng thái → "Chưa xác minh được", KHÔNG báo thanh toán thất bại', async () => {
    vi.useFakeTimers();
    handlers["GET /me/payment-attempts/:id"] = () => {
      throw networkError();
    };
    renderResult();
    await flush();
    expect(screen.getByText(/Chưa xác minh được/)).toBeDefined();
    expect(screen.queryByText(/không thành công/)).toBeNull();
  });
});

// ---------------- Hàng đợi đối soát của Staff ----------------
describe("US-68 bước 9 – ReconciliationQueuePage", () => {
  const queueItem = (id: string, extra: Record<string, unknown> = {}) => ({
    attemptId: id,
    transactionId,
    status: "UNKNOWN",
    reconciliationState: "SCHEDULED",
    reconcileCount: 1,
    nextReconcileAt: null,
    expiresAt: "2026-11-01T03:15:00.000Z",
    expectedAmount: "500000",
    openCases: [],
    ...extra,
  });
  const otherId = "9".repeat(24);

  beforeEach(() => {
    snapshot = { status: "authenticated", user: staff };
    handlers["GET /payment-attempts"] = () => ({
      asOf: "2026-11-01T04:00:00.000Z",
      items: [
        queueItem(attemptId, {
          openCases: [
            {
              caseId: "c".repeat(24),
              cause: "AMOUNT_MISMATCH",
              paymentId: null,
              createdAt: "2026-11-01T03:06:00.000Z",
            },
          ],
        }),
        queueItem(otherId, {
          status: "PENDING",
          reconciliationState: "MANUAL",
          openCases: [
            {
              caseId: "d".repeat(24),
              cause: "LATE_PAYMENT",
              paymentId: null,
              createdAt: "2026-11-01T03:07:00.000Z",
            },
          ],
        }),
      ],
    });
    handlers["POST /payment-attempts/:id/reconcile"] = () => ({
      attemptId,
      result: "NO_ANSWER",
      status: "UNKNOWN",
      reconciliationState: "SCHEDULED",
    });
  });
  const renderQueue = () =>
    render(
      <MemoryRouter initialEntries={["/staff/payment-attempts"]}>
        <ReconciliationQueuePage />
      </MemoryRouter>,
    );

  it('US-68-TC18 (UI): Staff thấy hàng đợi với nhãn Sandbox, số tiền 500.000, nhãn case và "Cần xử lý tay"; gọi đúng GET /payment-attempts?reconciliation=open', async () => {
    renderQueue();
    expect(
      await screen.findByRole("heading", { name: "Hàng đợi đối soát VNPay" }),
    ).toBeDefined();
    expect(screen.getByText(/Sandbox/)).toBeDefined();
    const first = await screen.findByRole("row", { name: attemptId });
    expect(within(first).getByText(/500\.000/)).toBeDefined();
    expect(within(first).getByText(/Lệch số tiền/)).toBeDefined();
    const second = screen.getByRole("row", { name: otherId });
    expect(within(second).getByText(/Tiền đến muộn/)).toBeDefined();
    expect(within(second).getByText(/Cần xử lý tay/)).toBeDefined();
    expect(callsTo("GET", "/payment-attempts")[0].path).toBe(
      "/payment-attempts?reconciliation=open",
    );
  });

  it('US-68-TC16 (UI): bấm "Đối soát" → POST reconcile có Idempotency-Key cho đúng attempt, rồi tải lại hàng đợi', async () => {
    const user = userEvent.setup();
    renderQueue();
    const first = await screen.findByRole("row", { name: attemptId });
    await user.click(
      within(first).getByRole("button", { name: `Đối soát ${attemptId}` }),
    );

    await waitFor(() =>
      expect(callsTo("POST", "/payment-attempts/:id/reconcile")).toHaveLength(
        1,
      ),
    );
    const [call] = callsTo("POST", "/payment-attempts/:id/reconcile");
    expect(call.path).toBe(`/payment-attempts/${attemptId}/reconcile`);
    expect(call.headers.get("Idempotency-Key")).toBeTruthy();
    await waitFor(() =>
      expect(callsTo("GET", "/payment-attempts").length).toBeGreaterThanOrEqual(
        2,
      ),
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Chưa nhận được kết quả xác thực từ VNPay. Trạng thái Chưa rõ kết quả",
    );
  });

  it("TC_NV10: giữ thông báo khi lần thanh toán đã xác nhận rời hàng đợi", async () => {
    handlers["POST /payment-attempts/:id/reconcile"] = () => {
      handlers["GET /payment-attempts"] = () => ({ items: [] });
      return {
        attemptId,
        result: "CONFIRMED",
        status: "SUCCEEDED",
        reconciliationState: "RESOLVED",
      };
    };
    renderQueue();
    await userEvent.click(
      await screen.findByRole("button", { name: `Đối soát ${attemptId}` }),
    );
    expect(
      await screen.findByText("Không có lần thanh toán cần đối soát."),
    ).toBeDefined();
    expect(screen.getByRole("status").textContent).toContain(
      "Đã xác nhận thanh toán. Trạng thái Thành công",
    );
  });

  it("TC_NV10: hiển thị lỗi đối soát của API", async () => {
    handlers["POST /payment-attempts/:id/reconcile"] = () => {
      throw apiError(503, "VNPAY_NOT_CONFIGURED", "VNPay chưa được cấu hình.");
    };
    renderQueue();
    await userEvent.click(
      await screen.findByRole("button", { name: `Đối soát ${attemptId}` }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      "VNPay chưa được cấu hình.",
    );
  });

  it('US-68-TC18 (UI): hàng đợi rỗng → "Không có lần thanh toán cần đối soát"', async () => {
    handlers["GET /payment-attempts"] = () => ({
      asOf: "2026-11-01T04:00:00.000Z",
      items: [],
    });
    renderQueue();
    expect(
      await screen.findByText(/Không có lần thanh toán cần đối soát/),
    ).toBeDefined();
  });
});

// ---------------- D28: lời nhắn sau khi trả thành công ----------------
// Hợp đồng: GET /me/payment-attempts/:id có sourceType 'ORDER' | 'SERVICE', orderCode, pickupLocation (null khi SERVICE).
describe("US-68-TC05 (UI, D28): VnpayResultPage – lời nhắn theo loại giao dịch", () => {
  const renderResult = () =>
    render(
      <MemoryRouter
        initialEntries={[`/member/vnpay-result?attempt=${attemptId}`]}
      >
        <VnpayResultPage />
      </MemoryRouter>,
    );
  const flush = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  const success = {
    status: "SUCCEEDED",
    transactionStatus: "SETTLED",
    applicationState: "APPLIED",
  };
  const orderFields = {
    sourceType: "ORDER",
    orderCode: "ORD-0001",
    pickupLocation: "Quầy lễ tân tầng 1",
  };
  const pickupSentence =
    "Vui lòng ra quầy Quầy lễ tân tầng 1 nhận hàng, đưa mã đơn ORD-0001 hoặc màn hình thông báo này cho nhân viên.";
  const text = () => document.body.textContent ?? "";

  it('US-68-TC05 (UI, D28): đơn WEBSITE trả thành công → "Thanh toán thành công…" + câu ra quầy có tên quầy và mã đơn', async () => {
    vi.useFakeTimers();
    handlers["GET /me/payment-attempts/:id"] = () =>
      view({ ...success, ...orderFields });
    renderResult();
    await flush();
    expect(text()).toContain(
      "Thanh toán thành công. Giao dịch đã được ghi nhận.",
    );
    expect(text()).toContain(pickupSentence);
    expect(text()).not.toContain("Gói tập đã được ghi nhận");
  });

  it('US-68-TC05 (UI, D28): gói tập trả thành công → "Thanh toán thành công…" + "Gói tập đã được ghi nhận, xem trong Gói tập của tôi.", không có câu ra quầy', async () => {
    vi.useFakeTimers();
    handlers["GET /me/payment-attempts/:id"] = () =>
      view({
        ...success,
        sourceType: "SERVICE",
        orderCode: null,
        pickupLocation: null,
      });
    renderResult();
    await flush();
    expect(text()).toContain(
      "Thanh toán thành công. Giao dịch đã được ghi nhận.",
    );
    expect(text()).toContain(
      "Gói tập đã được ghi nhận, xem trong Gói tập của tôi.",
    );
    expect(
      screen
        .getByRole("link", { name: "Gói tập của tôi" })
        .getAttribute("href"),
    ).toBe("/member/memberships");
    expect(text()).not.toMatch(/Vui lòng ra quầy/);
  });

  it.each([
    ["đang xác minh", {}],
    ["thất bại", { status: "FAILED" }],
    ["hết hạn", { status: "EXPIRED" }],
    [
      "tiền muộn UNAPPLIED",
      {
        status: "SUCCEEDED",
        transactionStatus: "CANCELLED",
        applicationState: "UNAPPLIED",
        refundState: "PENDING",
      },
    ],
  ] as const)(
    "US-68-TC05 (UI, D28): đơn WEBSITE %s → không hiện câu ra quầy",
    async (_label, extra) => {
      vi.useFakeTimers();
      handlers["GET /me/payment-attempts/:id"] = () =>
        view({ ...orderFields, ...extra });
      renderResult();
      await flush();
      expect(text()).not.toMatch(/Vui lòng ra quầy/);
      expect(text()).not.toContain("Thanh toán thành công");
    },
  );
});
