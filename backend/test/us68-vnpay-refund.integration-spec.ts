// Kiểm thử backend (Jest + Supertest + MongoDB replica set thật) – US-68 bước 10: hoàn tiền Sandbox qua cổng VNPAY
// cho nghĩa vụ hoàn của payment VNPAY (TC22, TC23 phần mock; F12, F13; quyết định D18–D25 spec 1.7-kit).
// REFUND được giả lập bằng cách chặn fetch tới VNPAY_API_URL; test KHÔNG gọi Sandbox thật (spec mục 7).
// Hợp đồng test đặt ra cho Builder (spec chỉ ghi endpoint, không ghi body/response):
//   POST /api/refunds/:id/vnpay-refund  (STAFF/ADMIN, header Idempotency-Key, body {})
//     → 201 { refundId, attemptId, status: <trạng thái refund_gateway_attempts>, refundStatus: <trạng thái refund> }
//     lỗi: 409 INVALID_REFUND_STATE (payment không phải VNPAY / refund không PENDING), 409 REFUND_IN_PROGRESS,
//          409 REFUND_BUDGET_EXCEEDED, 403 cho MEMBER.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { Types } from "mongoose";
import {
  origin,
  seedUs18World,
  startUs18App,
  stopUs18App,
  TEST_RECEIVING_ACCOUNTS,
  us18Api,
  Us18App,
  Us18World,
} from "./helpers/us18-fixture";

const SECRET = "US68STEP10TESTSECRETUS68STEP10TE";
const TMN_CODE = "GYMTEST1";

const vnpayEnv = {
  VNPAY_TMN_CODE: TMN_CODE,
  VNPAY_HASH_SECRET: SECRET,
  VNPAY_PAY_URL: "https://sandbox.vnpayment.vn/paymentv2/vpcpay.html",
  VNPAY_API_URL: "https://sandbox.vnpayment.vn/merchant_webapi/api/transaction",
  VNPAY_RETURN_URL: "http://localhost:3000/api/payments/vnpay/return",
  VNPAY_FRONTEND_RESULT_URL: "http://localhost:5173/member/vnpay-result",
  VNPAY_EXPIRE_MINUTES: "15",
  VNPAY_ENVIRONMENT: "SANDBOX",
};

const hmac = (data: string) =>
  createHmac("sha512", SECRET).update(Buffer.from(data, "utf-8")).digest("hex");

// Chữ ký IPN (spec F03): bỏ rỗng và vnp_SecureHash/Type, sắp key, encode URL (space → +), HMAC-SHA512 hex.
function signIpn(params: Record<string, string>) {
  const encode = (text: string) =>
    encodeURIComponent(text).replace(/%20/g, "+");
  return hmac(
    Object.keys(params)
      .filter((key) => params[key] !== "")
      .sort()
      .map((key) => `${encode(key)}=${encode(params[key])}`)
      .join("&"),
  );
}

// D19: thứ tự field ký của lệnh REFUND; D20: thứ tự field ký của phản hồi REFUND (tài liệu VNPAY API merchant).
const REFUND_REQUEST_FIELDS = [
  "vnp_RequestId",
  "vnp_Version",
  "vnp_Command",
  "vnp_TmnCode",
  "vnp_TransactionType",
  "vnp_TxnRef",
  "vnp_Amount",
  "vnp_TransactionNo",
  "vnp_TransactionDate",
  "vnp_CreateBy",
  "vnp_CreateDate",
  "vnp_IpAddr",
  "vnp_OrderInfo",
];
const REFUND_RESPONSE_FIELDS = [
  "vnp_ResponseId",
  "vnp_Command",
  "vnp_ResponseCode",
  "vnp_Message",
  "vnp_TmnCode",
  "vnp_TxnRef",
  "vnp_Amount",
  "vnp_BankCode",
  "vnp_PayDate",
  "vnp_TransactionNo",
  "vnp_TransactionType",
  "vnp_TransactionStatus",
  "vnp_OrderInfo",
];
type Body = Record<string, string>;

