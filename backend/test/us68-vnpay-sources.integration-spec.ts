// Kiểm thử backend (Jest + Supertest + MongoDB replica set thật) – US-68 bước 8: thanh toán VNPAY cho RENEW/UPGRADE gói và
// đơn bán lẻ WEBSITE. TC03 (hạn báo giá/giữ hàng hết hoặc còn < 60 giây), TC07 (retail chỉ settlement), TC14 (bỏ qua payment
// UNAPPLIED ở RENEW/UPGRADE/retail), TC21 (mỗi nguồn đi đúng settlement gốc), TC10 phần quote/giữ hàng hết hạn (dời từ bước 6).
// IPN do test tự ký bằng secret test. Gói, giỏ, đơn, kho, thu tiền đều gọi API thật của US-14/18/19/20/22/34/37/40/41/45.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { getModelToken } from "@nestjs/mongoose";
import { Model, Types } from "mongoose";
import { toVndDecimal } from "../src/common/utils/vnd-money";
import { ensureRetailCatalogIntegrity } from "../src/modules/catalog/retail-catalog.migration";
import { ensureOrdersIntegrity } from "../src/modules/orders/orders-migration";
import { Plan } from "../src/modules/plans/schemas/plan.schema";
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

const SECRET = "US68STEP8TESTSECRETUS68STEP8TEST";
const TMN_CODE = "GYMTEST1";
const PICKUP = "Quầy lễ tân tầng 1 – kiểm thử US68 bước 8";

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

// Ngày giờ GMT+7 dạng yyyyMMddHHmmss như VNPAY dùng.
const vnpayDate = (date: Date) =>
  new Date(date.getTime() + 7 * 3600 * 1000)
    .toISOString()
    .replace(/[-:T]/g, "")
    .slice(0, 14);

