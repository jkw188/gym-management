// Kiểm thử backend (Jest + Supertest + MongoDB replica set thật) – US-68 bước 5: IPN VNPAY đi qua GatewayCallbackService.apply:
// kiểm chữ ký/merchant/số tiền, phân loại kết quả cổng và áp dụng tiền (payment APPLIED + SYSTEM) cho gói REGISTER (TC06, 08, 09, 15, 17).
// IPN được test tự ký bằng secret test (không gọi Sandbox thật).
import { createHmac, randomUUID } from "node:crypto";
import request from "supertest";
import { Types } from "mongoose";
import { NotificationsService } from "../src/modules/notifications/notifications.service";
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

const SECRET = "US68STEP5TESTSECRETUS68STEP5TEST";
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

// Chữ ký VNPAY tính độc lập (spec US-68-F03): bỏ rỗng và vnp_SecureHash/Type, sắp key, encode URL (space → +), HMAC-SHA512 hex.
function sign(params: Record<string, string>, secret = SECRET) {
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
  return createHmac("sha512", secret)
    .update(Buffer.from(data, "utf-8"))
    .digest("hex");
}

// Thông điệp IPN theo bảng RspCode của spec (mục 5 API).
const RSP = {
  "00": "Confirm Success",
  "01": "Order not found",
  "02": "Order already confirmed",
  "04": "Invalid amount",
  "97": "Invalid signature",
  "99": "Unknown error",
} as const;

