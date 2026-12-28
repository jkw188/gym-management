// Kiểm thử backend (Jest + Supertest + MongoDB replica set thật) – US-68 bước 4: Member tạo lần thanh toán VNPAY
// (payment_attempts) cho giao dịch gói GYM/PT REGISTER của mình, và chặn PAYMENT_IN_PROGRESS khi lần thử chưa rõ (TC01–04, TC12).
// Test tự ký lại URL bằng secret test (không gọi Sandbox thật).
import { createHmac, randomUUID } from "node:crypto";
import { Decimal128 } from "mongodb";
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

const SECRET = "US68STEP4TESTSECRETUS68STEP4TEST";
const TMN_CODE = "GYMTEST1";
const PAY_URL = "https://sandbox.vnpayment.vn/paymentv2/vpcpay.html";
const RETURN_URL = "http://localhost:3000/api/payments/vnpay/return";

// Cấu hình VNPAY Sandbox giả cho test (spec US-68 mục 4, biến môi trường).
const vnpayEnv = {
  VNPAY_TMN_CODE: TMN_CODE,
  VNPAY_HASH_SECRET: SECRET,
  VNPAY_PAY_URL: PAY_URL,
  VNPAY_API_URL: "https://sandbox.vnpayment.vn/merchant_webapi/api/transaction",
  VNPAY_RETURN_URL: RETURN_URL,
  VNPAY_FRONTEND_RESULT_URL: "http://localhost:5173/member/vnpay-result",
  VNPAY_EXPIRE_MINUTES: "15",
  VNPAY_ENVIRONMENT: "SANDBOX",
};
const receivingEnv = {
  RECEIVING_ACCOUNTS: JSON.stringify(
    TEST_RECEIVING_ACCOUNTS.map((account) => account.code),
  ),
  RECEIVING_ACCOUNT_DETAILS: JSON.stringify(TEST_RECEIVING_ACCOUNTS),
};

