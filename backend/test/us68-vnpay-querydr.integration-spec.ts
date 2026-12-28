// Kiểm thử backend (Jest + Supertest + MongoDB replica set thật) – US-68 bước 7: Return URL, QUERYDR (mock fetch),
// GET /me/payment-attempts/:id, reconcile của Staff và hàng đợi đối soát (TC05, TC16, TC17 phần QUERYDR, TC18).
// QUERYDR được giả lập bằng cách chặn fetch tới VNPAY_API_URL; định dạng request/response và chuỗi checksum theo tài liệu [V4].
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { Types } from "mongoose";
import { VnpayReconcileService } from "../src/modules/payments/vnpay-reconcile.service";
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

const SECRET = "US68STEP7TESTSECRETUS68STEP7TEST";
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

// Chữ ký Return/IPN (spec US-68-F03): bỏ rỗng và vnp_SecureHash/Type, sắp key, encode URL (space → +), HMAC-SHA512 hex.
function sign(params: Record<string, string>) {
  const encode = (text: string) =>
    encodeURIComponent(text).replace(/%20/g, "+");
  const data = Object.keys(params)
    .filter(
      (key) =>
        params[key] !== "" &&
        key !== "vnp_SecureHash" &&
        key !== "vnp_SecureHashType",
    )
    .sort()
    .map((key) => `${encode(key)}=${encode(params[key])}`)
    .join("&");
  return hmac(data);
}

// QUERYDR [V4]: checksum request/response là các field nối bằng "|" theo đúng thứ tự dưới đây, HMAC-SHA512 hex.
const QUERY_REQUEST_FIELDS = [
  "vnp_RequestId",
  "vnp_Version",
  "vnp_Command",
  "vnp_TmnCode",
  "vnp_TxnRef",
  "vnp_TransactionDate",
  "vnp_CreateDate",
  "vnp_IpAddr",
  "vnp_OrderInfo",
];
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
type QueryBody = Record<string, string>;