describe("US-68 bước 5 – IPN VNPAY: kiểm chứng, phân loại kết quả, áp dụng tiền cho gói REGISTER", () => {
  let started: Us18App;
  let world: Us18World;
  const api = us18Api(() => world);

  beforeAll(async () => {
    started = await startUs18App("gym_management_test_us68_ipn", {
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
  });
  afterEach(() => jest.restoreAllMocks());

  const oid = (id: string) => new Types.ObjectId(id);
  const db = () => world.connection;

  // Member tự đăng ký gói 500000đ (US-18) rồi tạo attempt VNPAY (bước 4). Sau đó đồng hồ server qua 03:06Z.
  async function openAttempt() {
    await api.setPlanPrice("500000");
    const sale = await api
      .register(api.selfInput({ preferredPaymentMethod: "TRANSFER" }))
      .expect(201);
    const transactionId = sale.body.transactionId as string,
      saleId = sale.body.saleId as string;
    const version = Number(
      (await db()
        .collection("transactions")
        .findOne({ _id: oid(transactionId) }))!.version ?? 0,
    );
    const created = await request(world.app.getHttpServer())
      .post(`/api/me/transactions/${transactionId}/vnpay-attempts`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.member}`)
      .set("Idempotency-Key", randomUUID())
      .send({ version })
      .expect(201);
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
    };
  }

  // Kết quả IPN thành công VNPAY gửi về: trả 10:05 GMT+7 = 03:05Z, mã giao dịch cổng 14712345.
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
  const signed = (params: Record<string, string>, secret = SECRET) => ({
    ...params,
    vnp_SecureHashType: "HmacSHA512",
    vnp_SecureHash: sign(params, secret),
  });
  // IPN là GET public: không JWT, không Origin. Query tự dựng để kiểm soát được field lặp.
  const ipn = (query: Record<string, string> | string) =>
    request(world.app.getHttpServer()).get(
      `/api/payments/vnpay/ipn?${typeof query === "string" ? query : new URLSearchParams(query).toString()}`,
    );
  const expectRsp = (response: request.Response, code: keyof typeof RSP) => {
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ RspCode: code, Message: RSP[code] });
  };

  const paymentsOf = (transactionId: string) =>
    db()
      .collection("payments")
      .find({ transaction_id: oid(transactionId) })
      .toArray();
  const statusOf = async (transactionId: string) =>
    (await db()
      .collection("transactions")
      .findOne({ _id: oid(transactionId) }))!.status;
  const attemptOf = (attemptId: string) =>
    db()
      .collection("payment_attempts")
      .findOne({ _id: oid(attemptId) });
  const countOf = (collection: string, filter: Record<string, unknown>) =>
    db().collection(collection).countDocuments(filter);
  const expectNothingApplied = async (
    transactionId: string,
    saleId: string,
  ) => {
    expect(await paymentsOf(transactionId)).toHaveLength(0);
    expect(
      await countOf("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(0);
    expect(await countOf("memberships", { service_sale_id: oid(saleId) })).toBe(
      0,
    );
    expect(await statusOf(transactionId)).toBe("PENDING");
  };

  // ---------- TC06 ----------
  it("US-68-TC06: IPN hợp lệ, đủ tiền, gói REGISTER còn hợp lệ → RspCode 00; một payment APPLIED SYSTEM, một invoice, activation, SETTLED", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    expectRsp(await ipn(signed(receipt(merchantRef))), "00");

    const payments = await paymentsOf(transactionId);
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      method: "VNPAY",
      status: "SUCCEEDED",
      allocation_status: "APPLIED",
      verified_actor_type: "SYSTEM",
      reference: `VNPAY:SANDBOX:${TMN_CODE}:14712345`,
      provider_transaction_no: "14712345",
      provider_bank_code: "NCB",
    });
    expect(String(payments[0].amount)).toBe("500000");
    expect(String(payments[0].provider_attempt_id)).toBe(attemptId);
    expect(payments[0].verified_by).toBeUndefined();
    // paid_at = vnp_PayDate đã xác minh (GMT+7); verified_at = giờ server.
    expect(new Date(payments[0].paid_at).toISOString()).toBe(
      "2026-11-01T03:05:00.000Z",
    );
    expect(new Date(payments[0].verified_at).toISOString()).toBe(
      "2026-11-01T03:06:00.000Z",
    );

    expect(
      await countOf("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(1);
    expect(await countOf("memberships", { service_sale_id: oid(saleId) })).toBe(
      1,
    );
    expect(await statusOf(transactionId)).toBe("SETTLED");
    expect((await attemptOf(attemptId))!.status).toBe("SUCCEEDED");
  });

  it('US-68-TC06: thông báo "đăng ký thành công" được ghi đúng một lần cho Member', async () => {
    const { saleId, merchantRef } = await openAttempt();
    expectRsp(await ipn(signed(receipt(merchantRef))), "00");
    expect(
      await countOf("notifications", {
        event_key: `SERVICE_SALE_SETTLED:${saleId}`,
      }),
    ).toBe(1);
  });

  // ---------- TC08 ----------
  it("US-68-TC08: sai chữ ký → RspCode 97, không áp dụng tiền, attempt vẫn CREATED", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    expectRsp(
      await ipn(
        signed(receipt(merchantRef), "WRONGSECRETWRONGSECRETWRONGSECRE"),
      ),
      "97",
    );
    await expectNothingApplied(transactionId, saleId);
    expect((await attemptOf(attemptId))!.status).toBe("CREATED");
  });

  it("US-68-TC08: chữ ký đúng nhưng sửa số tiền sau khi ký (giả mạo) → RspCode 97, không áp dụng tiền", async () => {
    const { transactionId, saleId, merchantRef } = await openAttempt();
    const tampered = { ...signed(receipt(merchantRef)), vnp_Amount: "100" };
    expectRsp(await ipn(tampered), "97");
    await expectNothingApplied(transactionId, saleId);
  });

  it("US-68-TC08: thiếu chữ ký → RspCode 97, không áp dụng tiền", async () => {
    const { transactionId, saleId, merchantRef } = await openAttempt();
    expectRsp(await ipn(receipt(merchantRef)), "97");
    await expectNothingApplied(transactionId, saleId);
  });

  it("US-68-TC08: query có field lặp (vnp_Amount hai lần) → RspCode 97, không áp dụng tiền (spec F03 chặn field lặp/mảng)", async () => {
    const { transactionId, saleId, merchantRef } = await openAttempt();
    const query = `${new URLSearchParams(signed(receipt(merchantRef))).toString()}&vnp_Amount=50000000`;
    expectRsp(await ipn(query), "97");
    await expectNothingApplied(transactionId, saleId);
  });

  it("US-68-TC08: TmnCode khác cấu hình (ký đúng secret) → RspCode 01, không áp dụng tiền", async () => {
    const { transactionId, saleId, merchantRef } = await openAttempt();
    expectRsp(
      await ipn(signed(receipt(merchantRef, { vnp_TmnCode: "OTHER001" }))),
      "01",
    );
    await expectNothingApplied(transactionId, saleId);
  });

  it("US-68-TC08: vnp_TxnRef không khớp attempt nào → RspCode 01", async () => {
    const { transactionId, saleId } = await openAttempt();
    expectRsp(
      await ipn(signed(receipt(new Types.ObjectId().toHexString()))),
      "01",
    );
    await expectNothingApplied(transactionId, saleId);
  });

  it("US-68-TC08: số tiền lệch với attempt → RspCode 04, không áp dụng tiền, mở case AMOUNT_MISMATCH", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    expectRsp(
      await ipn(signed(receipt(merchantRef, { vnp_Amount: "49999900" }))),
      "04",
    );
    expect(
      (await paymentsOf(transactionId)).filter(
        (payment) => payment.allocation_status === "APPLIED",
      ),
    ).toHaveLength(0);
    expect(
      await countOf("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(0);
    expect(await countOf("memberships", { service_sale_id: oid(saleId) })).toBe(
      0,
    );
    expect(await statusOf(transactionId)).toBe("PENDING");
    const cases = await db()
      .collection("gateway_reconciliation_cases")
      .find({ attempt_id: oid(attemptId) })
      .toArray();
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({
      cause: "AMOUNT_MISMATCH",
      status: "OPEN",
    });
  });

  it("US-68-TC08: tiền tệ khác VND → RspCode 04 (D10), không áp dụng tiền, mở case AMOUNT_MISMATCH", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    expectRsp(
      await ipn(signed(receipt(merchantRef, { vnp_CurrCode: "USD" }))),
      "04",
    );
    await expectNothingApplied(transactionId, saleId);
    expect(
      await countOf("gateway_reconciliation_cases", {
        attempt_id: oid(attemptId),
        cause: "AMOUNT_MISMATCH",
        status: "OPEN",
      }),
    ).toBe(1);
  });

  // Spec mục 5 + D09: báo thành công nhưng thiếu/sai giờ trả hoặc mã giao dịch cổng → không ghi payment,
  // attempt UNKNOWN chờ đối soát, mở case đúng lý do, IPN trả 00 vì đã lưu bền vững.
  it.each([
    ["thiếu vnp_PayDate", { vnp_PayDate: "" }, "MISSING_PAY_DATE"],
    [
      "vnp_PayDate là ngày không có thật (tháng 13)",
      { vnp_PayDate: "20261301100500" },
      "MISSING_PAY_DATE",
    ],
    ["thiếu vnp_TransactionNo", { vnp_TransactionNo: "" }, "UNKNOWN_OUTCOME"],
  ])(
    "US-68-TC08: báo thành công nhưng %s → RspCode 00, không payment, attempt UNKNOWN + SCHEDULED, mở case %s",
    async (_label, change, cause) => {
      const { transactionId, saleId, attemptId, merchantRef } =
        await openAttempt();
      // Giá trị rỗng = VNPAY không gửi field đó (bỏ khỏi query trước khi ký).
      const params = receipt(merchantRef, change);
      for (const key of Object.keys(params))
        if (params[key] === "") delete params[key];
      expectRsp(await ipn(signed(params)), "00");
      await expectNothingApplied(transactionId, saleId);
      const attempt = (await attemptOf(attemptId))!;
      expect(attempt.status).toBe("UNKNOWN");
      expect(attempt.reconciliation_state).toBe("SCHEDULED");
      const cases = await db()
        .collection("gateway_reconciliation_cases")
        .find({ attempt_id: oid(attemptId) })
        .toArray();
      expect(cases).toHaveLength(1);
      expect(cases[0]).toMatchObject({ cause, status: "OPEN" });
    },
  );

  // ---------- TC09 ----------
  it("US-68-TC09: IPN lặp lại cùng receipt → lần sau RspCode 02; vẫn một payment, một invoice, một membership, một thông báo", async () => {
    const { transactionId, saleId, merchantRef } = await openAttempt();
    const query = signed(receipt(merchantRef));
    expectRsp(await ipn(query), "00");
    expectRsp(await ipn(query), "02");
    expectRsp(await ipn(query), "02");
    expect(await paymentsOf(transactionId)).toHaveLength(1);
    expect(
      await countOf("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(1);
    expect(await countOf("memberships", { service_sale_id: oid(saleId) })).toBe(
      1,
    );
    expect(
      await countOf("notifications", {
        event_key: `SERVICE_SALE_SETTLED:${saleId}`,
      }),
    ).toBe(1);
  });

  it("US-68-TC09: hai IPN cùng receipt đến đồng thời → đúng một lần áp dụng; mỗi response là 00 hoặc 02, có đúng một 00", async () => {
    const { transactionId, saleId, merchantRef } = await openAttempt();
    const query = signed(receipt(merchantRef));
    const responses = await Promise.all([ipn(query), ipn(query)]);
    const codes = responses.map((response) => response.body.RspCode).sort();
    expect(codes).toEqual(["00", "02"]);
    expect(await paymentsOf(transactionId)).toHaveLength(1);
    expect(await countOf("memberships", { service_sale_id: oid(saleId) })).toBe(
      1,
    );
  });

  // ---------- TC15 ----------
  it("US-68-TC15: DB lỗi trước commit → rollback hết, RspCode 99; VNPAY gửi lại thì áp dụng bình thường (00)", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    // Giả lập lỗi ở bước ghi thông báo, bước này nằm CÙNG MongoDB transaction với payment/invoice/activation (spec F06).
    jest
      .spyOn(world.app.get(NotificationsService), "persistBusinessEvent")
      .mockRejectedValueOnce(new Error("Giả lập DB lỗi trước commit"));
    const query = signed(receipt(merchantRef));
    expectRsp(await ipn(query), "99");
    await expectNothingApplied(transactionId, saleId);
    expect((await attemptOf(attemptId))!.status).not.toBe("SUCCEEDED");

    expectRsp(await ipn(query), "00");
    expect(await paymentsOf(transactionId)).toHaveLength(1);
    expect(await statusOf(transactionId)).toBe("SETTLED");
  });

  it("US-68-TC15: mất response sau commit → VNPAY gọi lại thấy receipt đã có → RspCode 02, không ghi thêm", async () => {
    const { transactionId, saleId, merchantRef } = await openAttempt();
    const query = signed(receipt(merchantRef));
    await ipn(query); // response lần đầu coi như bị mất trên đường về VNPAY
    expectRsp(await ipn(query), "02");
    expect(await paymentsOf(transactionId)).toHaveLength(1);
    expect(
      await countOf("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(1);
    expect(await countOf("memberships", { service_sale_id: oid(saleId) })).toBe(
      1,
    );
  });

  // ---------- TC17 (phần IPN) ----------
  it.each([
    [
      "đang xử lý (TransactionStatus 01)",
      { vnp_ResponseCode: "00", vnp_TransactionStatus: "01" },
    ],
    [
      "nghi ngờ (ResponseCode 07)",
      { vnp_ResponseCode: "07", vnp_TransactionStatus: "07" },
    ],
    [
      "mâu thuẫn (ResponseCode 00 nhưng TransactionStatus 02)",
      { vnp_ResponseCode: "00", vnp_TransactionStatus: "02" },
    ],
    // Đảo: khách đã bị trừ tiền ở ngân hàng nhưng VNPAY chưa ghi thành công → không được coi là thất bại dù mã là 24.
    [
      "đảo (ResponseCode 24 nhưng TransactionStatus 04)",
      { vnp_ResponseCode: "24", vnp_TransactionStatus: "04" },
    ],
  ])(
    "US-68-TC17: IPN %s → RspCode 00 (D09), attempt UNKNOWN/PENDING, lên lịch đối soát, không FAILED, không payment, không cho tạo attempt mới",
    async (_label, codes) => {
      const { transactionId, saleId, attemptId, merchantRef } =
        await openAttempt();
      expectRsp(await ipn(signed(receipt(merchantRef, codes))), "00");
      await expectNothingApplied(transactionId, saleId);
      const attempt = (await attemptOf(attemptId))!;
      expect(["UNKNOWN", "PENDING"]).toContain(attempt.status);
      expect(attempt.reconciliation_state).toBe("SCHEDULED");
      expect(attempt.next_reconcile_at).toBeInstanceOf(Date);

      const again = await request(world.app.getHttpServer())
        .post(`/api/me/transactions/${transactionId}/vnpay-attempts`)
        .set("Origin", origin)
        .set("Authorization", `Bearer ${world.tokens.member}`)
        .set("Idempotency-Key", randomUUID())
        .send({
          version: Number(
            (await db()
              .collection("transactions")
              .findOne({ _id: oid(transactionId) }))!.version ?? 0,
          ),
        });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe("PAYMENT_IN_PROGRESS");
    },
  );

  // D07: mã thất bại chắc chắn kèm TransactionStatus 02. 09 và 10 được thêm vào D07 ở spec 1.4-kit.
  it.each([
    ["24 khách hủy", "24"],
    ["09 thẻ chưa đăng ký Internet Banking", "09"],
    ["10 xác thực sai quá 3 lần", "10"],
  ])(
    "US-68-TC17: đối chứng – mã thất bại rõ ràng (%s) + TransactionStatus 02 → RspCode 00 (D09), attempt FAILED, transaction vẫn PENDING, Member tạo được attempt mới (F11)",
    async (_label, responseCode) => {
      const { transactionId, saleId, attemptId, merchantRef } =
        await openAttempt();
      expectRsp(
        await ipn(
          signed(
            receipt(merchantRef, {
              vnp_ResponseCode: responseCode,
              vnp_TransactionStatus: "02",
            }),
          ),
        ),
        "00",
      );
      await expectNothingApplied(transactionId, saleId);
      expect((await attemptOf(attemptId))!.status).toBe("FAILED");

      const version = Number(
        (await db()
          .collection("transactions")
          .findOne({ _id: oid(transactionId) }))!.version ?? 0,
      );
      await request(world.app.getHttpServer())
        .post(`/api/me/transactions/${transactionId}/vnpay-attempts`)
        .set("Origin", origin)
        .set("Authorization", `Bearer ${world.tokens.member}`)
        .set("Idempotency-Key", randomUUID())
        .send({ version })
        .expect(201);
    },
  );
});
