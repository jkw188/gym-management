// Kiểm thử backend (Jest + Supertest + MongoDB replica set thật) – US-68 bước 11 (nghiệm thu, phần tự động được):
// HAI instance ứng dụng dùng chung một replica set; IPN/QUERYDR/REFUND chạy chồng lên nhau trên hai instance
// không làm mất receipt và không áp dụng hai lần (Definition of Done; F05, F07, F08, D23). Cổng VNPAY được giả lập.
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

const SECRET = "US68STEP11TESTSECRETUS68STEP11TE";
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
// Chữ ký IPN (spec F03): bỏ rỗng, sắp key, encode URL (space → +), HMAC-SHA512 hex.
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
// Thứ tự field ký của phản hồi QUERYDR [V4] (D14) và REFUND (D20).
const QUERY_RESPONSE_FIELDS = [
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
  "vnp_PromotionCode",
  "vnp_PromotionAmount",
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

// Cổng giả: QUERYDR báo "giao dịch thành công 500000đ, TransactionNo 14712345"; REFUND báo "hoàn thành công". Trả chậm 200ms để chồng request.
function gatewayAnswer(sent: Body) {
  const isRefund = sent.vnp_Command === "refund";
  const body: Body = {
    vnp_ResponseId: randomBytes(8).toString("hex"),
    vnp_Command: sent.vnp_Command,
    vnp_ResponseCode: "00",
    vnp_Message: "Success",
    vnp_TmnCode: TMN_CODE,
    vnp_TxnRef: sent.vnp_TxnRef,
    vnp_Amount: isRefund ? sent.vnp_Amount : "50000000",
    vnp_BankCode: "NCB",
    vnp_PayDate: "20261101100500",
    vnp_TransactionNo: "14712345",
    vnp_TransactionType: isRefund ? sent.vnp_TransactionType : "01",
    vnp_TransactionStatus: "00",
    vnp_OrderInfo: sent.vnp_OrderInfo,
  };
  body.vnp_SecureHash = hmac(
    (isRefund ? REFUND_RESPONSE_FIELDS : QUERY_RESPONSE_FIELDS)
      .map((key) => body[key] ?? "")
      .join("|"),
  );
  return new Promise<Response>((resolve) =>
    setTimeout(
      () =>
        resolve(
          new Response(JSON.stringify(body), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      200,
    ),
  );
}

describe("US-68 bước 11 – hai app instance + replica set: không mất receipt, không áp dụng hai lần", () => {
  let started: Us18App;
  let world: Us18World;
  const api = us18Api(() => world);
  const realFetch = globalThis.fetch;
  let sent: Body[];

  beforeAll(async () => {
    // instances = 2: hai server Nest dùng chung một database (replica set một node của mongodb-memory-server).
    started = await startUs18App(
      "gym_management_test_us68_multi",
      {
        RECEIVING_ACCOUNTS: JSON.stringify(
          TEST_RECEIVING_ACCOUNTS.map((account) => account.code),
        ),
        RECEIVING_ACCOUNT_DETAILS: JSON.stringify(TEST_RECEIVING_ACCOUNTS),
        ...vnpayEnv,
      },
      2,
    );
  }, 600000);
  afterAll(async () => stopUs18App(started));
  beforeEach(async () => {
    started.setNow(new Date("2026-11-01T03:00:00Z"));
    world = await seedUs18World(started.app, started.connection);
    sent = [];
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
          return gatewayAnswer(body);
        },
      );
  });
  afterEach(() => jest.restoreAllMocks());

  const oid = (id: string) => new Types.ObjectId(id);
  const db = () => world.connection;
  // Instance 0 hoặc 1.
  const serverOf = (index: number) => started.apps[index].getHttpServer();
  const count = (collection: string, filter: Record<string, unknown>) =>
    db().collection(collection).countDocuments(filter);

  // Member đăng ký gói 500000đ và tạo attempt VNPAY (bước 4). Đồng hồ sau đó 03:06Z.
  async function openAttempt() {
    await api.setPlanPrice("500000");
    const sale = await api
      .register(api.selfInput({ preferredPaymentMethod: "TRANSFER" }))
      .expect(201);
    const transactionId = sale.body.transactionId as string,
      saleId = sale.body.saleId as string;
    const transaction = (await db()
      .collection("transactions")
      .findOne({ _id: oid(transactionId) }))!;
    const created = await request(serverOf(0))
      .post(`/api/me/transactions/${transactionId}/vnpay-attempts`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.member}`)
      .set("Idempotency-Key", randomUUID())
      .send({ version: Number(transaction.version ?? 0) })
      .expect(201);
    const attempt = (await db()
      .collection("payment_attempts")
      .findOne({ _id: oid(created.body.attemptId) }))!;
    started.setNow(new Date("2026-11-01T03:06:00Z"));
    return {
      transactionId,
      saleId,
      attemptId: String(created.body.attemptId),
      merchantRef: String(attempt.merchant_ref),
    };
  }
  const ipnQuery = (merchantRef: string, transactionNo = "14712345") => {
    const params: Body = {
      vnp_Amount: "50000000",
      vnp_BankCode: "NCB",
      vnp_BankTranNo: `VNP${transactionNo}`,
      vnp_CardType: "ATM",
      vnp_OrderInfo: "Thanh toan giao dich",
      vnp_PayDate: "20261101100500",
      vnp_ResponseCode: "00",
      vnp_TmnCode: TMN_CODE,
      vnp_TransactionNo: transactionNo,
      vnp_TransactionStatus: "00",
      vnp_TxnRef: merchantRef,
    };
    return new URLSearchParams({
      ...params,
      vnp_SecureHashType: "HmacSHA512",
      vnp_SecureHash: signIpn(params),
    }).toString();
  };
  const ipnOn = (index: number, query: string) =>
    request(serverOf(index)).get(`/api/payments/vnpay/ipn?${query}`);
  const reconcileOn = (index: number, attemptId: string) =>
    request(serverOf(index))
      .post(`/api/payment-attempts/${attemptId}/reconcile`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.STAFF}`)
      .set("Idempotency-Key", randomUUID())
      .send({});

  // Một lần thu được áp dụng đúng một lần: 1 payment APPLIED, transaction SETTLED, 1 invoice, 1 membership.
  async function expectAppliedOnce(transactionId: string, saleId: string) {
    expect(
      await count("payments", {
        transaction_id: oid(transactionId),
        status: "SUCCEEDED",
      }),
    ).toBe(1);
    expect(
      await count("payments", {
        transaction_id: oid(transactionId),
        allocation_status: "APPLIED",
      }),
    ).toBe(1);
    expect(
      (await db()
        .collection("transactions")
        .findOne({ _id: oid(transactionId) }))!.status,
    ).toBe("SETTLED");
    expect(
      await count("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(1);
    expect(await count("memberships", { service_sale_id: oid(saleId) })).toBe(
      1,
    );
  }

  it("US-68 DoD (2 instance): cùng một IPN gửi đồng thời 10 lần chia đều hai instance → mọi phản hồi 00/02, áp dụng đúng một lần", async () => {
    const { transactionId, saleId, merchantRef } = await openAttempt();
    const query = ipnQuery(merchantRef);
    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, index) => ipnOn(index % 2, query)),
    );
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(["00", "02"]).toContain(response.body.RspCode);
    }
    expect(
      responses.filter((response) => response.body.RspCode === "00").length,
    ).toBeGreaterThanOrEqual(1);
    await expectAppliedOnce(transactionId, saleId);
  });

  it("US-68 DoD (2 instance): IPN ở instance A chồng với Staff reconcile (QUERYDR thành công) ở instance B → áp dụng đúng một lần", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    const [ipn, reconcile] = await Promise.all([
      ipnOn(0, ipnQuery(merchantRef)),
      reconcileOn(1, attemptId),
    ]);
    expect(ipn.status).toBe(200);
    expect(["00", "02"]).toContain(ipn.body.RspCode);
    expect(reconcile.status).toBeLessThan(500);
    await expectAppliedOnce(transactionId, saleId);
    expect(
      (await db()
        .collection("payment_attempts")
        .findOne({ _id: oid(attemptId) }))!.status,
    ).toBe("SUCCEEDED");
  });

  it("US-68 DoD (2 instance): hai receipt khác TransactionNo đến đồng thời ở hai instance → không mất receipt: 1 APPLIED + 1 UNAPPLIED có refund EXCESS", async () => {
    const { transactionId, saleId, merchantRef } = await openAttempt();
    const [first, second] = await Promise.all([
      ipnOn(0, ipnQuery(merchantRef, "14800001")),
      ipnOn(1, ipnQuery(merchantRef, "14800002")),
    ]);
    expect(first.body.RspCode).toBe("00");
    expect(second.body.RspCode).toBe("00");
    const payments = await db()
      .collection("payments")
      .find({ transaction_id: oid(transactionId), status: "SUCCEEDED" })
      .toArray();
    expect(
      payments.map((payment) => payment.provider_transaction_no).sort(),
    ).toEqual(["14800001", "14800002"]);
    expect(payments.map((payment) => payment.allocation_status).sort()).toEqual(
      ["APPLIED", "UNAPPLIED"],
    );
    const unapplied = payments.find(
      (payment) => payment.allocation_status === "UNAPPLIED",
    )!;
    expect(
      await count("refunds", {
        payment_id: unapplied._id,
        reason: "EXCESS_GATEWAY_PAYMENT",
        status: "PENDING",
      }),
    ).toBe(1);
    expect(
      await count("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(1);
    expect(await count("memberships", { service_sale_id: oid(saleId) })).toBe(
      1,
    );
  });

  it("US-68-TC22 (2 instance): hai Staff hoàn qua cổng cùng refund ở hai instance (khác key) → gửi REFUND một lần, refund SUCCEEDED một lần", async () => {
    const { saleId, merchantRef, transactionId } = await openAttempt();
    // Staff hủy yêu cầu rồi tiền muộn đến → refund PENDING LATE_GATEWAY_PAYMENT (bước 6).
    const sale = (await db()
      .collection("service_sales")
      .findOne({ _id: oid(saleId) }))!;
    await request(serverOf(0))
      .post(`/api/service-sales/${saleId}/cancel`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.STAFF}`)
      .set("Idempotency-Key", randomUUID())
      .send({
        version: Number(sale.version ?? 0),
        reason: "Khách đổi ý tại quầy",
      })
      .expect(200);
    expect((await ipnOn(0, ipnQuery(merchantRef))).body.RspCode).toBe("00");
    const refund = (await db()
      .collection("refunds")
      .findOne({ transaction_id: oid(transactionId) }))!;
    started.setNow(new Date("2026-11-01T03:20:00Z"));

    const refundOn = (index: number) =>
      request(serverOf(index))
        .post(`/api/refunds/${refund._id}/vnpay-refund`)
        .set("Origin", origin)
        .set("Authorization", `Bearer ${world.tokens.STAFF}`)
        .set("Idempotency-Key", randomUUID())
        .send({});
    const [a, b] = await Promise.all([refundOn(0), refundOn(1)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(
      [a, b].find((response) => response.status === 409)!.body.error.code,
    ).toBe("REFUND_IN_PROGRESS");
    expect(sent.filter((body) => body.vnp_Command === "refund")).toHaveLength(
      1,
    );
    expect(
      await count("refund_gateway_attempts", { refund_id: refund._id }),
    ).toBe(1);
    expect(
      (await db().collection("refunds").findOne({ _id: refund._id }))!.status,
    ).toBe("SUCCEEDED");
  });
});