// Phản hồi QUERYDR đã ký: mặc định "tra cứu thành công, giao dịch thành công 500000đ, trả 10:05 GMT+7".
function queryResponse(
  query: QueryBody,
  extra: Record<string, string> = {},
  badSignature = false,
) {
  const body: Record<string, string> = {
    vnp_ResponseId: randomBytes(8).toString("hex"),
    vnp_Command: "querydr",
    vnp_ResponseCode: "00",
    vnp_Message: "QueryDR Success",
    vnp_TmnCode: TMN_CODE,
    vnp_TxnRef: query.vnp_TxnRef,
    vnp_Amount: "50000000",
    vnp_BankCode: "NCB",
    vnp_PayDate: "20261101100500",
    vnp_TransactionNo: "14712345",
    vnp_TransactionType: "01",
    vnp_TransactionStatus: "00",
    vnp_OrderInfo: query.vnp_OrderInfo,
    ...extra,
  };
  body.vnp_SecureHash = badSignature
    ? "a".repeat(128)
    : hmac(QUERY_RESPONSE_FIELDS.map((key) => body[key] ?? "").join("|"));
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const RSP = {
  "00": "Confirm Success",
  "01": "Order not found",
  "02": "Order already confirmed",
  "04": "Invalid amount",
  "97": "Invalid signature",
  "99": "Unknown error",
} as const;

describe("US-68 bước 7 – Return, QUERYDR, trạng thái attempt, reconcile và hàng đợi đối soát", () => {
  let started: Us18App;
  let world: Us18World;
  const api = us18Api(() => world);
  const realFetch = globalThis.fetch;
  // Mỗi test đặt `answer` = cách "cổng VNPAY giả" trả lời QUERYDR; `queries` ghi lại mọi request backend đã gửi.
  let answer: (query: QueryBody) => Promise<Response>;
  let queries: QueryBody[];

  beforeAll(async () => {
    started = await startUs18App("gym_management_test_us68_querydr", {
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
    queries = [];
    // Mặc định: giao dịch chưa hoàn tất (TransactionStatus 01) → không có tiền.
    answer = async (query) =>
      queryResponse(query, {
        vnp_TransactionStatus: "01",
        vnp_TransactionNo: "0",
        vnp_PayDate: "",
      });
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
          const query = JSON.parse(String(init?.body)) as QueryBody;
          queries.push(query);
          return answer(query);
        },
      );
  });
  afterEach(() => jest.restoreAllMocks());

  const oid = (id: string) => new Types.ObjectId(id);
  const db = () => world.connection;
  const server = () => world.app.getHttpServer();

  // Member tự đăng ký gói 500000đ (US-18) rồi tạo attempt VNPAY (bước 4). Sau đó đồng hồ server qua 03:06Z.
  async function openAttempt(token = world.tokens.member) {
    await api.setPlanPrice("500000");
    const sale = await api
      .register(api.selfInput({ preferredPaymentMethod: "TRANSFER" }), token)
      .expect(201);
    const transactionId = sale.body.transactionId as string,
      saleId = sale.body.saleId as string;
    const created = await createAttempt(transactionId, token);
    expect(created.status).toBe(201);
    const attemptId = created.body.attemptId as string;
    const attempt = (await db()
      .collection("payment_attempts")
      .findOne({ _id: oid(attemptId) }))!;
    started.setNow(new Date("2026-11-01T03:06:00Z"));
    return {
      transactionId,
      saleId,
      attemptId,
      merchantRef: String(attempt.merchant_ref),
      createDate: String(attempt.create_date),
    };
  }
  const createAttempt = async (
    transactionId: string,
    token = world.tokens.member,
  ) =>
    request(server())
      .post(`/api/me/transactions/${transactionId}/vnpay-attempts`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ version: await transactionVersion(transactionId) });

  // Tham số VNPAY gửi kèm khi chuyển trình duyệt về Return URL / gọi IPN (cùng bộ field).
  const receipt = (
    merchantRef: string,
    extra: Record<string, string> = {},
  ): Record<string, string> => ({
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
    ...extra,
  });
  const signed = (params: Record<string, string>) => ({
    ...params,
    vnp_SecureHashType: "HmacSHA512",
    vnp_SecureHash: sign(params),
  });
  const query = (params: Record<string, string>) =>
    new URLSearchParams(params).toString();
  const vnpayReturn = (params: Record<string, string>) =>
    request(server())
      .get(`/api/payments/vnpay/return?${query(params)}`)
      .redirects(0);
  const ipn = (params: Record<string, string>) =>
    request(server()).get(`/api/payments/vnpay/ipn?${query(params)}`);
  const expectRsp = (response: request.Response, code: keyof typeof RSP) => {
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ RspCode: code, Message: RSP[code] });
  };
  const reconcile = (
    attemptId: string,
    token = world.tokens.STAFF,
    key: string = randomUUID(),
  ) =>
    request(server())
      .post(`/api/payment-attempts/${attemptId}/reconcile`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", key)
      .send({});
  const attemptView = (attemptId: string, token = world.tokens.member) =>
    request(server())
      .get(`/api/me/payment-attempts/${attemptId}`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${token}`);
  const reconciliationQueue = (token = world.tokens.STAFF) =>
    request(server())
      .get("/api/payment-attempts?reconciliation=open")
      .set("Origin", origin)
      .set("Authorization", `Bearer ${token}`);

  const transactionVersion = async (transactionId: string) =>
    Number(
      (await db()
        .collection("transactions")
        .findOne({ _id: oid(transactionId) }))!.version ?? 0,
    );
  const statusOf = async (transactionId: string) =>
    (await db()
      .collection("transactions")
      .findOne({ _id: oid(transactionId) }))!.status;
  const attemptOf = async (attemptId: string) =>
    (await db()
      .collection("payment_attempts")
      .findOne({ _id: oid(attemptId) }))!;
  const paymentsOf = (transactionId: string) =>
    db()
      .collection("payments")
      .find({ transaction_id: oid(transactionId) })
      .toArray();
  const countOf = (collection: string, filter: Record<string, unknown>) =>
    db().collection(collection).countDocuments(filter);

  // Không có tiền được ghi, không cấp gói, transaction vẫn PENDING.
  async function expectNothingApplied(transactionId: string, saleId: string) {
    expect(await paymentsOf(transactionId)).toHaveLength(0);
    expect(
      await countOf("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(0);
    expect(await countOf("memberships", { service_sale_id: oid(saleId) })).toBe(
      0,
    );
    expect(await statusOf(transactionId)).toBe("PENDING");
  }
  // Redirect 302 về đúng trang kết quả frontend đã cấu hình (allowlist), không về địa chỉ nào khác.
  function expectResultRedirect(
    response: request.Response,
    attemptId?: string,
  ) {
    expect(response.status).toBe(302);
    const location = new URL(String(response.headers.location));
    expect(`${location.origin}${location.pathname}`).toBe(
      vnpayEnv.VNPAY_FRONTEND_RESULT_URL,
    );
    if (attemptId) expect(location.searchParams.get("attempt")).toBe(attemptId);
  }

  // ---------- TC05 ----------
  it("US-68-TC05: Return báo thành công trước IPN, QUERYDR còn chờ (01) → chỉ redirect 302 về trang kết quả ?attempt=<id>; không payment, không membership", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    expectResultRedirect(
      await vnpayReturn(signed(receipt(merchantRef))),
      attemptId,
    );
    await expectNothingApplied(transactionId, saleId);
    expect((await attemptOf(attemptId)).status).not.toBe("SUCCEEDED");
  });

  it("US-68-TC05: Return báo thành công nhưng QUERYDR lỗi mạng → vẫn redirect, không ghi tiền từ tham số trên URL", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    answer = async () => {
      throw new TypeError("fetch failed");
    };
    expectResultRedirect(
      await vnpayReturn(signed(receipt(merchantRef))),
      attemptId,
    );
    await expectNothingApplied(transactionId, saleId);
  });

  it("US-68-TC05: Return giả mạo (sai chữ ký) → chỉ redirect về trang kết quả; không payment, không membership, attempt không đổi sang SUCCEEDED", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    const forged = {
      ...receipt(merchantRef),
      vnp_SecureHashType: "HmacSHA512",
      vnp_SecureHash: "a".repeat(128),
    };
    expectResultRedirect(await vnpayReturn(forged));
    await expectNothingApplied(transactionId, saleId);
    expect((await attemptOf(attemptId)).status).not.toBe("SUCCEEDED");
  });

  it('US-68-TC05: sau Return, Member xem GET /me/payment-attempts/:id → 200, attempt chưa SUCCEEDED, transactionStatus PENDING ("Đang xác minh")', async () => {
    const { attemptId, merchantRef } = await openAttempt();
    await vnpayReturn(signed(receipt(merchantRef)));
    const view = await attemptView(attemptId);
    expect(view.status).toBe(200);
    expect(view.body.attemptId).toBe(attemptId);
    expect(view.body.status).not.toBe("SUCCEEDED");
    expect(view.body.transactionStatus).toBe("PENDING");
    expect(typeof view.body.expiresAt).toBe("string");
  });

  // ---------- TC16 ----------
  it("US-68-TC16: IPN không đến, trình duyệt đóng; Staff reconcile, QUERYDR báo thành công → settle như TC06: một payment APPLIED SYSTEM, một invoice, membership, transaction SETTLED", async () => {
    const { transactionId, saleId, attemptId } = await openAttempt();
    answer = async (query) => queryResponse(query);
    const response = await reconcile(attemptId);
    expect([200, 201]).toContain(response.status);

    const payments = await paymentsOf(transactionId);
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      method: "VNPAY",
      status: "SUCCEEDED",
      allocation_status: "APPLIED",
      verified_actor_type: "SYSTEM",
      reference: `VNPAY:SANDBOX:${TMN_CODE}:14712345`,
      provider_transaction_no: "14712345",
    });
    expect(String(payments[0].amount)).toBe("500000");
    // paid_at = vnp_PayDate của QUERYDR (10:05 GMT+7), không phải giờ server gọi đối soát.
    expect(new Date(payments[0].paid_at).toISOString()).toBe(
      "2026-11-01T03:05:00.000Z",
    );
    expect(
      await countOf("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(1);
    expect(await countOf("memberships", { service_sale_id: oid(saleId) })).toBe(
      1,
    );
    expect(await statusOf(transactionId)).toBe("SETTLED");
    expect((await attemptOf(attemptId)).status).toBe("SUCCEEDED");
  });

  it("US-68-TC16: request QUERYDR gửi cổng đúng [V4]: querydr 2.1.0, TmnCode, TxnRef = merchant_ref, TransactionDate = create_date của attempt, CreateDate = giờ server GMT+7, checksum đúng", async () => {
    const { attemptId, merchantRef, createDate } = await openAttempt();
    started.setNow(new Date("2026-11-01T03:20:00Z"));
    answer = async (q) => queryResponse(q);
    await reconcile(attemptId);

    expect(queries.length).toBeGreaterThanOrEqual(1);
    const sent = queries[0];
    expect(sent).toMatchObject({
      vnp_Version: "2.1.0",
      vnp_Command: "querydr",
      vnp_TmnCode: TMN_CODE,
      vnp_TxnRef: merchantRef,
      vnp_TransactionDate: createDate,
      vnp_CreateDate: "20261101102000",
    });
    expect(sent.vnp_RequestId).toMatch(/^[A-Za-z0-9]{1,32}$/);
    expect(sent.vnp_IpAddr).toBeTruthy();
    expect(sent.vnp_OrderInfo).toBeTruthy();
    expect(sent.vnp_SecureHash).toBe(
      hmac(QUERY_REQUEST_FIELDS.map((key) => sent[key] ?? "").join("|")),
    );
  });

  it("US-68-TC16: gọi reconcile lại (cùng key và key khác), rồi IPN của cùng receipt đến muộn → không lặp payment/invoice/membership; IPN trả 02", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    answer = async (q) => queryResponse(q);
    const key = randomUUID();
    const first = await reconcile(attemptId, world.tokens.STAFF, key);
    expect([200, 201]).toContain(first.status);
    const replay = await reconcile(attemptId, world.tokens.STAFF, key);
    expect(replay.status).toBe(first.status);
    expect(replay.body).toEqual(first.body);
    await reconcile(attemptId);
    expectRsp(await ipn(signed(receipt(merchantRef))), "02");

    expect(await paymentsOf(transactionId)).toHaveLength(1);
    expect(
      await countOf("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(1);
    expect(await countOf("memberships", { service_sale_id: oid(saleId) })).toBe(
      1,
    );
  });

  // ---------- TC17 (QUERYDR) ----------
  const notFinalCases: Array<[string, (q: QueryBody) => Promise<Response>]> = [
    [
      "TransactionStatus 01 (chưa hoàn tất)",
      async (q) =>
        queryResponse(q, {
          vnp_TransactionStatus: "01",
          vnp_TransactionNo: "0",
          vnp_PayDate: "",
        }),
    ],
    [
      "TransactionStatus 07 (nghi ngờ gian lận)",
      async (q) => queryResponse(q, { vnp_TransactionStatus: "07" }),
    ],
    [
      "TransactionStatus 04 (đảo – bị trừ tiền nhưng chưa thành công ở VNPAY)",
      async (q) => queryResponse(q, { vnp_TransactionStatus: "04" }),
    ],
    [
      "ResponseCode 91 (không tìm thấy giao dịch)",
      async (q) =>
        queryResponse(q, {
          vnp_ResponseCode: "91",
          vnp_Message: "Transaction not found",
          vnp_TransactionStatus: "",
          vnp_TransactionNo: "",
          vnp_PayDate: "",
        }),
    ],
    [
      "ResponseCode 99 (lỗi khác)",
      async (q) =>
        queryResponse(q, {
          vnp_ResponseCode: "99",
          vnp_Message: "Unknown error",
          vnp_TransactionStatus: "",
          vnp_TransactionNo: "",
          vnp_PayDate: "",
        }),
    ],
    [
      "timeout/lỗi mạng",
      async () => {
        throw new TypeError("fetch failed");
      },
    ],
    [
      "phản hồi sai chữ ký (dù báo thành công)",
      async (q) => queryResponse(q, {}, true),
    ],
  ];

  it.each(notFinalCases)(
    "US-68-TC17: QUERYDR %s → attempt PENDING/UNKNOWN, không FAILED, không ghi tiền; Member không tạo được attempt mới (409 PAYMENT_IN_PROGRESS)",
    async (_label, reply) => {
      const { transactionId, saleId, attemptId } = await openAttempt();
      answer = reply;
      const response = await reconcile(attemptId);
      expect(response.status).not.toBe(500);

      const attempt = await attemptOf(attemptId);
      expect(["PENDING", "UNKNOWN"]).toContain(attempt.status);
      await expectNothingApplied(transactionId, saleId);
      const again = await createAttempt(transactionId);
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe("PAYMENT_IN_PROGRESS");
    },
  );

  it("US-68-TC17: QUERYDR tra được, TransactionStatus 02 (giao dịch thất bại) → attempt FAILED (D14); không ghi tiền; Member tạo được attempt mới", async () => {
    const { transactionId, saleId, attemptId } = await openAttempt();
    answer = async (q) =>
      queryResponse(q, {
        vnp_ResponseCode: "00",
        vnp_TransactionStatus: "02",
        vnp_TransactionNo: "0",
        vnp_PayDate: "",
      });
    expect([200, 201]).toContain((await reconcile(attemptId)).status);
    expect((await attemptOf(attemptId)).status).toBe("FAILED");
    await expectNothingApplied(transactionId, saleId);
    expect((await createAttempt(transactionId)).status).toBe(201);
  });

  it("US-68-TC17: QUERYDR tra không thành công (ResponseCode 99) dù TransactionStatus 02 → chưa biết, không FAILED (D14)", async () => {
    const { transactionId, saleId, attemptId } = await openAttempt();
    answer = async (q) =>
      queryResponse(q, {
        vnp_ResponseCode: "99",
        vnp_TransactionStatus: "02",
        vnp_TransactionNo: "0",
        vnp_PayDate: "",
      });
    await reconcile(attemptId);
    expect(["PENDING", "UNKNOWN"]).toContain(
      (await attemptOf(attemptId)).status,
    );
    await expectNothingApplied(transactionId, saleId);
  });

  // ---------- TC16: worker đối soát (D16: test gọi VnpayReconcileService.runDue()) ----------
  const runWorker = () => world.app.get(VnpayReconcileService).runDue();

  it("US-68-TC16: worker – Member đóng trình duyệt, không IPN/Return; URL chưa hết hạn thì chưa hỏi; hết hạn thì hỏi QUERYDR và settle như TC06; lượt sau không hỏi lại", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    answer = async (q) => queryResponse(q);
    await runWorker();
    expect(queries).toHaveLength(0);

    // URL hết hạn sau 15 phút (03:15Z); URL hết hạn không chứng minh không có tiền nên vẫn phải hỏi cổng.
    started.setNow(new Date("2026-11-01T03:16:00Z"));
    await runWorker();
    expect(queries.filter((q) => q.vnp_TxnRef === merchantRef)).toHaveLength(1);
    expect(await statusOf(transactionId)).toBe("SETTLED");
    expect(await paymentsOf(transactionId)).toHaveLength(1);
    expect(await countOf("memberships", { service_sale_id: oid(saleId) })).toBe(
      1,
    );
    expect((await attemptOf(attemptId)).status).toBe("SUCCEEDED");

    started.setNow(new Date("2026-11-01T05:00:00Z"));
    await runWorker();
    expect(queries).toHaveLength(1);
  });

  it("US-68-TC16: worker – attempt chưa rõ được hỏi sau 1, 5, 15 phút; hỏi đủ 3 lần vẫn chưa rõ → MANUAL, không hỏi nữa, không FAILED, nằm trong hàng đợi", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    // IPN báo đang xử lý lúc 03:06Z → chưa rõ; cổng tiếp tục trả 01 cho mọi lần QUERYDR (answer mặc định).
    expectRsp(
      await ipn(
        signed(
          receipt(merchantRef, {
            vnp_ResponseCode: "00",
            vnp_TransactionStatus: "01",
            vnp_TransactionNo: "14700001",
          }),
        ),
      ),
      "00",
    );
    const asked = () =>
      queries.filter((q) => q.vnp_TxnRef === merchantRef).length;
    const runAt = async (iso: string) => {
      started.setNow(new Date(iso));
      await runWorker();
      return asked();
    };

    expect(await runAt("2026-11-01T03:06:30Z")).toBe(0); // chưa đủ 1 phút
    expect(await runAt("2026-11-01T03:07:00Z")).toBe(1); // lần 1: sau 1 phút
    expect(await runAt("2026-11-01T03:11:30Z")).toBe(1); // chưa đủ 5 phút
    expect(await runAt("2026-11-01T03:12:00Z")).toBe(2); // lần 2: sau 5 phút
    expect(await runAt("2026-11-01T03:26:30Z")).toBe(2); // chưa đủ 15 phút
    expect(await runAt("2026-11-01T03:27:00Z")).toBe(3); // lần 3: sau 15 phút
    const attempt = await attemptOf(attemptId);
    expect(attempt.reconciliation_state).toBe("MANUAL");
    expect(["PENDING", "UNKNOWN"]).toContain(attempt.status);
    expect(await runAt("2026-11-01T06:00:00Z")).toBe(3); // MANUAL: worker không hỏi nữa, chờ Staff

    await expectNothingApplied(transactionId, saleId);
    expect(JSON.stringify((await reconciliationQueue()).body)).toContain(
      attemptId,
    );
  });

  it("US-68-TC17: QUERYDR chưa rõ → attempt được lên lịch đối soát (reconciliation_state không phải NONE/RESOLVED)", async () => {
    const { attemptId } = await openAttempt();
    await reconcile(attemptId);
    expect(["SCHEDULED", "MANUAL"]).toContain(
      (await attemptOf(attemptId)).reconciliation_state,
    );
  });

  // ---------- TC18 ----------
  it("US-68-TC18: GET /me/payment-attempts/:id chỉ trả các field của hợp đồng, không có raw callback/dữ liệu ngân hàng", async () => {
    const { attemptId, merchantRef } = await openAttempt();
    expectRsp(await ipn(signed(receipt(merchantRef))), "00");
    const view = await attemptView(attemptId);
    expect(view.status).toBe(200);
    const allowed = [
      "attemptId",
      "status",
      "transactionStatus",
      "applicationState",
      "refundState",
      "expiresAt",
      "sourceType",
      "orderCode",
      "pickupLocation",
    ];
    expect(
      Object.keys(view.body).filter((key) => !allowed.includes(key)),
    ).toEqual([]);
    expect(view.body).toMatchObject({
      attemptId,
      status: "SUCCEEDED",
      transactionStatus: "SETTLED",
    });
    const text = JSON.stringify(view.body);
    for (const secret of ["vnp_", "VNP14712345", "NCB", SECRET, merchantRef])
      expect(text).not.toContain(secret);
  });

  it("US-68-TC18: Member khác xem attempt → 404; Staff gọi API /me → 403; id không tồn tại → 404", async () => {
    const { attemptId } = await openAttempt();
    expect(
      (await attemptView(attemptId, world.tokens.otherMember)).status,
    ).toBe(404);
    expect((await attemptView(attemptId, world.tokens.STAFF)).status).toBe(403);
    expect((await attemptView(new Types.ObjectId().toHexString())).status).toBe(
      404,
    );
  });

  it("US-68-TC18: Member không gọi được reconcile và hàng đợi đối soát (403); reconcile attempt không tồn tại → 404", async () => {
    const { attemptId } = await openAttempt();
    expect((await reconcile(attemptId, world.tokens.member)).status).toBe(403);
    expect((await reconciliationQueue(world.tokens.member)).status).toBe(403);
    expect((await reconcile(new Types.ObjectId().toHexString())).status).toBe(
      404,
    );
    expect(queries).toHaveLength(0);
  });

  it("US-68-TC18: Return có thêm tham số địa chỉ lạ (returnUrl, redirect, next) → vẫn chỉ redirect về trang kết quả đã cấu hình", async () => {
    const { attemptId, merchantRef } = await openAttempt();
    const evil = "https://evil.example/steal";
    const params = {
      ...signed(receipt(merchantRef)),
      returnUrl: evil,
      redirect: evil,
      next: evil,
    };
    const response = await vnpayReturn(params);
    expectResultRedirect(response, attemptId);
    expect(String(response.headers.location)).not.toContain("evil.example");
  });

  it("US-68-TC18: replay IPN của attempt A không chạm attempt B của Member khác; lần gửi lại trả 02", async () => {
    const a = await openAttempt();
    started.setNow(new Date("2026-11-01T03:00:00Z"));
    const b = await openAttempt(world.tokens.otherMember);
    const query = signed(receipt(a.merchantRef));
    expectRsp(await ipn(query), "00");
    expectRsp(await ipn(query), "02");

    expect(await statusOf(a.transactionId)).toBe("SETTLED");
    await expectNothingApplied(b.transactionId, b.saleId);
    expect(["CREATED", "PENDING"]).toContain(
      (await attemptOf(b.attemptId)).status,
    );
  });

  it("US-68-TC18: hàng đợi đối soát (Staff) có attempt có case OPEN và attempt chưa rõ đã quá hạn", async () => {
    // Attempt 1: IPN lệch số tiền → case AMOUNT_MISMATCH OPEN (bước 5).
    const mismatch = await openAttempt();
    expectRsp(
      await ipn(
        signed(receipt(mismatch.merchantRef, { vnp_Amount: "40000000" })),
      ),
      "04",
    );
    // Attempt 2 (Member khác): IPN báo đang xử lý (01) → chưa rõ; đồng hồ qua hơn 1 giờ → quá lịch đối soát và hết hạn URL.
    started.setNow(new Date("2026-11-01T03:00:00Z"));
    const pending = await openAttempt(world.tokens.otherMember);
    expectRsp(
      await ipn(
        signed(
          receipt(pending.merchantRef, {
            vnp_ResponseCode: "00",
            vnp_TransactionStatus: "01",
            vnp_TransactionNo: "14700001",
          }),
        ),
      ),
      "00",
    );

    started.setNow(new Date("2026-11-01T04:10:00Z"));
    const queue = await reconciliationQueue();
    expect(queue.status).toBe(200);
    const text = JSON.stringify(queue.body);
    expect(text).toContain(mismatch.attemptId);
    expect(text).toContain(pending.attemptId);
  });

  it("US-68-TC18: attempt đã SUCCEEDED qua QUERYDR không nằm trong hàng đợi đối soát", async () => {
    const done = await openAttempt();
    answer = async (q) => queryResponse(q);
    await reconcile(done.attemptId);
    expect((await attemptOf(done.attemptId)).status).toBe("SUCCEEDED");
    started.setNow(new Date("2026-11-01T04:10:00Z"));
    const queue = await reconciliationQueue();
    expect(queue.status).toBe(200);
    expect(JSON.stringify(queue.body)).not.toContain(done.attemptId);
  });
});