// Chữ ký VNPAY tính độc lập: bỏ giá trị rỗng và vnp_SecureHash/vnp_SecureHashType, sắp key,
// encode kiểu URL (khoảng trắng thành +), nối bằng &, HMAC-SHA512 hex (spec US-68-F03).
function expectedHash(params: Record<string, string>) {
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

describe("US-68 bước 4 – tạo lần thanh toán VNPAY cho gói REGISTER và chặn PAYMENT_IN_PROGRESS", () => {
  let started: Us18App;
  let world: Us18World;
  const api = us18Api(() => world);

  beforeAll(async () => {
    started = await startUs18App("gym_management_test_us68_attempts", {
      ...receivingEnv,
      ...vnpayEnv,
    });
  }, 600000);
  afterAll(async () => stopUs18App(started));
  beforeEach(async () => {
    started.setNow(new Date("2026-11-01T03:00:00Z"));
    world = await seedUs18World(started.app, started.connection);
  });
  afterEach(() => jest.restoreAllMocks());

  const createAttempt = (
    transactionId: string,
    body: Record<string, unknown>,
    token = world.tokens.member,
    key: string = randomUUID(),
  ) =>
    request(world.app.getHttpServer())
      .post(`/api/me/transactions/${transactionId}/vnpay-attempts`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", key)
      .send(body);
  const transactionOf = (transactionId: string) =>
    world.connection
      .collection("transactions")
      .findOne({ _id: new Types.ObjectId(transactionId) });
  const versionOf = async (transactionId: string) =>
    Number((await transactionOf(transactionId))!.version ?? 0);
  const attemptsOf = (transactionId: string) =>
    world.connection
      .collection("payment_attempts")
      .find({ transaction_id: new Types.ObjectId(transactionId) })
      .toArray();
  const markAttempt = (attemptId: string, status: string) =>
    world.connection
      .collection("payment_attempts")
      .updateOne({ _id: new Types.ObjectId(attemptId) }, { $set: { status } });
  // Member tự đăng ký gói (US-18) giá 500000đ → transaction PENDING của chính Member.
  const pendingRegistration = async (price = "500000") => {
    await api.setPlanPrice(price);
    const sale = await api
      .register(api.selfInput({ preferredPaymentMethod: "TRANSFER" }))
      .expect(201);
    return {
      saleId: sale.body.saleId as string,
      transactionId: sale.body.transactionId as string,
    };
  };
  const expectError = (
    response: request.Response,
    status: number,
    code: string,
  ) => {
    expect(response.status).toBe(status);
    expect(response.body.error.code).toBe(code);
  };

  // US-68 bước 9: hướng dẫn thanh toán US-18 có thêm vnpayAvailable.
  it("US-68-TC05 (bước 9): VNPAY đã cấu hình → GET /me/transactions/:id/payment-instructions trả vnpayAvailable=true, các field US-18 giữ nguyên", async () => {
    const { transactionId } = await pendingRegistration();
    const response = await request(world.app.getHttpServer())
      .get(`/api/me/transactions/${transactionId}/payment-instructions`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.member}`);
    expect(response.status).toBe(200);
    expect(response.body.vnpayAvailable).toBe(true);
    expect(response.body.amountDue).toBe("500000");
    expect(typeof response.body.transactionCode).toBe("string");
  });

  it("US-68-TC01: Member tạo attempt cho transaction PENDING 500000 của mình → 201, attempt CREATED, URL ký đúng", async () => {
    const { transactionId } = await pendingRegistration();
    const transaction = await transactionOf(transactionId);
    const response = await createAttempt(transactionId, {
      version: await versionOf(transactionId),
    }).expect(201);
    expect(response.body).toEqual({
      attemptId: expect.any(String),
      paymentUrl: expect.any(String),
      expiresAt: expect.any(String),
    });

    const attempts = await attemptsOf(transactionId);
    expect(attempts).toHaveLength(1);
    const attempt = attempts[0];
    expect(String(attempt._id)).toBe(response.body.attemptId);
    expect(attempt).toMatchObject({
      provider: "VNPAY",
      environment: "SANDBOX",
      merchant_code: TMN_CODE,
      status: "CREATED",
    });
    expect(String(attempt.owner_account_id)).toBe(
      world.memberAccountId.toHexString(),
    );
    expect(String(attempt.expected_amount)).toBe("500000");

    // URL thanh toán trỏ đúng Sandbox và mang đủ tham số PAY 2.1.0 (spec US-68-F03).
    const url = new URL(response.body.paymentUrl);
    expect(`${url.origin}${url.pathname}`).toBe(PAY_URL);
    const params = Object.fromEntries(url.searchParams.entries());
    expect(params).toMatchObject({
      vnp_Version: "2.1.0",
      vnp_Command: "pay",
      vnp_TmnCode: TMN_CODE,
      vnp_Amount: "50000000",
      vnp_CurrCode: "VND",
      vnp_Locale: "vn",
      vnp_OrderType: "other",
      vnp_TxnRef: attempt.merchant_ref,
      vnp_ReturnUrl: RETURN_URL,
      // Spec F03 (1.3-kit): mã giao dịch bỏ ký tự đặc biệt, ví dụ TX-abc → TXabc.
      vnp_OrderInfo: `Thanh toan giao dich ${String(transaction!.code).replace(/[^A-Za-z0-9]/g, "")}`,
    });
    expect(params.vnp_IpAddr).toEqual(expect.any(String));
    expect(params.vnp_IpAddr).not.toBe("");
    // Giờ server cố định 03:00Z = 10:00 GMT+7; hạn URL 15 phút.
    expect(params.vnp_CreateDate).toBe("20261101100000");
    expect(params.vnp_ExpireDate).toBe("20261101101500");
    expect(attempt.create_date).toBe(params.vnp_CreateDate);
    expect(response.body.expiresAt).toBe("2026-11-01T03:15:00.000Z");
    expect(new Date(attempt.expires_at).toISOString()).toBe(
      "2026-11-01T03:15:00.000Z",
    );
    // Test tự ký lại bằng secret test: chữ ký trên URL phải khớp.
    expect(params.vnp_SecureHash).toBe(expectedHash(params));
  });

  it("US-68-TC01: URL không chứa secret và transaction vẫn PENDING, chưa có payment", async () => {
    const { transactionId } = await pendingRegistration();
    const response = await createAttempt(transactionId, {
      version: await versionOf(transactionId),
    }).expect(201);
    expect(response.body.paymentUrl).not.toContain(SECRET);
    expect((await transactionOf(transactionId))!.status).toBe("PENDING");
    expect(
      await world.connection
        .collection("payments")
        .countDocuments({ transaction_id: new Types.ObjectId(transactionId) }),
    ).toBe(0);
  });

  it("US-68-TC02: transaction của Member khác → 404, không tạo attempt", async () => {
    const { transactionId } = await pendingRegistration();
    const response = await createAttempt(
      transactionId,
      { version: await versionOf(transactionId) },
      world.tokens.otherMember,
    );
    expect(response.status).toBe(404);
    expect(await attemptsOf(transactionId)).toHaveLength(0);
  });

  it("US-68-TC02: Staff/Admin gọi API /me → 403, không tạo attempt", async () => {
    const { transactionId } = await pendingRegistration();
    const version = await versionOf(transactionId);
    expect(
      (await createAttempt(transactionId, { version }, world.tokens.STAFF))
        .status,
    ).toBe(403);
    expect(
      (await createAttempt(transactionId, { version }, world.tokens.ADMIN))
        .status,
    ).toBe(403);
    expect(await attemptsOf(transactionId)).toHaveLength(0);
  });

  it("US-68-TC02: account MEMBER chưa liên kết hồ sơ → 404, không tạo attempt (D08)", async () => {
    const { transactionId } = await pendingRegistration();
    const response = await createAttempt(
      transactionId,
      { version: await versionOf(transactionId) },
      world.tokens.unlinked,
    );
    expect(response.status).toBe(404);
    expect(await attemptsOf(transactionId)).toHaveLength(0);
  });

  it("US-68-TC03: version gửi lên khác version transaction trong DB → 409 VERSION_CONFLICT, không tạo attempt (D08)", async () => {
    const { transactionId } = await pendingRegistration();
    expectError(
      await createAttempt(transactionId, {
        version: (await versionOf(transactionId)) + 1,
      }),
      409,
      "VERSION_CONFLICT",
    );
    expect(await attemptsOf(transactionId)).toHaveLength(0);
  });

  it.each([
    ["amount", { amount: "1000" }],
    ["returnUrl", { returnUrl: "https://evil.example/return" }],
    ["status", { status: "SUCCEEDED" }],
  ])(
    "US-68-TC02: body có field lạ %s → 400, không tạo attempt",
    async (_field, extra) => {
      const { transactionId } = await pendingRegistration();
      const response = await createAttempt(transactionId, {
        version: await versionOf(transactionId),
        ...extra,
      });
      expect(response.status).toBe(400);
      expect(await attemptsOf(transactionId)).toHaveLength(0);
    },
  );

  it("US-68-TC03: transaction PENDING 0 đồng → 409 NO_PAYMENT_REQUIRED, không tạo attempt", async () => {
    const { transactionId } = await pendingRegistration();
    // Ép số tiền phải trả về 0 để kiểm riêng nhánh "không cần thanh toán" (gói 0đ thật đi nhánh zero-settlement có sẵn).
    await world.connection
      .collection("transactions")
      .updateOne(
        { _id: new Types.ObjectId(transactionId) },
        { $set: { amount_due: Decimal128.fromString("0") } },
      );
    expectError(
      await createAttempt(transactionId, {
        version: await versionOf(transactionId),
      }),
      409,
      "NO_PAYMENT_REQUIRED",
    );
    expect(await attemptsOf(transactionId)).toHaveLength(0);
  });

  it("US-68-TC03: transaction đã SETTLED (Staff đã thu) → 409 INVALID_TRANSACTION_STATE, không tạo attempt", async () => {
    const { transactionId } = await pendingRegistration("300000");
    await api.confirmCash(transactionId).expect(200);
    expectError(
      await createAttempt(transactionId, {
        version: await versionOf(transactionId),
      }),
      409,
      "INVALID_TRANSACTION_STATE",
    );
    expect(await attemptsOf(transactionId)).toHaveLength(0);
  });

  it("US-68-TC03: transaction đã CANCELLED (Member tự hủy) → 409 INVALID_TRANSACTION_STATE, không tạo attempt", async () => {
    const { saleId, transactionId } = await pendingRegistration();
    await api
      .cancel(saleId, { version: 0, reason: "Đổi ý, chưa muốn mua" })
      .expect(200);
    expectError(
      await createAttempt(transactionId, {
        version: await versionOf(transactionId),
      }),
      409,
      "INVALID_TRANSACTION_STATE",
    );
    expect(await attemptsOf(transactionId)).toHaveLength(0);
  });

  it("US-68-TC04: cùng Idempotency-Key gửi 2 lần → cùng attemptId và paymentUrl, chỉ một attempt", async () => {
    const { transactionId } = await pendingRegistration();
    const version = await versionOf(transactionId),
      key = randomUUID();
    const first = await createAttempt(
      transactionId,
      { version },
      world.tokens.member,
      key,
    ).expect(201);
    const second = await createAttempt(
      transactionId,
      { version },
      world.tokens.member,
      key,
    );
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    expect(await attemptsOf(transactionId)).toHaveLength(1);
  });

  it("US-68-TC04: double click (2 request đồng thời cùng key) → không quá một attempt, mọi response thành công cùng attemptId", async () => {
    const { transactionId } = await pendingRegistration();
    const version = await versionOf(transactionId),
      key = randomUUID();
    const responses = await Promise.all([
      createAttempt(transactionId, { version }, world.tokens.member, key),
      createAttempt(transactionId, { version }, world.tokens.member, key),
    ]);
    const succeeded = responses.filter((response) => response.status === 201);
    expect(succeeded.length).toBeGreaterThanOrEqual(1);
    expect(
      new Set(succeeded.map((response) => response.body.attemptId)).size,
    ).toBe(1);
    expect(await attemptsOf(transactionId)).toHaveLength(1);
  });

  it.each(["CREATED", "PENDING", "UNKNOWN"])(
    "US-68-TC04: key khác khi attempt cũ đang %s → 409 PAYMENT_IN_PROGRESS, vẫn một attempt",
    async (status) => {
      const { transactionId } = await pendingRegistration();
      const version = await versionOf(transactionId);
      const first = await createAttempt(transactionId, { version }).expect(201);
      await markAttempt(first.body.attemptId, status);
      expectError(
        await createAttempt(transactionId, { version }),
        409,
        "PAYMENT_IN_PROGRESS",
      );
      const attempts = await attemptsOf(transactionId);
      expect(attempts).toHaveLength(1);
      expect(attempts[0].status).toBe(status);
    },
  );

  it("US-68-TC12: Staff confirm-payment khi attempt UNKNOWN → 409 PAYMENT_IN_PROGRESS, không ghi payment, transaction vẫn PENDING", async () => {
    const { transactionId } = await pendingRegistration("300000");
    const first = await createAttempt(transactionId, {
      version: await versionOf(transactionId),
    }).expect(201);
    await markAttempt(first.body.attemptId, "UNKNOWN");
    expectError(
      await api.confirmCash(transactionId),
      409,
      "PAYMENT_IN_PROGRESS",
    );
    expect(
      await world.connection
        .collection("payments")
        .countDocuments({ transaction_id: new Types.ObjectId(transactionId) }),
    ).toBe(0);
    expect((await transactionOf(transactionId))!.status).toBe("PENDING");
  });

  it("US-68-TC12: Member tự hủy yêu cầu khi attempt UNKNOWN → 409 PAYMENT_IN_PROGRESS, transaction vẫn PENDING", async () => {
    const { saleId, transactionId } = await pendingRegistration();
    const first = await createAttempt(transactionId, {
      version: await versionOf(transactionId),
    }).expect(201);
    await markAttempt(first.body.attemptId, "UNKNOWN");
    expectError(
      await api.cancel(saleId, {
        version: await versionOf(transactionId),
        reason: "Đổi ý, chưa muốn mua",
      }),
      409,
      "PAYMENT_IN_PROGRESS",
    );
    expect((await transactionOf(transactionId))!.status).toBe("PENDING");
  });

  it("US-68-TC12: attempt đã FAILED (kết thúc) thì Staff vẫn thu tay được như cũ", async () => {
    const { transactionId } = await pendingRegistration("300000");
    const first = await createAttempt(transactionId, {
      version: await versionOf(transactionId),
    }).expect(201);
    await markAttempt(first.body.attemptId, "FAILED");
    await api.confirmCash(transactionId).expect(200);
    expect((await transactionOf(transactionId))!.status).toBe("SETTLED");
  });
});

describe("US-68 bước 4 – VNPAY chưa cấu hình", () => {
  let started: Us18App;
  let world: Us18World;
  const api = us18Api(() => world);

  // Không có VNPAY_TMN_CODE/VNPAY_HASH_SECRET → tắt VNPAY (spec US-68 mục 4).
  beforeAll(async () => {
    started = await startUs18App(
      "gym_management_test_us68_attempts_off",
      receivingEnv,
    );
  }, 600000);
  afterAll(async () => stopUs18App(started));
  beforeEach(async () => {
    started.setNow(new Date("2026-11-01T03:00:00Z"));
    world = await seedUs18World(started.app, started.connection);
  });
  afterEach(() => jest.restoreAllMocks());

  it("US-68-TC05 (bước 9): VNPAY chưa cấu hình → payment-instructions trả vnpayAvailable=false (UI ẩn nút)", async () => {
    const sale = await api
      .register(api.selfInput({ preferredPaymentMethod: "TRANSFER" }))
      .expect(201);
    const response = await request(world.app.getHttpServer())
      .get(
        `/api/me/transactions/${sale.body.transactionId}/payment-instructions`,
      )
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.member}`);
    expect(response.status).toBe(200);
    expect(response.body.vnpayAvailable).toBe(false);
  });

  it("US-68-TC01: thiếu cấu hình VNPAY → 503 VNPAY_NOT_CONFIGURED, không tạo attempt", async () => {
    const sale = await api
      .register(api.selfInput({ preferredPaymentMethod: "TRANSFER" }))
      .expect(201);
    const transactionId = sale.body.transactionId as string;
    const response = await request(world.app.getHttpServer())
      .post(`/api/me/transactions/${transactionId}/vnpay-attempts`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.member}`)
      .set("Idempotency-Key", randomUUID())
      .send({ version: 0 });
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("VNPAY_NOT_CONFIGURED");
    expect(
      await world.connection
        .collection("payment_attempts")
        .countDocuments({ transaction_id: new Types.ObjectId(transactionId) }),
    ).toBe(0);
  });
});
