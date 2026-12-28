// Kiểm thử backend (Jest + Supertest + MongoDB replica set thật) – US-68 bước 6: tiền cổng đến muộn hoặc thừa
// được ghi payment UNAPPLIED + nghĩa vụ hoàn PENDING + case đối soát, không hồi sinh nguồn, không cấp gói hai lần (TC10, 11, 13, 14).
// Phạm vi bước 6 là gói REGISTER; phần quote nâng cấp hết hạn (TC10, TC13) kiểm ở bước 8. IPN được test tự ký bằng secret test.
import { createHmac, randomUUID } from "node:crypto";
import request from "supertest";
import { Types } from "mongoose";
import { ensureRefundsIntegrity } from "../src/modules/refunds/refunds-migration";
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

const SECRET = "US68STEP6TESTSECRETUS68STEP6TEST";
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
  return createHmac("sha512", SECRET)
    .update(Buffer.from(data, "utf-8"))
    .digest("hex");
}

const RSP = {
  "00": "Confirm Success",
  "01": "Order not found",
  "02": "Order already confirmed",
  "04": "Invalid amount",
  "97": "Invalid signature",
  "99": "Unknown error",
} as const;

describe("US-68 bước 6 – tiền cổng muộn/thừa: payment UNAPPLIED + refund PENDING + case, nguồn không hồi sinh", () => {
  let started: Us18App;
  let world: Us18World;
  const api = us18Api(() => world);

  beforeAll(async () => {
    started = await startUs18App("gym_management_test_us68_late", {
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

  const oid = (id: string) => new Types.ObjectId(id);
  const db = () => world.connection;
  const server = () => world.app.getHttpServer();

  // Member tự đăng ký gói 500000đ (US-18) rồi tạo attempt VNPAY (bước 4). Sau đó đồng hồ server qua 03:06Z.
  async function openAttempt() {
    await api.setPlanPrice("500000");
    const sale = await api
      .register(api.selfInput({ preferredPaymentMethod: "TRANSFER" }))
      .expect(201);
    const transactionId = sale.body.transactionId as string,
      saleId = sale.body.saleId as string;
    const created = await request(server())
      .post(`/api/me/transactions/${transactionId}/vnpay-attempts`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.member}`)
      .set("Idempotency-Key", randomUUID())
      .send({ version: await transactionVersion(transactionId) })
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

  // Kết quả IPN thành công VNPAY gửi về: trả 10:05 GMT+7 = 03:05Z.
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
  const ipn = (query: Record<string, string>) =>
    request(server()).get(
      `/api/payments/vnpay/ipn?${new URLSearchParams(query).toString()}`,
    );
  const expectRsp = (response: request.Response, code: keyof typeof RSP) => {
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ RspCode: code, Message: RSP[code] });
  };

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
  const paymentsOf = (transactionId: string) =>
    db()
      .collection("payments")
      .find({ transaction_id: oid(transactionId) })
      .toArray();
  const refundsOf = (transactionId: string) =>
    db()
      .collection("refunds")
      .find({ transaction_id: oid(transactionId) })
      .toArray();
  const casesOf = (attemptId: string) =>
    db()
      .collection("gateway_reconciliation_cases")
      .find({ attempt_id: oid(attemptId) })
      .toArray();
  const countOf = (collection: string, filter: Record<string, unknown>) =>
    db().collection(collection).countDocuments(filter);

  // Staff hủy yêu cầu đăng ký ở quầy (US-14). Spec F10 không chặn thao tác này khi attempt còn mở.
  const staffCancel = async (saleId: string) => {
    const sale = (await db()
      .collection("service_sales")
      .findOne({ _id: oid(saleId) }))!;
    return request(server())
      .post(`/api/service-sales/${saleId}/cancel`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.STAFF}`)
      .set("Idempotency-Key", randomUUID())
      .send({
        version: Number(sale.version ?? 0),
        reason: "Khách đổi ý tại quầy",
      });
  };

  // Staff thu tiền mặt đủ 500000đ (US-22).
  const staffConfirmCash = (transactionId: string) =>
    request(server())
      .post(`/api/transactions/${transactionId}/confirm-payment`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.STAFF}`)
      .set("Idempotency-Key", randomUUID())
      .send({
        method: "CASH",
        amount: "500000",
        evidenceNote: "Đã đếm đủ tiền mặt thực nhận",
      });

  // F07/F08: khoản cổng muộn/thừa = payment VNPAY SUCCEEDED UNAPPLIED (SYSTEM), một refund PENDING đúng lý do,
  // số tiền hoàn không vượt payment, và một case OPEN trỏ tới payment đó.
  async function expectUnappliedWithRefund(
    transactionId: string,
    attemptId: string,
    transactionNo: string,
    reason: "LATE_GATEWAY_PAYMENT" | "EXCESS_GATEWAY_PAYMENT",
    cause: "LATE_PAYMENT" | "EXCESS_PAYMENT",
  ) {
    const gateway = (await paymentsOf(transactionId)).filter(
      (payment) => payment.method === "VNPAY",
    );
    expect(gateway).toHaveLength(1);
    expect(gateway[0]).toMatchObject({
      status: "SUCCEEDED",
      allocation_status: "UNAPPLIED",
      verified_actor_type: "SYSTEM",
      reference: `VNPAY:SANDBOX:${TMN_CODE}:${transactionNo}`,
      provider_transaction_no: transactionNo,
    });
    expect(String(gateway[0].amount)).toBe("500000");
    expect(String(gateway[0].provider_attempt_id)).toBe(attemptId);

    const refunds = await refundsOf(transactionId);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ reason, status: "PENDING" });
    expect(String(refunds[0].payment_id)).toBe(String(gateway[0]._id));
    expect(BigInt(String(refunds[0].amount))).toBeGreaterThan(0n);
    expect(BigInt(String(refunds[0].amount))).toBeLessThanOrEqual(
      BigInt(String(gateway[0].amount)),
    );

    const cases = (await casesOf(attemptId)).filter(
      (item) => item.cause === cause,
    );
    expect(cases).toHaveLength(1);
    expect(cases[0].status).toBe("OPEN");
    expect(String(cases[0].payment_id)).toBe(String(gateway[0]._id));
  }

  // ---------- TC10 ----------
  it("US-68-TC10: IPN thành công đến sau khi Staff hủy yêu cầu đăng ký → RspCode 00; payment UNAPPLIED + refund PENDING LATE_GATEWAY_PAYMENT + case LATE_PAYMENT; nguồn vẫn CANCELLED, không cấp gói", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    expect((await staffCancel(saleId)).status).toBe(200);
    expect(await statusOf(transactionId)).toBe("CANCELLED");

    expectRsp(await ipn(signed(receipt(merchantRef))), "00");
    await expectUnappliedWithRefund(
      transactionId,
      attemptId,
      "14712345",
      "LATE_GATEWAY_PAYMENT",
      "LATE_PAYMENT",
    );
    // Nguồn không hồi sinh: không invoice, không membership, transaction vẫn CANCELLED (sale không có trạng thái riêng).
    expect(await statusOf(transactionId)).toBe("CANCELLED");
    expect(
      await countOf("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(0);
    expect(await countOf("memberships", { service_sale_id: oid(saleId) })).toBe(
      0,
    );
    expect(
      (await paymentsOf(transactionId)).filter(
        (payment) => payment.allocation_status === "APPLIED",
      ),
    ).toHaveLength(0);
    // Attempt đã có kết quả cổng → không còn giữ slot đang chờ.
    expect(["CREATED", "PENDING", "UNKNOWN"]).not.toContain(
      (await db()
        .collection("payment_attempts")
        .findOne({ _id: oid(attemptId) }))!.status,
    );
  });

  it("US-68-TC10: VNPAY gửi lại IPN muộn đó → RspCode 02; vẫn một payment UNAPPLIED, một refund, một case", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    expect((await staffCancel(saleId)).status).toBe(200);
    const query = signed(receipt(merchantRef));
    expectRsp(await ipn(query), "00");
    expectRsp(await ipn(query), "02");
    expectRsp(await ipn(query), "02");
    await expectUnappliedWithRefund(
      transactionId,
      attemptId,
      "14712345",
      "LATE_GATEWAY_PAYMENT",
      "LATE_PAYMENT",
    );
  });

  it("US-68-TC10: IPN thành công đến sau khi attempt đã hết hạn (EXPIRED) → tiền muộn theo F07; transaction vẫn PENDING, không tự kích hoạt gói", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    // Giả lập worker hết hạn (bước 7) đã đóng attempt: URL hết hạn 03:15Z, IPN về 03:20Z.
    await db()
      .collection("payment_attempts")
      .updateOne(
        { _id: oid(attemptId) },
        { $set: { status: "EXPIRED" }, $inc: { version: 1 } },
      );
    started.setNow(new Date("2026-11-01T03:20:00Z"));

    expectRsp(await ipn(signed(receipt(merchantRef))), "00");
    await expectUnappliedWithRefund(
      transactionId,
      attemptId,
      "14712345",
      "LATE_GATEWAY_PAYMENT",
      "LATE_PAYMENT",
    );
    expect(await statusOf(transactionId)).toBe("PENDING");
    expect(
      await countOf("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(0);
    expect(await countOf("memberships", { service_sale_id: oid(saleId) })).toBe(
      0,
    );
  });

  it("US-68-TC10: attempt FAILED (khách hủy 24/02) nhưng sau đó cổng báo thu tiền khi transaction còn PENDING → tiền muộn (D12), RspCode 00 (D11); không tự áp dụng, không cấp gói", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    expectRsp(
      await ipn(
        signed(
          receipt(merchantRef, {
            vnp_ResponseCode: "24",
            vnp_TransactionStatus: "02",
            vnp_TransactionNo: "0",
          }),
        ),
      ),
      "00",
    );
    expect(
      (await db()
        .collection("payment_attempts")
        .findOne({ _id: oid(attemptId) }))!.status,
    ).toBe("FAILED");
    expect(await statusOf(transactionId)).toBe("PENDING");

    expectRsp(await ipn(signed(receipt(merchantRef))), "00");
    await expectUnappliedWithRefund(
      transactionId,
      attemptId,
      "14712345",
      "LATE_GATEWAY_PAYMENT",
      "LATE_PAYMENT",
    );
    expect(await statusOf(transactionId)).toBe("PENDING");
    expect(
      await countOf("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(0);
    expect(await countOf("memberships", { service_sale_id: oid(saleId) })).toBe(
      0,
    );
  });

  // D13: refund GYM/PT chỉ có transaction_id, không có đơn.
  const lateRefund = async () => {
    const { transactionId, saleId, merchantRef } = await openAttempt();
    expect((await staffCancel(saleId)).status).toBe(200);
    expectRsp(await ipn(signed(receipt(merchantRef))), "00");
    const [refund] = await refundsOf(transactionId);
    return { transactionId, refundId: String(refund._id) };
  };
  const refundsApi = (path: string) =>
    request(server())
      .get(`/api/refunds${path}`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.STAFF}`);
  const refundsPost = (path: string, body: Record<string, unknown>) =>
    request(server())
      .post(`/api/refunds${path}`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.STAFF}`)
      .set("Idempotency-Key", randomUUID())
      .send(body);

  it("US-68-TC10: refund LATE_GATEWAY_PAYMENT ở danh sách và chi tiết US-46 → orderId null + transactionId đúng (D13)", async () => {
    const { transactionId, refundId } = await lateRefund();
    const list = await refundsApi("?status=PENDING").expect(200);
    const item = list.body.items.find(
      (row: { id: string }) => row.id === refundId,
    );
    expect(item).toMatchObject({
      orderId: null,
      transactionId,
      source: "LATE_GATEWAY_PAYMENT",
      status: "PENDING",
      amount: "500000",
    });
    const detail = await refundsApi(`/${refundId}`).expect(200);
    expect(detail.body).toMatchObject({
      id: refundId,
      orderId: null,
      transactionId,
      source: "LATE_GATEWAY_PAYMENT",
    });
  });

  it("US-68-TC10: Staff chi tay (confirm/fail) refund LATE_GATEWAY_PAYMENT → 409 INVALID_REFUND_STATE, refund vẫn PENDING (D13, hoàn qua cổng ở bước 10)", async () => {
    const { refundId } = await lateRefund();
    const confirm = await refundsPost(`/${refundId}/confirm`, {
      version: 0,
      method: "CASH",
      amount: "500000",
      paidOutAt: "2026-11-01T03:30:00.000Z",
      evidenceNote: "Đã chi tiền mặt hoàn cho hội viên",
      cashVoucherReference: `CASH-${randomUUID()}`,
    });
    expect(confirm.status).toBe(409);
    expect(confirm.body.error.code).toBe("INVALID_REFUND_STATE");
    const fail = await refundsPost(`/${refundId}/fail`, {
      version: 0,
      failureReason: "Chứng từ chưa chi thành công",
      evidenceNote: "Đã xác minh chưa chi",
    });
    expect(fail.status).toBe(409);
    expect(fail.body.error.code).toBe("INVALID_REFUND_STATE");
    expect(
      (await db()
        .collection("refunds")
        .findOne({ _id: oid(refundId) }))!.status,
    ).toBe("PENDING");
  });

  it("US-68-TC10: có refund LATE_GATEWAY_PAYMENT và EXCESS_GATEWAY_PAYMENT → kiểm toàn vẹn refunds của ensure-indexes vẫn chạy được (D13)", async () => {
    await lateRefund();
    // Đăng ký thứ hai (cái đầu đã hủy) rồi nhận hai receipt khác TransactionNo như TC14; trả 10:10 GMT+7 = 03:10Z.
    const { merchantRef } = await openAttempt();
    started.setNow(new Date("2026-11-01T03:12:00Z"));
    const paid = { vnp_PayDate: "20261101101000" };
    expectRsp(
      await ipn(
        signed(
          receipt(merchantRef, {
            ...paid,
            vnp_TransactionNo: "14800001",
            vnp_BankTranNo: "VNP14800001",
          }),
        ),
      ),
      "00",
    );
    expectRsp(
      await ipn(
        signed(
          receipt(merchantRef, {
            ...paid,
            vnp_TransactionNo: "14800002",
            vnp_BankTranNo: "VNP14800002",
          }),
        ),
      ),
      "00",
    );
    expect(
      await countOf("refunds", {
        reason: { $in: ["LATE_GATEWAY_PAYMENT", "EXCESS_GATEWAY_PAYMENT"] },
      }),
    ).toBe(2);
    await expect(ensureRefundsIntegrity(db())).resolves.toBeUndefined();
  });

  // ---------- TC19 (bước 9): báo cáo dòng tiền US-51 tính mọi receipt cổng SUCCEEDED một lần, UNAPPLIED hiện riêng ----------
  // Hợp đồng test: báo cáo có thêm unappliedReceipts {amount, count}; byMethod.receipts có VNPAY; mỗi event RECEIPT có allocationStatus.
  const cashFlow = () =>
    request(server())
      .get(
        "/api/reports/cash-flow/events?fromDate=2026-11-01&toDate=2026-11-01&kind=ALL" +
          "&paymentMethod=ALL&payoutMethod=ALL&eventType=ALL&q=&page=1&limit=20",
      )
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.ADMIN}`);

  it("US-68-TC19: tiền cổng muộn UNAPPLIED → báo cáo dòng tiền tính 500000 một lần, hiện riêng ở unappliedReceipts và theo phương thức VNPAY; refund chưa chi không trừ", async () => {
    const { saleId, merchantRef } = await openAttempt();
    expect((await staffCancel(saleId)).status).toBe(200);
    expectRsp(await ipn(signed(receipt(merchantRef))), "00");

    const report = await cashFlow();
    expect(report.status).toBe(200);
    expect(report.body.invalidRecordCount).toBe(0);
    expect(report.body.totals).toMatchObject({
      grossReceipts: "500000",
      refundPaid: "0",
      netCash: "500000",
    });
    expect(report.body.unappliedReceipts).toEqual({
      amount: "500000",
      count: 1,
    });
    expect(report.body.byMethod.receipts.VNPAY.totals.grossReceipts).toBe(
      "500000",
    );
    const receipts = report.body.items.filter(
      (item: { eventType: string }) => item.eventType === "RECEIPT",
    );
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      method: "VNPAY",
      allocationStatus: "UNAPPLIED",
      amount: "500000",
    });
  });

  it("US-68-TC19: hai receipt cổng (một APPLIED, một UNAPPLIED thừa) → tổng thu 1000000 (mỗi receipt một lần), unappliedReceipts chỉ khoản thừa", async () => {
    const { merchantRef } = await openAttempt();
    expectRsp(await ipn(signed(receipt(merchantRef))), "00");
    expectRsp(
      await ipn(
        signed(
          receipt(merchantRef, {
            vnp_TransactionNo: "14799999",
            vnp_BankTranNo: "VNP14799999",
          }),
        ),
      ),
      "00",
    );

    const report = await cashFlow();
    expect(report.status).toBe(200);
    expect(report.body.totals.grossReceipts).toBe("1000000");
    expect(report.body.unappliedReceipts).toEqual({
      amount: "500000",
      count: 1,
    });
    const statuses = report.body.items
      .filter((item: { eventType: string }) => item.eventType === "RECEIPT")
      .map((item: { allocationStatus: string }) => item.allocationStatus)
      .sort();
    expect(statuses).toEqual(["APPLIED", "UNAPPLIED"]);
  });

  // ---------- TC11 ----------
  it("US-68-TC11: attempt FAILED, Staff đã thu tiền mặt (SETTLED), sau đó receipt cổng thành công vẫn đến → giữ cả hai; CASH APPLIED, VNPAY UNAPPLIED + refund EXCESS_GATEWAY_PAYMENT", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    // Lần đầu cổng báo khách hủy (24/02) → attempt FAILED, slot được giải phóng nên Staff thu tay được.
    expectRsp(
      await ipn(
        signed(
          receipt(merchantRef, {
            vnp_ResponseCode: "24",
            vnp_TransactionStatus: "02",
            vnp_TransactionNo: "0",
          }),
        ),
      ),
      "00",
    );
    expect(
      (await db()
        .collection("payment_attempts")
        .findOne({ _id: oid(attemptId) }))!.status,
    ).toBe("FAILED");
    expect((await staffConfirmCash(transactionId)).status).toBe(200);
    expect(await statusOf(transactionId)).toBe("SETTLED");

    expectRsp(await ipn(signed(receipt(merchantRef))), "00");

    const payments = await paymentsOf(transactionId);
    expect(payments).toHaveLength(2);
    const applied = payments.filter(
      (payment) => payment.allocation_status === "APPLIED",
    );
    expect(applied).toHaveLength(1);
    expect(applied[0].method).toBe("CASH");
    await expectUnappliedWithRefund(
      transactionId,
      attemptId,
      "14712345",
      "EXCESS_GATEWAY_PAYMENT",
      "EXCESS_PAYMENT",
    );
    // Không thêm invoice/membership, transaction vẫn SETTLED.
    expect(await statusOf(transactionId)).toBe("SETTLED");
    expect(
      await countOf("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(1);
    expect(await countOf("memberships", { service_sale_id: oid(saleId) })).toBe(
      1,
    );
  });

  // ---------- TC14 ----------
  it("US-68-TC14: hai receipt khác vnp_TransactionNo cho cùng transaction → không lỗi index; khoản đầu APPLIED, khoản sau UNAPPLIED + refund EXCESS_GATEWAY_PAYMENT ≤ amount", async () => {
    const { transactionId, saleId, attemptId, merchantRef } =
      await openAttempt();
    expectRsp(await ipn(signed(receipt(merchantRef))), "00");
    expectRsp(
      await ipn(
        signed(
          receipt(merchantRef, {
            vnp_TransactionNo: "14799999",
            vnp_BankTranNo: "VNP14799999",
          }),
        ),
      ),
      "00",
    );

    const payments = await paymentsOf(transactionId);
    expect(payments).toHaveLength(2);
    const applied = payments.filter(
      (payment) => payment.allocation_status === "APPLIED",
    );
    expect(applied).toHaveLength(1);
    expect(applied[0].provider_transaction_no).toBe("14712345");
    expect(
      payments.find(
        (payment) => payment.provider_transaction_no === "14799999",
      )!.allocation_status,
    ).toBe("UNAPPLIED");
    const refunds = await refundsOf(transactionId);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      reason: "EXCESS_GATEWAY_PAYMENT",
      status: "PENDING",
    });
    expect(String(refunds[0].payment_id)).toBe(
      String(
        payments.find(
          (payment) => payment.provider_transaction_no === "14799999",
        )!._id,
      ),
    );
    expect(BigInt(String(refunds[0].amount))).toBeLessThanOrEqual(500000n);
    expect(
      (await casesOf(attemptId)).filter(
        (item) => item.cause === "EXCESS_PAYMENT",
      ),
    ).toHaveLength(1);
    // Một invoice, một membership, một thông báo – khoản thừa không kích hoạt lại.
    expect(await statusOf(transactionId)).toBe("SETTLED");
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

  it("US-68-TC14: gửi lại receipt thừa → RspCode 02, không thêm payment/refund (tổng hoàn trên payment không vượt amount)", async () => {
    const { transactionId, merchantRef } = await openAttempt();
    expectRsp(await ipn(signed(receipt(merchantRef))), "00");
    const excess = signed(
      receipt(merchantRef, {
        vnp_TransactionNo: "14799999",
        vnp_BankTranNo: "VNP14799999",
      }),
    );
    expectRsp(await ipn(excess), "00");
    expectRsp(await ipn(excess), "02");
    expect(await paymentsOf(transactionId)).toHaveLength(2);
    const refunds = await refundsOf(transactionId);
    expect(refunds).toHaveLength(1);
    const total = refunds.reduce(
      (sum, refund) => sum + BigInt(String(refund.amount)),
      0n,
    );
    expect(total).toBeLessThanOrEqual(500000n);
  });

  // ---------- TC13 ----------
  it.each([1, 2, 3, 4, 5])(
    "US-68-TC13: IPN thành công và Staff hủy chạy đồng thời (vòng %i) → đúng một thứ tự hợp lệ, không sai tiền/quota",
    async () => {
      const { transactionId, saleId, attemptId, merchantRef } =
        await openAttempt();
      const [callback, cancel] = await Promise.all([
        ipn(signed(receipt(merchantRef))),
        staffCancel(saleId),
      ]);
      expectRsp(callback, "00");

      const status = await statusOf(transactionId);
      const payments = await paymentsOf(transactionId);
      expect(payments).toHaveLength(1);
      if (status === "SETTLED") {
        // IPN thắng: tiền được áp dụng, lệnh hủy bị từ chối, không có hoàn.
        expect(cancel.status).not.toBe(200);
        expect(payments[0].allocation_status).toBe("APPLIED");
        expect(
          await countOf("memberships", { service_sale_id: oid(saleId) }),
        ).toBe(1);
        expect(
          await countOf("invoices", { transaction_id: oid(transactionId) }),
        ).toBe(1);
        expect(await refundsOf(transactionId)).toHaveLength(0);
      } else {
        // Hủy thắng: tiền đến muộn → UNAPPLIED + refund LATE, không cấp gói.
        expect(status).toBe("CANCELLED");
        expect(cancel.status).toBe(200);
        expect(
          await countOf("memberships", { service_sale_id: oid(saleId) }),
        ).toBe(0);
        expect(
          await countOf("invoices", { transaction_id: oid(transactionId) }),
        ).toBe(0);
        await expectUnappliedWithRefund(
          transactionId,
          attemptId,
          "14712345",
          "LATE_GATEWAY_PAYMENT",
          "LATE_PAYMENT",
        );
      }
    },
  );
});