// Phản hồi REFUND đã ký: mặc định "hoàn thành công" (ResponseCode 00 + TransactionStatus 00).
function refundResponse(
  sent: Body,
  extra: Record<string, string> = {},
  badSignature = false,
) {
  const body: Body = {
    vnp_ResponseId: randomBytes(8).toString("hex"),
    vnp_Command: "refund",
    vnp_ResponseCode: "00",
    vnp_Message: "Refund success",
    vnp_TmnCode: TMN_CODE,
    vnp_TxnRef: sent.vnp_TxnRef,
    vnp_Amount: sent.vnp_Amount,
    vnp_BankCode: "NCB",
    vnp_PayDate: "20261101101000",
    vnp_TransactionNo: "14799001",
    vnp_TransactionType: sent.vnp_TransactionType,
    vnp_TransactionStatus: "00",
    vnp_OrderInfo: sent.vnp_OrderInfo,
    ...extra,
  };
  body.vnp_SecureHash = badSignature
    ? "a".repeat(128)
    : hmac(REFUND_RESPONSE_FIELDS.map((key) => body[key] ?? "").join("|"));
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("US-68 bước 10 – hoàn tiền Sandbox qua cổng VNPAY (refund_gateway_attempts, REFUND mock)", () => {
  let started: Us18App;
  let world: Us18World;
  const api = us18Api(() => world);
  const realFetch = globalThis.fetch;
  // Mỗi test đặt `answer` = cách "cổng VNPAY giả" trả lời REFUND; `sent` ghi lại mọi lệnh backend đã gửi.
  let answer: (body: Body) => Promise<Response>;
  let sent: Body[];

  beforeAll(async () => {
    started = await startUs18App("gym_management_test_us68_refund", {
      RECEIVING_ACCOUNTS: JSON.stringify(
        TEST_RECEIVING_ACCOUNTS.map((account) => account.code),
      ),
      RECEIVING_ACCOUNT_DETAILS: JSON.stringify(TEST_RECEIVING_ACCOUNTS),
      ...vnpayEnv,
    });
  }, 600000);
  afterAll(async () => stopUs18App(started));
  beforeEach(async () => {
    started.setNow(new Date("2026-11-01T03:00:00Z"));
    world = await seedUs18World(started.app, started.connection);
    sent = [];
    answer = async (body) => refundResponse(body);
    jest
      .spyOn(globalThis, "fetch")
      .mockImplementation(
        async (input: string | URL | Request, init?: RequestInit) => {
          const url =
            typeof input === "string"
              ? input
              : input instanceof URL
                ? input.href
                : input.url;
          if (!url.startsWith(vnpayEnv.VNPAY_API_URL))
            return realFetch(input, init);
          const body = JSON.parse(String(init?.body)) as Body;
          sent.push(body);
          return answer(body);
        },
      );
  });
  afterEach(() => jest.restoreAllMocks());

  const oid = (id: string) => new Types.ObjectId(id);
  const db = () => world.connection;
  const server = () => world.app.getHttpServer();
  const refundCommands = () =>
    sent.filter((body) => body.vnp_Command === "refund");

  // Tạo nghĩa vụ hoàn của payment VNPAY: Member đăng ký 500000đ, tạo attempt lúc 03:00Z (10:00 GMT+7),
  // Staff hủy yêu cầu, rồi IPN tiền muộn đến → payment VNPAY UNAPPLIED + refund PENDING LATE_GATEWAY_PAYMENT (bước 6).
  async function gatewayRefund() {
    await api.setPlanPrice("500000");
    const sale = await api
      .register(api.selfInput({ preferredPaymentMethod: "TRANSFER" }))
      .expect(201);
    const transactionId = sale.body.transactionId as string,
      saleId = sale.body.saleId as string;
    const transaction = (await db()
      .collection("transactions")
      .findOne({ _id: oid(transactionId) }))!;
    const created = await request(server())
      .post(`/api/me/transactions/${transactionId}/vnpay-attempts`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.member}`)
      .set("Idempotency-Key", randomUUID())
      .send({ version: Number(transaction.version ?? 0) })
      .expect(201);
    const attempt = (await db()
      .collection("payment_attempts")
      .findOne({ _id: oid(created.body.attemptId) }))!;
    const merchantRef = String(attempt.merchant_ref);
    started.setNow(new Date("2026-11-01T03:06:00Z"));
    const saleDoc = (await db()
      .collection("service_sales")
      .findOne({ _id: oid(saleId) }))!;
    await request(server())
      .post(`/api/service-sales/${saleId}/cancel`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.STAFF}`)
      .set("Idempotency-Key", randomUUID())
      .send({
        version: Number(saleDoc.version ?? 0),
        reason: "Khách đổi ý tại quầy",
      })
      .expect(200);
    const ipn: Body = {
      vnp_Amount: "50000000",
      vnp_BankCode: "NCB",
      vnp_BankTranNo: "VNP14712345",
      vnp_CardType: "ATM",
      vnp_OrderInfo: "Thanh toan giao dich",
      vnp_PayDate: "20261101100500",
      vnp_ResponseCode: "00",
      vnp_TmnCode: TMN_CODE,
      vnp_TransactionNo: "14712345",
      vnp_TransactionStatus: "00",
      vnp_TxnRef: merchantRef,
    };
    const query = new URLSearchParams({
      ...ipn,
      vnp_SecureHashType: "HmacSHA512",
      vnp_SecureHash: signIpn(ipn),
    }).toString();
    const answered = await request(server()).get(
      `/api/payments/vnpay/ipn?${query}`,
    );
    expect(answered.body.RspCode).toBe("00");
    const refund = (await db()
      .collection("refunds")
      .findOne({ transaction_id: oid(transactionId) }))!;
    const payment = (await db()
      .collection("payments")
      .findOne({ transaction_id: oid(transactionId), method: "VNPAY" }))!;
    started.setNow(new Date("2026-11-01T03:20:00Z"));
    return {
      transactionId,
      merchantRef,
      refundId: String(refund._id),
      paymentId: String(payment._id),
    };
  }

  const vnpayRefund = (
    refundId: string,
    key: string = randomUUID(),
    token = world.tokens.STAFF,
  ) =>
    request(server())
      .post(`/api/refunds/${refundId}/vnpay-refund`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", key)
      .send({});
  const refundDoc = async (refundId: string) =>
    (await db()
      .collection("refunds")
      .findOne({ _id: oid(refundId) }))!;
  const gatewayAttempts = (refundId: string) =>
    db()
      .collection("refund_gateway_attempts")
      .find({ refund_id: oid(refundId) })
      .toArray();
  const expectError = (
    response: request.Response,
    status: number,
    code: string,
  ) => {
    expect(response.status).toBe(status);
    expect(response.body.error.code).toBe(code);
  };

  // ---------- TC23 (mock): lệnh REFUND đúng định dạng D19 ----------
  it("US-68-TC23: lệnh REFUND gửi đúng D19 – refund, hoàn đủ 02, TxnRef/TransactionNo của payment, amount ×100, ngày tạo gốc GMT+7, chữ ký đúng", async () => {
    const { merchantRef, refundId } = await gatewayRefund();
    const response = await vnpayRefund(refundId);
    expect(response.status).toBe(201);

    expect(refundCommands()).toHaveLength(1);
    const [command] = refundCommands();
    expect(command).toMatchObject({
      vnp_Command: "refund",
      vnp_Version: "2.1.0",
      vnp_TmnCode: TMN_CODE,
      vnp_TransactionType: "02",
      vnp_TxnRef: merchantRef,
      vnp_Amount: "50000000",
      vnp_TransactionNo: "14712345",
      vnp_TransactionDate: "20261101100000",
    });
    expect(command.vnp_CreateBy).toBeTruthy();
    expect(command.vnp_CreateDate).toBe("20261101102000");
    expect(command.vnp_SecureHash).toBe(
      hmac(REFUND_REQUEST_FIELDS.map((key) => command[key] ?? "").join("|")),
    );
    expect(JSON.stringify(command)).not.toContain(SECRET);
  });

  it("US-68-TC23: refund nhỏ hơn payment → hoàn một phần, vnp_TransactionType 03 và amount đúng ×100", async () => {
    const { refundId } = await gatewayRefund();
    await db()
      .collection("refunds")
      .updateOne(
        { _id: oid(refundId) },
        { $set: { amount: Types.Decimal128.fromString("200000") } },
      );
    expect((await vnpayRefund(refundId)).status).toBe(201);
    expect(refundCommands()[0]).toMatchObject({
      vnp_TransactionType: "03",
      vnp_Amount: "20000000",
    });
  });

  // ---------- TC23 (mock): phân loại phản hồi D20, D21 ----------
  it("US-68-TC23: phản hồi 00 + TransactionStatus 00 chữ ký đúng → attempt SUCCEEDED, refund SUCCEEDED (method VNPAY), lưu refund_gateway_attempts", async () => {
    const { refundId, paymentId } = await gatewayRefund();
    const response = await vnpayRefund(refundId);
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      refundId,
      status: "SUCCEEDED",
      refundStatus: "SUCCEEDED",
    });
    expect(typeof response.body.attemptId).toBe("string");

    const refund = await refundDoc(refundId);
    expect(refund.status).toBe("SUCCEEDED");
    expect(refund.method).toBe("VNPAY");
    const [attempt] = await gatewayAttempts(refundId);
    expect(String(attempt._id)).toBe(response.body.attemptId);
    expect(String(attempt.payment_id)).toBe(paymentId);
    expect(attempt).toMatchObject({
      status: "SUCCEEDED",
      environment: "SANDBOX",
      provider_response_code: "00",
      request_id: refundCommands()[0].vnp_RequestId,
    });
    expect(String(attempt.amount)).toBe("500000");
    expect(attempt.approved_by).toBeTruthy();
  });

  it('US-68-TC23 (D21): hoàn thành công → báo cáo dòng tiền US-51 tính "Hoàn" 500000 theo phương thức VNPAY', async () => {
    const { refundId } = await gatewayRefund();
    expect((await vnpayRefund(refundId)).status).toBe(201);
    const report = await request(server())
      .get(
        "/api/reports/cash-flow/events?fromDate=2026-11-01&toDate=2026-11-01&kind=ALL" +
          "&paymentMethod=ALL&payoutMethod=ALL&eventType=ALL&q=&page=1&limit=20",
      )
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.ADMIN}`);
    expect(report.status).toBe(200);
    expect(report.body.totals).toMatchObject({
      grossReceipts: "500000",
      refundPaid: "500000",
      netCash: "0",
    });
    expect(report.body.byMethod.refunds.VNPAY.totals.refundPaid).toBe("500000");
  });

  it.each([
    [
      "00 + TransactionStatus 05 (VNPAY đang xử lý)",
      { vnp_TransactionStatus: "05" },
      false,
      "PENDING",
    ],
    [
      "00 + TransactionStatus 06 (đã gửi sang ngân hàng)",
      { vnp_TransactionStatus: "06" },
      false,
      "PENDING",
    ],
    [
      "ResponseCode 94 (yêu cầu trùng)",
      { vnp_ResponseCode: "94", vnp_TransactionStatus: "" },
      false,
      "FAILED",
    ],
    [
      "ResponseCode 91 (không tìm thấy giao dịch)",
      { vnp_ResponseCode: "91", vnp_TransactionStatus: "" },
      false,
      "FAILED",
    ],
    ["00 + 00 nhưng sai chữ ký", {}, true, "UNKNOWN"],
  ] as const)(
    "US-68-TC23 (F13): phản hồi %s → refund vẫn PENDING, không ghi thực chi",
    async (_label, extra, bad, expected) => {
      const { refundId } = await gatewayRefund();
      answer = async (body) => refundResponse(body, extra, bad);
      const response = await vnpayRefund(refundId);
      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({
        status: expected,
        refundStatus: "PENDING",
      });
      expect((await refundDoc(refundId)).status).toBe("PENDING");
      expect(
        (await gatewayAttempts(refundId)).map((attempt) => attempt.status),
      ).toEqual([expected]);
    },
  );

  it("US-68-TC23 (F13): cổng timeout/lỗi mạng → attempt UNKNOWN, refund vẫn PENDING", async () => {
    const { refundId } = await gatewayRefund();
    answer = async () => {
      throw new TypeError("fetch failed");
    };
    const response = await vnpayRefund(refundId);
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      status: "UNKNOWN",
      refundStatus: "PENDING",
    });
    expect((await refundDoc(refundId)).status).toBe("PENDING");
    const detail = await request(server())
      .get(`/api/refunds/${refundId}`)
      .set("Authorization", `Bearer ${world.tokens.STAFF}`)
      .expect(200);
    expect(detail.body.vnpay).toEqual({ open: 1, failed: 0 });
  });

  // ---------- TC22 + D22: không gửi lệnh mới khi lệnh cũ chưa rõ ----------
  it.each([
    [
      "UNKNOWN (timeout)",
      async () => {
        throw new TypeError("fetch failed");
      },
    ],
    [
      "PENDING (TransactionStatus 05)",
      async (body: Body) =>
        refundResponse(body, { vnp_TransactionStatus: "05" }),
    ],
  ] as const)(
    "US-68-TC22 (D22): lệnh cũ %s → yêu cầu mới khác key 409 REFUND_IN_PROGRESS, không gọi cổng lần hai",
    async (_label, first) => {
      const { refundId } = await gatewayRefund();
      answer = first as (body: Body) => Promise<Response>;
      expect((await vnpayRefund(refundId)).status).toBe(201);
      answer = async (body) => refundResponse(body);
      expectError(await vnpayRefund(refundId), 409, "REFUND_IN_PROGRESS");
      expect(refundCommands()).toHaveLength(1);
      expect(await gatewayAttempts(refundId)).toHaveLength(1);
      expect((await refundDoc(refundId)).status).toBe("PENDING");
    },
  );

  it("US-68-TC23 (D21): lệnh cũ FAILED → được gửi lại bằng key mới, lần hai thành công thì refund SUCCEEDED", async () => {
    const { refundId } = await gatewayRefund();
    answer = async (body) =>
      refundResponse(body, {
        vnp_ResponseCode: "94",
        vnp_TransactionStatus: "",
      });
    expect((await vnpayRefund(refundId)).body.status).toBe("FAILED");
    const detail = await request(server())
      .get(`/api/refunds/${refundId}`)
      .set("Authorization", `Bearer ${world.tokens.STAFF}`)
      .expect(200);
    expect(detail.body.vnpay).toEqual({ open: 0, failed: 1 });
    answer = async (body) => refundResponse(body);
    const again = await vnpayRefund(refundId);
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({
      status: "SUCCEEDED",
      refundStatus: "SUCCEEDED",
    });
    expect(refundCommands()).toHaveLength(2);
    expect(refundCommands()[1].vnp_RequestId).not.toBe(
      refundCommands()[0].vnp_RequestId,
    );
    expect(
      (await gatewayAttempts(refundId)).map((attempt) => attempt.status).sort(),
    ).toEqual(["FAILED", "SUCCEEDED"]);
  });

  it("US-68-TC22 (D23): cùng Idempotency-Key gửi 2 lần → cùng attemptId, gọi cổng một lần, một refund_gateway_attempts", async () => {
    const { refundId } = await gatewayRefund();
    const key = randomUUID();
    const first = await vnpayRefund(refundId, key);
    const second = await vnpayRefund(refundId, key);
    expect(first.status).toBe(201);
    expect(second.status).toBe(first.status);
    expect(second.body.attemptId).toBe(first.body.attemptId);
    expect(refundCommands()).toHaveLength(1);
    expect(await gatewayAttempts(refundId)).toHaveLength(1);
  });

  it("US-68-TC22 (D23): hai yêu cầu đồng thời khác key → một gửi cổng, một 409 REFUND_IN_PROGRESS; refund SUCCEEDED đúng một lần", async () => {
    const { refundId } = await gatewayRefund();
    // Cổng trả chậm để hai request chồng lên nhau.
    answer = (body) =>
      new Promise((resolve) =>
        setTimeout(() => resolve(refundResponse(body)), 300),
      );
    const [a, b] = await Promise.all([
      vnpayRefund(refundId),
      vnpayRefund(refundId),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 409]);
    expect(
      [a, b].find((response) => response.status === 409)!.body.error.code,
    ).toBe("REFUND_IN_PROGRESS");
    expect(refundCommands()).toHaveLength(1);
    expect(await gatewayAttempts(refundId)).toHaveLength(1);
    expect((await refundDoc(refundId)).status).toBe("SUCCEEDED");
  });

  // ---------- D24: ngân sách hoàn ----------
  it("US-68-TC22 (D24): số tiền refund vượt amount payment → 409 REFUND_BUDGET_EXCEEDED, không gọi cổng, không tạo attempt", async () => {
    const { refundId } = await gatewayRefund();
    await db()
      .collection("refunds")
      .updateOne(
        { _id: oid(refundId) },
        { $set: { amount: Types.Decimal128.fromString("600000") } },
      );
    expectError(await vnpayRefund(refundId), 409, "REFUND_BUDGET_EXCEEDED");
    expect(refundCommands()).toHaveLength(0);
    expect(await gatewayAttempts(refundId)).toHaveLength(0);
  });

  // ---------- D26: giải quyết tay refund VNPAY khi cổng từ chối (F13) ----------
  // Chi tay US-46: confirm/fail trả 200 (như test US-46); paidOutAt = giờ server hiện tại 03:20Z.
  const manualConfirm = async (refundId: string) => {
    const refund = await refundDoc(refundId);
    return request(server())
      .post(`/api/refunds/${refundId}/confirm`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.STAFF}`)
      .set("Idempotency-Key", randomUUID())
      .send({
        version: Number(refund.version ?? 0),
        method: "CASH",
        amount: "500000",
        paidOutAt: "2026-11-01T03:20:00.000Z",
        evidenceNote: "Cổng từ chối hoàn, đã chi tiền mặt cho hội viên",
        cashVoucherReference: `CASH-${randomUUID()}`,
      });
  };
  const manualFail = async (refundId: string) => {
    const refund = await refundDoc(refundId);
    return request(server())
      .post(`/api/refunds/${refundId}/fail`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.STAFF}`)
      .set("Idempotency-Key", randomUUID())
      .send({
        version: Number(refund.version ?? 0),
        failureReason: "Hội viên chưa đến nhận tiền",
        evidenceNote: "Đã xác minh chưa chi",
      });
  };
  const gatewayRejects = async (refundId: string) => {
    answer = async (body) =>
      refundResponse(body, {
        vnp_ResponseCode: "02",
        vnp_TransactionStatus: "",
      });
    expect((await vnpayRefund(refundId)).body.status).toBe("FAILED");
  };

  it("US-68-TC23 (D26): lệnh cổng FAILED (merchant chưa có quyền REFUND) → Staff chi tay tiền mặt 200, refund SUCCEEDED method CASH", async () => {
    const { refundId } = await gatewayRefund();
    await gatewayRejects(refundId);
    const paid = await manualConfirm(refundId);
    expect(paid.status).toBe(200);
    expect(paid.body.status).toBe("SUCCEEDED");
    const refund = await refundDoc(refundId);
    expect(refund.status).toBe("SUCCEEDED");
    expect(refund.method).toBe("CASH");
  });

  it("US-68-TC23 (D26): đã chi tay SUCCEEDED → gửi hoàn qua cổng 409 INVALID_REFUND_STATE, không gọi cổng thêm", async () => {
    const { refundId } = await gatewayRefund();
    await gatewayRejects(refundId);
    expect((await manualConfirm(refundId)).status).toBe(200);
    expectError(await vnpayRefund(refundId), 409, "INVALID_REFUND_STATE");
    expect(refundCommands()).toHaveLength(1);
  });

  it('US-68-TC23 (D26): lệnh cổng FAILED → Staff ghi "chi thất bại" (fail) được 200, không bị chặn', async () => {
    const { refundId } = await gatewayRefund();
    await gatewayRejects(refundId);
    expect((await manualFail(refundId)).status).toBe(200);
  });

  it("US-68-TC23 (D26): chưa thử cổng lần nào → chi tay vẫn 409 INVALID_REFUND_STATE, refund PENDING", async () => {
    const { refundId } = await gatewayRefund();
    expectError(await manualConfirm(refundId), 409, "INVALID_REFUND_STATE");
    expect((await refundDoc(refundId)).status).toBe("PENDING");
  });

  it("US-68-TC23 (D26): có lệnh FAILED nhưng lệnh sau còn PENDING (05) → chi tay vẫn 409 INVALID_REFUND_STATE", async () => {
    const { refundId } = await gatewayRefund();
    await gatewayRejects(refundId);
    answer = async (body) =>
      refundResponse(body, { vnp_TransactionStatus: "05" });
    expect((await vnpayRefund(refundId)).body.status).toBe("PENDING");
    expectError(await manualConfirm(refundId), 409, "INVALID_REFUND_STATE");
    expectError(await manualFail(refundId), 409, "INVALID_REFUND_STATE");
    expect((await refundDoc(refundId)).status).toBe("PENDING");
  });

  // ---------- D18, D21, D25: điều kiện refund và quyền ----------
  it("US-68-TC23 (D18): payment không phải VNPAY → 409 INVALID_REFUND_STATE, không gọi cổng", async () => {
    const { refundId, paymentId } = await gatewayRefund();
    await db()
      .collection("payments")
      .updateOne({ _id: oid(paymentId) }, { $set: { method: "CASH" } });
    expectError(await vnpayRefund(refundId), 409, "INVALID_REFUND_STATE");
    expect(refundCommands()).toHaveLength(0);
  });

  it("US-68-TC23 (D18): refund đã SUCCEEDED qua cổng → hoàn lần nữa 409 INVALID_REFUND_STATE, không gọi cổng lần hai", async () => {
    const { refundId } = await gatewayRefund();
    expect((await vnpayRefund(refundId)).body.refundStatus).toBe("SUCCEEDED");
    expectError(await vnpayRefund(refundId), 409, "INVALID_REFUND_STATE");
    expect(refundCommands()).toHaveLength(1);
  });

  it("US-68-TC23 (D25): sau khi lệnh cổng UNKNOWN, Staff chi tay (confirm) vẫn 409 INVALID_REFUND_STATE – không hoàn hai lần", async () => {
    const { refundId } = await gatewayRefund();
    answer = async () => {
      throw new TypeError("fetch failed");
    };
    expect((await vnpayRefund(refundId)).body.status).toBe("UNKNOWN");
    const refund = await refundDoc(refundId);
    const confirm = await request(server())
      .post(`/api/refunds/${refundId}/confirm`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.STAFF}`)
      .set("Idempotency-Key", randomUUID())
      .send({
        version: Number(refund.version ?? 0),
        method: "CASH",
        amount: "500000",
        paidOutAt: "2026-11-01T03:30:00.000Z",
        evidenceNote: "Đã chi tiền mặt hoàn cho hội viên",
        cashVoucherReference: `CASH-${randomUUID()}`,
      });
    expectError(confirm, 409, "INVALID_REFUND_STATE");
    expect((await refundDoc(refundId)).status).toBe("PENDING");
  });

  it("US-68-TC23: ADMIN được hoàn qua cổng; MEMBER gọi → 403, không gọi cổng", async () => {
    const { refundId } = await gatewayRefund();
    expect(
      (await vnpayRefund(refundId, randomUUID(), world.tokens.member)).status,
    ).toBe(403);
    expect(refundCommands()).toHaveLength(0);
    expect(
      (await vnpayRefund(refundId, randomUUID(), world.tokens.ADMIN)).status,
    ).toBe(201);
  });
});