describe("US-68 bước 8 – VNPAY cho RENEW/UPGRADE và đơn bán lẻ WEBSITE", () => {
  let started: Us18App;
  let world: Us18World;
  const api = us18Api(() => world);
  let sequence = 0;

  beforeAll(async () => {
    started = await startUs18App("gym_management_test_us68_sources", {
      RECEIVING_ACCOUNTS: JSON.stringify(
        TEST_RECEIVING_ACCOUNTS.map((account) => account.code),
      ),
      RECEIVING_ACCOUNT_DETAILS: JSON.stringify(TEST_RECEIVING_ACCOUNTS),
      RETAIL_QUOTE_SECRET: randomBytes(32).toString("base64url"),
      PICKUP_LOCATION: PICKUP,
      ...vnpayEnv,
    });
  }, 600000);
  afterAll(async () => stopUs18App(started));
  beforeEach(async () => {
    at("2026-11-01T03:00:00Z");
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    world = await seedUs18World(started.app, started.connection);
    // Seed xóa dữ liệu mỗi test → chạy lại kiểm toàn vẹn của đơn hàng và catalog bán lẻ (như npm run ensure-indexes).
    await ensureOrdersIntegrity(started.connection);
    await ensureRetailCatalogIntegrity(started.connection);
  });
  afterEach(() => jest.restoreAllMocks());

  const oid = (id: string) => new Types.ObjectId(id);
  const db = () => world.connection;
  const server = () => world.app.getHttpServer();
  // Đồng hồ server giả; giờ trả tiền trong receipt = giờ server lúc gọi IPN.
  let currentNow = new Date("2026-11-01T03:00:00Z");
  const at = (iso: string) => {
    currentNow = new Date(iso);
    started.setNow(currentNow);
  };
  const setNow = at;
  const staffPost = (
    path: string,
    body: Record<string, unknown>,
    token = world.tokens.STAFF,
  ) =>
    request(server())
      .post(`/api${path}`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", randomUUID())
      .send(body);
  const memberPost = (path: string, body: Record<string, unknown>) =>
    request(server())
      .post(`/api${path}`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.member}`)
      .set("Idempotency-Key", randomUUID())
      .send(body);

  // ---------- Gói nguồn: quầy bán GYM30 rồi Staff thu tiền mặt (kỳ 2026-11-01 → 2026-11-30) ----------
  async function settledSource() {
    const sale = await api
      .counterSale(api.counterInput({ memberId: world.memberId }))
      .expect(201);
    const settled = await api.confirmCash(sale.body.transactionId).expect(200);
    return {
      saleId: sale.body.saleId as string,
      membershipId: settled.body.membershipId as string,
    };
  }

  // RENEW (US-19): Member tự gia hạn kỳ nguồn → kỳ mới 2026-12-01 → 2026-12-30, giao dịch PENDING.
  async function renewal() {
    const source = await settledSource();
    const sale = await memberPost("/me/service-renewals", {
      previousSaleId: source.saleId,
      planVersion: 0,
      preferredPaymentMethod: "TRANSFER",
    }).expect(201);
    return {
      source,
      saleId: sale.body.saleId as string,
      transactionId: sale.body.transactionId as string,
    };
  }

  // UPGRADE (US-20): ngày 2026-11-16 10:00 VN còn 15/30 ngày → credit 150000; gói đích GYM_VIP 600000 → phải thu 450000.
  // quoteExpiresAt = 2026-11-16T17:00:00Z (00:00 ngày 17/11 giờ VN).
  const QUOTE_EXPIRES = "2026-11-16T17:00:00.000Z";
  async function upgradeOffer() {
    const source = await settledSource();
    const plans = world.app.get<Model<Plan>>(getModelToken("Plan"));
    const target = await plans.create({
      code: `GYM_VIP_${++sequence}`,
      name: "Gói GYM VIP",
      kind: "GYM",
      duration_days: 30,
      session_quota: 0,
      price: toVndDecimal("600000"),
      benefits: "Quyền lợi VIP",
      status: "ACTIVE",
      created_by: world.adminId,
      updated_by: world.adminId,
    });
    await staffPost(
      "/admin/plan-policies",
      {
        fromPlanId: world.plan._id.toHexString(),
        toPlanId: target._id.toHexString(),
        status: "ACTIVE",
      },
      world.tokens.ADMIN,
    ).expect(201);
    at("2026-11-16T03:00:00Z");
    const sale = await memberPost("/me/service-upgrades", {
      sourceMembershipId: source.membershipId,
      sourceVersion: 0,
      targetPlanId: target._id.toHexString(),
      targetPlanVersion: 0,
      policyVersion: 0,
      preferredPaymentMethod: "TRANSFER",
    }).expect(201);
    return {
      source,
      saleId: sale.body.saleId as string,
      transactionId: sale.body.transactionId as string,
      targetPlanId: target._id.toHexString(),
    };
  }

  // ---------- Đơn bán lẻ WEBSITE (US-41): 2 sản phẩm × 25000 = 50000đ, giữ hàng 24 giờ ----------
  async function product(stock = 10) {
    const n = ++sequence;
    const categoryId = (
      await staffPost(
        "/admin/categories",
        { name: `Danh mục US68 ${n}`, status: "ACTIVE" },
        world.tokens.ADMIN,
      ).expect(201)
    ).body.id as string;
    const id = (
      await staffPost(
        "/admin/products",
        {
          categoryId,
          sku: `US68_${n}`,
          name: `Sản phẩm US68 ${n}`,
          price: "25000",
          status: "ACTIVE",
        },
        world.tokens.ADMIN,
      ).expect(201)
    ).body.id as string;
    const receipt = await staffPost("/stock-receipts", {
      reason: "Nhập hàng kiểm thử US68, không phải hàng thật",
      items: [{ productId: id, quantity: stock, unitCost: "1000" }],
    }).expect(201);
    await staffPost(`/stock-receipts/${receipt.body.id}/post`, {
      version: 0,
    }).expect(200);
    return id;
  }
  async function websiteOrder() {
    const productId = await product();
    const cart = await request(server())
      .get("/api/me/cart")
      .set("Authorization", `Bearer ${world.tokens.member}`)
      .expect(200);
    const added = await memberPost("/me/cart/items", {
      version: cart.body.version,
      productId,
      quantity: 2,
    }).expect(201);
    const quote = await request(server())
      .post("/api/me/orders/preview")
      .set("Authorization", `Bearer ${world.tokens.member}`)
      .send({ cartVersion: added.body.version })
      .expect(200);
    const order = await memberPost("/me/orders", {
      cartVersion: added.body.version,
      quoteToken: quote.body.quoteToken,
      recipientName: "Nguyễn Văn Nhận",
      recipientPhone: "0901234567",
      preferredPaymentMethod: "CASH",
    }).expect(201);
    return {
      orderId: order.body.id as string,
      transactionId: order.body.transactionId as string,
      productId,
      reservationExpiresAt: order.body.reservationExpiresAt as string,
    };
  }

  // ---------- VNPAY ----------
  const transactionVersion = async (transactionId: string) =>
    Number(
      (await db()
        .collection("transactions")
        .findOne({ _id: oid(transactionId) }))!.version ?? 0,
    );
  const createAttempt = async (transactionId: string) =>
    memberPost(`/me/transactions/${transactionId}/vnpay-attempts`, {
      version: await transactionVersion(transactionId),
    });
  async function openAttempt(transactionId: string) {
    const created = await createAttempt(transactionId);
    expect({ status: created.status, code: created.body?.error?.code }).toEqual(
      { status: 201, code: undefined },
    );
    const attempt = (await db()
      .collection("payment_attempts")
      .findOne({ _id: oid(created.body.attemptId) }))!;
    return {
      attemptId: created.body.attemptId as string,
      merchantRef: String(attempt.merchant_ref),
      amount: String(attempt.expected_amount),
      paymentUrl: String(created.body.paymentUrl),
      expiresAt: String(created.body.expiresAt),
    };
  }
  // Receipt thành công: số tiền VND × 100; trả lúc `paidAt` (mặc định là giờ server hiện tại).
  const receipt = (
    merchantRef: string,
    amount: string,
    paidAt: Date,
    extra: Record<string, string> = {},
  ): Record<string, string> => ({
    vnp_Amount: `${amount}00`,
    vnp_BankCode: "NCB",
    vnp_BankTranNo: "VNP14712345",
    vnp_CardType: "ATM",
    vnp_OrderInfo: "Thanh toan giao dich",
    vnp_PayDate: vnpayDate(paidAt),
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
  const ipn = (params: Record<string, string>) =>
    request(server()).get(
      `/api/payments/vnpay/ipn?${new URLSearchParams(params).toString()}`,
    );
  const expectRsp = (response: request.Response, code: keyof typeof RSP) => {
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ RspCode: code, Message: RSP[code] });
  };
  // Trả thành công qua IPN cho attempt, giờ trả = giờ server lúc gọi.
  async function payByIpn(
    attempt: { merchantRef: string; amount: string },
    extra: Record<string, string> = {},
  ) {
    return ipn(
      signed(receipt(attempt.merchantRef, attempt.amount, currentNow, extra)),
    );
  }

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
  const countOf = (collection: string, filter: Record<string, unknown>) =>
    db().collection(collection).countDocuments(filter);
  const findById = async (collection: string, id: string) =>
    (await db()
      .collection(collection)
      .findOne({ _id: oid(id) }))!;
  const inventoryOf = async (productId: string) =>
    (await db()
      .collection("inventory")
      .findOne({ product_id: oid(productId) }))!;
  const attemptCount = (transactionId: string) =>
    countOf("payment_attempts", { transaction_id: oid(transactionId) });

  // Một payment VNPAY APPLIED do SYSTEM ghi + một invoice + transaction SETTLED (settlement gốc, F06).
  async function expectAppliedOnce(transactionId: string, amount: string) {
    const payments = await paymentsOf(transactionId);
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      method: "VNPAY",
      status: "SUCCEEDED",
      allocation_status: "APPLIED",
      verified_actor_type: "SYSTEM",
    });
    expect(String(payments[0].amount)).toBe(amount);
    expect(
      await countOf("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(1);
    expect(await statusOf(transactionId)).toBe("SETTLED");
  }
  // Khoản thừa: hai payment, đúng một APPLIED; khoản sau UNAPPLIED có refund EXCESS ≤ amount (F08).
  async function expectExcessKept(transactionId: string) {
    const payments = await paymentsOf(transactionId);
    expect(payments).toHaveLength(2);
    expect(
      payments.filter((payment) => payment.allocation_status === "APPLIED"),
    ).toHaveLength(1);
    const unapplied = payments.find(
      (payment) => payment.allocation_status === "UNAPPLIED",
    )!;
    expect(unapplied.provider_transaction_no).toBe("14799999");
    const refunds = await refundsOf(transactionId);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      reason: "EXCESS_GATEWAY_PAYMENT",
      status: "PENDING",
    });
    expect(BigInt(String(refunds[0].amount))).toBeLessThanOrEqual(
      BigInt(String(unapplied.amount)),
    );
    expect(
      await countOf("invoices", { transaction_id: oid(transactionId) }),
    ).toBe(1);
  }
  const EXCESS = {
    vnp_TransactionNo: "14799999",
    vnp_BankTranNo: "VNP14799999",
  };

  // ---------- TC03: hạn báo giá UPGRADE ----------
  describe("US-68-TC03: quote UPGRADE hết hạn hoặc còn dưới 60 giây", () => {
    it.each([
      ["đã hết hạn (đúng mốc 00:00 17/11)", "2026-11-16T17:00:00Z"],
      ["còn 59 giây", "2026-11-16T16:59:01Z"],
    ])(
      "US-68-TC03: UPGRADE quote %s → 409 QUOTE_EXPIRED, không tạo attempt",
      async (_label, now) => {
        const offer = await upgradeOffer();
        setNow(now);
        const response = await createAttempt(offer.transactionId);
        expect(response.status).toBe(409);
        expect(response.body.error.code).toBe("QUOTE_EXPIRED");
        expect(await attemptCount(offer.transactionId)).toBe(0);
      },
    );

    it("US-68-TC03: UPGRADE còn đúng 60 giây → 201 (chỉ chặn khi dưới 60 giây)", async () => {
      const offer = await upgradeOffer();
      setNow("2026-11-16T16:59:00Z");
      expect((await createAttempt(offer.transactionId)).status).toBe(201);
    });

    it("US-68-TC03 (F02): còn 10 phút tới hạn quote → hạn URL = quoteExpiresAt (không phải +15 phút); vnp_ExpireDate 20261117000000", async () => {
      const offer = await upgradeOffer();
      setNow("2026-11-16T16:50:00Z");
      const attempt = await openAttempt(offer.transactionId);
      expect(new Date(attempt.expiresAt).toISOString()).toBe(QUOTE_EXPIRES);
      expect(
        new URL(attempt.paymentUrl).searchParams.get("vnp_ExpireDate"),
      ).toBe("20261117000000");
    });
  });

  // ---------- TC03: hạn giữ hàng retail ----------
  describe("US-68-TC03: giữ hàng retail hết hạn hoặc còn dưới 60 giây", () => {
    it.each([
      ["đã hết hạn (đúng mốc 24 giờ)", 0],
      ["còn 30 giây", 30_000],
    ])(
      "US-68-TC03: đơn WEBSITE %s → 409 RESERVATION_EXPIRED, không tạo attempt",
      async (_label, leftMs) => {
        const order = await websiteOrder();
        setNow(
          new Date(
            Date.parse(order.reservationExpiresAt) - leftMs,
          ).toISOString(),
        );
        const response = await createAttempt(order.transactionId);
        expect(response.status).toBe(409);
        expect(response.body.error.code).toBe("RESERVATION_EXPIRED");
        expect(await attemptCount(order.transactionId)).toBe(0);
      },
    );

    it("US-68-TC03 (F02): còn 10 phút tới hạn giữ hàng → hạn URL = reservation_expires_at, không nới hạn giữ hàng", async () => {
      const order = await websiteOrder();
      setNow(
        new Date(
          Date.parse(order.reservationExpiresAt) - 10 * 60_000,
        ).toISOString(),
      );
      const attempt = await openAttempt(order.transactionId);
      expect(new Date(attempt.expiresAt).toISOString()).toBe(
        new Date(order.reservationExpiresAt).toISOString(),
      );
      expect(
        (
          await findById("orders", order.orderId)
        ).reservation_expires_at.toISOString(),
      ).toBe(new Date(order.reservationExpiresAt).toISOString());
    });
  });

  // ---------- TC07 ----------
  it("US-68-TC07: đơn WEBSITE thu VNPAY thành công → chỉ settlement: transaction SETTLED, một payment APPLIED SYSTEM; đơn chưa bàn giao, reservation_expires_at không đổi, onHand không trừ", async () => {
    const order = await websiteOrder();
    const before = await findById("orders", order.orderId);
    const stockBefore = await inventoryOf(order.productId);
    setNow("2026-11-01T03:05:00Z");
    const attempt = await openAttempt(order.transactionId);
    expect(attempt.amount).toBe("50000");
    expectRsp(await payByIpn(attempt), "00");

    await expectAppliedOnce(order.transactionId, "50000");
    const after = await findById("orders", order.orderId);
    expect(after.status).toBe(before.status);
    expect(after.status).not.toBe("COMPLETED");
    expect(after.reservation_expires_at.toISOString()).toBe(
      before.reservation_expires_at.toISOString(),
    );
    const stockAfter = await inventoryOf(order.productId);
    expect(Number(stockAfter.on_hand)).toBe(Number(stockBefore.on_hand));
    expect(Number(stockAfter.reserved)).toBe(Number(stockBefore.reserved));
  });

  // ---------- TC21 ----------
  it("US-68-TC21: RENEW GYM qua VNPAY → settlement gốc US-19/22: SETTLED, một invoice, membership của kỳ gia hạn; kỳ nguồn vẫn còn", async () => {
    const renew = await renewal();
    setNow("2026-11-01T03:05:00Z");
    const attempt = await openAttempt(renew.transactionId);
    expectRsp(await payByIpn(attempt), "00");

    await expectAppliedOnce(renew.transactionId, attempt.amount);
    expect(
      await countOf("memberships", { service_sale_id: oid(renew.saleId) }),
    ).toBe(1);
    expect(await findById("service_sales", renew.saleId)).toMatchObject({
      start_date: "2026-12-01",
      end_date: "2026-12-30",
    });
    expect(
      (await findById("memberships", renew.source.membershipId)).status,
    ).not.toBe("SUPERSEDED");
  });

  it("US-68-TC21: UPGRADE GYM qua VNPAY (450000) → settlement gốc US-20/22: nguồn SUPERSEDED, gói mới từ hôm thu", async () => {
    const offer = await upgradeOffer();
    setNow("2026-11-16T03:05:00Z");
    const attempt = await openAttempt(offer.transactionId);
    expect(attempt.amount).toBe("450000");
    expectRsp(await payByIpn(attempt), "00");

    await expectAppliedOnce(offer.transactionId, "450000");
    expect(
      (await findById("memberships", offer.source.membershipId)).status,
    ).toBe("SUPERSEDED");
    expect(
      await countOf("memberships", { service_sale_id: oid(offer.saleId) }),
    ).toBe(1);
    expect(await findById("service_sales", offer.saleId)).toMatchObject({
      start_date: "2026-11-16",
      end_date: "2026-12-15",
    });
  });

  it("US-68-TC21: đơn WEBSITE qua VNPAY không tự bàn giao; Staff vẫn chuẩn bị và bàn giao theo luồng gốc US-45", async () => {
    const order = await websiteOrder();
    setNow("2026-11-01T03:05:00Z");
    expectRsp(await payByIpn(await openAttempt(order.transactionId)), "00");
    expect((await findById("orders", order.orderId)).status).not.toBe(
      "COMPLETED",
    );

    const version = async () =>
      Number((await findById("orders", order.orderId)).version ?? 0);
    await staffPost(`/orders/${order.orderId}/prepare`, {
      version: await version(),
    }).expect(200);
    await staffPost(`/orders/${order.orderId}/fulfill`, {
      version: await version(),
    }).expect(200);
    expect((await findById("orders", order.orderId)).status).toBe("COMPLETED");
  });

  // ---------- TC14 ----------
  it("US-68-TC14: RENEW nhận hai receipt khác TransactionNo → một APPLIED, khoản sau UNAPPLIED + refund EXCESS; chỉ một membership kỳ gia hạn", async () => {
    const renew = await renewal();
    setNow("2026-11-01T03:05:00Z");
    const attempt = await openAttempt(renew.transactionId);
    expectRsp(await payByIpn(attempt), "00");
    expectRsp(await payByIpn(attempt, EXCESS), "00");

    await expectExcessKept(renew.transactionId);
    expect(
      await countOf("memberships", { service_sale_id: oid(renew.saleId) }),
    ).toBe(1);
  });

  it("US-68-TC14: UPGRADE nhận hai receipt khác TransactionNo → một APPLIED, khoản sau UNAPPLIED + refund EXCESS; chỉ một gói mới, credit không tính hai lần", async () => {
    const offer = await upgradeOffer();
    setNow("2026-11-16T03:05:00Z");
    const attempt = await openAttempt(offer.transactionId);
    expectRsp(await payByIpn(attempt), "00");
    expectRsp(await payByIpn(attempt, EXCESS), "00");

    await expectExcessKept(offer.transactionId);
    expect(
      await countOf("memberships", { service_sale_id: oid(offer.saleId) }),
    ).toBe(1);
    expect(
      (await findById("memberships", offer.source.membershipId)).status,
    ).toBe("SUPERSEDED");
  });

  it("US-68-TC14: đơn WEBSITE nhận hai receipt → khoản sau UNAPPLIED + refund EXCESS; Staff vẫn chuẩn bị và bàn giao được (khoản UNAPPLIED không chặn luồng gốc)", async () => {
    const order = await websiteOrder();
    setNow("2026-11-01T03:05:00Z");
    const attempt = await openAttempt(order.transactionId);
    expectRsp(await payByIpn(attempt), "00");
    expectRsp(await payByIpn(attempt, EXCESS), "00");
    await expectExcessKept(order.transactionId);

    const version = async () =>
      Number((await findById("orders", order.orderId)).version ?? 0);
    await staffPost(`/orders/${order.orderId}/prepare`, {
      version: await version(),
    }).expect(200);
    await staffPost(`/orders/${order.orderId}/fulfill`, {
      version: await version(),
    }).expect(200);
    expect((await findById("orders", order.orderId)).status).toBe("COMPLETED");
  });

  // TC14 hồi quy (review bước 8): khoản UNAPPLIED đã có refund LATE/EXCESS riêng, luồng hủy/trả hàng gốc chỉ tính khoản ĐÃ ÁP DỤNG.
  const appliedPayment = async (transactionId: string) =>
    (await paymentsOf(transactionId)).find(
      (payment) => payment.allocation_status === "APPLIED",
    )!;

  it("US-68-TC14: Member hủy đơn WEBSITE đã thu có khoản thừa UNAPPLIED → 200 CANCELLED; refund CANCELLATION chỉ cho khoản APPLIED, khoản thừa giữ đúng một refund EXCESS", async () => {
    const order = await websiteOrder();
    setNow("2026-11-01T03:05:00Z");
    const attempt = await openAttempt(order.transactionId);
    expectRsp(await payByIpn(attempt), "00");
    expectRsp(await payByIpn(attempt, EXCESS), "00");
    const version = Number(
      (await findById("orders", order.orderId)).version ?? 0,
    );
    const cancelled = await memberPost(`/me/orders/${order.orderId}/cancel`, {
      version,
      reason: "Tôi đổi ý, không cần mua nữa",
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe("CANCELLED");

    const applied = await appliedPayment(order.transactionId);
    const unapplied = (await paymentsOf(order.transactionId)).find(
      (payment) => payment.allocation_status === "UNAPPLIED",
    )!;
    const refunds = await db()
      .collection("refunds")
      .find({ payment_id: { $in: [applied._id, unapplied._id] } })
      .toArray();
    const byPayment = (paymentId: Types.ObjectId) =>
      refunds
        .filter((row) => row.payment_id.equals(paymentId))
        .map((row) => row.reason);
    expect(byPayment(applied._id)).toEqual(["CANCELLATION"]);
    expect(byPayment(unapplied._id)).toEqual(["EXCESS_GATEWAY_PAYMENT"]);
  });

  it("US-68-TC14: nhận hàng trả cho đơn WEBSITE đã bàn giao có khoản thừa UNAPPLIED → 201; refund RETURN trừ vào khoản APPLIED", async () => {
    const order = await websiteOrder();
    setNow("2026-11-01T03:05:00Z");
    const attempt = await openAttempt(order.transactionId);
    expectRsp(await payByIpn(attempt), "00");
    expectRsp(await payByIpn(attempt, EXCESS), "00");
    const version = async () =>
      Number((await findById("orders", order.orderId)).version ?? 0);
    await staffPost(`/orders/${order.orderId}/prepare`, {
      version: await version(),
    }).expect(200);
    await staffPost(`/orders/${order.orderId}/fulfill`, {
      version: await version(),
    }).expect(200);

    const items = await db()
      .collection("order_items")
      .find({ order_id: oid(order.orderId) })
      .toArray();
    const received = await staffPost(`/orders/${order.orderId}/returns`, {
      version: await version(),
      reason: "Tiếp nhận hàng trả theo yêu cầu khách",
      items: items.map((item) => ({
        orderItemId: item._id.toHexString(),
        quantity: 1,
        restockable: true,
        conditionNote: "Đã kiểm tra tình trạng sản phẩm thực tế",
      })),
    });
    expect(received.status).toBe(201);
    const applied = await appliedPayment(order.transactionId);
    const returnRefunds = await db()
      .collection("refunds")
      .find({ reason: "RETURN" })
      .toArray();
    expect(returnRefunds).toHaveLength(1);
    expect(returnRefunds[0].payment_id.equals(applied._id)).toBe(true);
    expect(String(returnRefunds[0].amount)).toBe("25000");
  });

  it("US-68-TC14: Member hủy đề nghị UPGRADE còn PENDING đã nhận tiền muộn UNAPPLIED → 200; transaction CANCELLED, refund LATE giữ nguyên, nguồn không đổi", async () => {
    const offer = await upgradeOffer();
    setNow("2026-11-16T16:50:00Z");
    const attempt = await openAttempt(offer.transactionId);
    setNow("2026-11-16T17:05:00Z");
    expectRsp(await payByIpn(attempt), "00");
    const sale = await findById("service_sales", offer.saleId);
    const cancelled = await memberPost(
      `/me/service-sales/${offer.saleId}/cancel`,
      {
        version: Number(sale.version ?? 0),
        reason: "Muốn đổi kế hoạch nâng cấp",
      },
    );
    expect(cancelled.status).toBe(200);

    expect(await statusOf(offer.transactionId)).toBe("CANCELLED");
    expect(
      (await refundsOf(offer.transactionId)).map((row) => row.reason),
    ).toEqual(["LATE_GATEWAY_PAYMENT"]);
    expect(
      (await findById("memberships", offer.source.membershipId)).status,
    ).not.toBe("SUPERSEDED");
  });

  // ---------- TC10 (phần dời từ bước 6): tiền đến sau khi quote/giữ hàng hết hạn ----------
  it("US-68-TC10: UPGRADE – khách trả sau khi quote đã hết hạn (00:05 ngày 17/11) → payment UNAPPLIED + refund LATE; nguồn không bị SUPERSEDED, không có gói mới", async () => {
    const offer = await upgradeOffer();
    setNow("2026-11-16T16:50:00Z");
    const attempt = await openAttempt(offer.transactionId);
    setNow("2026-11-16T17:05:00Z");
    expectRsp(await payByIpn(attempt), "00");

    const payments = await paymentsOf(offer.transactionId);
    expect(payments).toHaveLength(1);
    expect(payments[0].allocation_status).toBe("UNAPPLIED");
    expect((await refundsOf(offer.transactionId))[0]).toMatchObject({
      reason: "LATE_GATEWAY_PAYMENT",
      status: "PENDING",
    });
    expect(
      (await findById("memberships", offer.source.membershipId)).status,
    ).not.toBe("SUPERSEDED");
    expect(
      await countOf("memberships", { service_sale_id: oid(offer.saleId) }),
    ).toBe(0);
    expect(
      await countOf("invoices", { transaction_id: oid(offer.transactionId) }),
    ).toBe(0);
  });

  it("US-68-TC10: đơn WEBSITE – khách trả sau khi hết hạn giữ hàng → payment UNAPPLIED + refund LATE; không thu cho đơn, không nới hạn giữ hàng, tồn không trừ", async () => {
    const order = await websiteOrder();
    const stockBefore = await inventoryOf(order.productId);
    setNow(
      new Date(
        Date.parse(order.reservationExpiresAt) - 10 * 60_000,
      ).toISOString(),
    );
    const attempt = await openAttempt(order.transactionId);
    setNow(
      new Date(
        Date.parse(order.reservationExpiresAt) + 5 * 60_000,
      ).toISOString(),
    );
    expectRsp(await payByIpn(attempt), "00");

    const payments = await paymentsOf(order.transactionId);
    expect(payments).toHaveLength(1);
    expect(payments[0].allocation_status).toBe("UNAPPLIED");
    expect((await refundsOf(order.transactionId))[0]).toMatchObject({
      reason: "LATE_GATEWAY_PAYMENT",
      status: "PENDING",
    });
    expect(await statusOf(order.transactionId)).not.toBe("SETTLED");
    expect(
      await countOf("invoices", { transaction_id: oid(order.transactionId) }),
    ).toBe(0);
    expect(
      (
        await findById("orders", order.orderId)
      ).reservation_expires_at.toISOString(),
    ).toBe(new Date(order.reservationExpiresAt).toISOString());
    expect(Number((await inventoryOf(order.productId)).on_hand)).toBe(
      Number(stockBefore.on_hand),
    );
  });
  // ---------- D28 (spec 1.7-kit): thông báo sau khi trả VNPAY và cách trả trên đơn của nhân viên ----------
  // Hợp đồng: GET /me/payment-attempts/:id thêm sourceType 'ORDER' | 'SERVICE', orderCode, pickupLocation (null khi SERVICE);
  // GET /orders/:id (Staff/Admin) thêm paymentMethod = method của payment SUCCEEDED + APPLIED, null khi chưa thu; UNAPPLIED không tính.
  const memberGet = (path: string, token = world.tokens.member) =>
    request(server())
      .get(`/api${path}`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${token}`);
  const staffOrder = (orderId: string) =>
    request(server())
      .get(`/api/orders/${orderId}`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.STAFF}`);

  it("US-68-TC05 (UI, D28): attempt của đơn WEBSITE → sourceType ORDER, orderCode và pickupLocation lấy từ đơn", async () => {
    const order = await websiteOrder();
    setNow("2026-11-01T03:05:00Z");
    const attempt = await openAttempt(order.transactionId);
    const view = await memberGet(
      `/me/payment-attempts/${attempt.attemptId}`,
    ).expect(200);
    const saved = await findById("orders", order.orderId);
    expect(view.body).toMatchObject({
      attemptId: attempt.attemptId,
      sourceType: "ORDER",
      orderCode: saved.code,
      pickupLocation: saved.pickup_location_snapshot,
    });
    expect(view.body.orderCode).toMatch(/^ORD-/);
    expect(view.body.pickupLocation).toBeTruthy();
  });

  it("US-68-TC05 (UI, D28): attempt của gia hạn gói → sourceType SERVICE, orderCode null, pickupLocation null", async () => {
    const { transactionId } = await renewal();
    const attempt = await openAttempt(transactionId);
    const view = await memberGet(
      `/me/payment-attempts/${attempt.attemptId}`,
    ).expect(200);
    expect(view.body).toMatchObject({
      sourceType: "SERVICE",
      orderCode: null,
      pickupLocation: null,
    });
  });

  it("US-68-TC18 (D28): sau khi thu, view vẫn không có dữ liệu cổng/ngân hàng; attempt của Member khác vẫn 404", async () => {
    const order = await websiteOrder();
    setNow("2026-11-01T03:05:00Z");
    const attempt = await openAttempt(order.transactionId);
    expectRsp(await payByIpn(attempt), "00");
    const view = await memberGet(
      `/me/payment-attempts/${attempt.attemptId}`,
    ).expect(200);
    expect(view.body.sourceType).toBe("ORDER");
    const text = JSON.stringify(view.body);
    for (const leaked of [
      attempt.merchantRef,
      "14712345",
      "VNP14712345",
      "NCB",
      "paymentUrl",
      "vnp_",
    ])
      expect(text).not.toContain(leaked);
    expect(
      (
        await memberGet(
          `/me/payment-attempts/${attempt.attemptId}`,
          world.tokens.otherMember,
        )
      ).status,
    ).toBe(404);
  });

  it('US-68-TC19 (D28): chi tiết đơn của Staff – chưa thu → paymentMethod null; thu qua VNPAY → "VNPAY"', async () => {
    const order = await websiteOrder();
    expect(
      (await staffOrder(order.orderId).expect(200)).body.paymentMethod,
    ).toBeNull();
    setNow("2026-11-01T03:05:00Z");
    expectRsp(await payByIpn(await openAttempt(order.transactionId)), "00");
    expect(
      (await staffOrder(order.orderId).expect(200)).body.paymentMethod,
    ).toBe("VNPAY");
  });

  it('US-68-TC19 (D28): chi tiết đơn của Staff – Staff thu tiền mặt tại quầy → paymentMethod "CASH"', async () => {
    const order = await websiteOrder();
    await staffPost(`/transactions/${order.transactionId}/confirm-payment`, {
      method: "CASH",
      amount: "50000",
      evidenceNote: "Đã đếm đủ tiền mặt thực nhận tại quầy",
    }).expect(200);
    expect(
      (await staffOrder(order.orderId).expect(200)).body.paymentMethod,
    ).toBe("CASH");
  });

  it("US-68-TC19 (D28): chỉ có khoản cổng UNAPPLIED (trả sau hạn giữ hàng) → paymentMethod vẫn null", async () => {
    const order = await websiteOrder();
    setNow(
      new Date(
        Date.parse(order.reservationExpiresAt) - 10 * 60_000,
      ).toISOString(),
    );
    const attempt = await openAttempt(order.transactionId);
    setNow(
      new Date(
        Date.parse(order.reservationExpiresAt) + 5 * 60_000,
      ).toISOString(),
    );
    expectRsp(await payByIpn(attempt), "00");
    expect((await paymentsOf(order.transactionId))[0].allocation_status).toBe(
      "UNAPPLIED",
    );
    expect(
      (await staffOrder(order.orderId).expect(200)).body.paymentMethod,
    ).toBeNull();
  });
});
