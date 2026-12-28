// Kiểm thử backend (Jest, unit) – US-68 bước 2: cấu trúc dữ liệu mới/mở rộng cho thanh toán cổng VNPAY
// (payments, refunds, payment_attempts, gateway_reconciliation_cases) theo spec US-68 mục 4. Chỉ validate, không cần DB.
import { model, Types } from "mongoose";
import { PaymentSchema } from "../src/modules/payments/schemas/payment.schema";
import { PaymentAttemptSchema } from "../src/modules/payments/schemas/payment-attempt.schema";
import { GatewayReconciliationCaseSchema } from "../src/modules/payments/schemas/gateway-reconciliation-case.schema";
import { RefundSchema } from "../src/modules/refunds/refund.schema";

const PaymentModel = model("US68Payment", PaymentSchema);
const AttemptModel = model("US68PaymentAttempt", PaymentAttemptSchema);
const CaseModel = model(
  "US68ReconciliationCase",
  GatewayReconciliationCaseSchema,
);
const RefundModel = model("US68Refund", RefundSchema);

// Payment CASH kiểu cũ (US-22), không có field mới của US-68.
const legacyPayment = () => {
  const id = new Types.ObjectId();
  return {
    _id: id,
    id,
    transaction_id: new Types.ObjectId(),
    method: "CASH",
    reference: `CASH:${id}`,
    amount: "300000",
    status: "SUCCEEDED",
    verified_by: new Types.ObjectId(),
    paid_at: new Date(),
    evidence_note: "Đã kiểm đếm đủ tiền thật",
  };
};

// Payment do cổng VNPAY xác nhận: không có nhân viên nên verified_actor_type=SYSTEM, không có verified_by.
const gatewayPayment = () => {
  const id = new Types.ObjectId();
  return {
    _id: id,
    id,
    transaction_id: new Types.ObjectId(),
    method: "VNPAY",
    reference: "VNPAY:SANDBOX:GYMTEST1:14712345",
    amount: "500000",
    status: "SUCCEEDED",
    allocation_status: "APPLIED",
    verified_actor_type: "SYSTEM",
    provider_transaction_no: "14712345",
    provider_attempt_id: new Types.ObjectId(),
    provider_bank_code: "NCB",
    paid_at: new Date("2026-12-08T03:35:12Z"),
    verified_at: new Date("2026-12-08T03:35:20Z"),
  };
};

const attempt = () => ({
  transaction_id: new Types.ObjectId(),
  owner_account_id: new Types.ObjectId(),
  provider: "VNPAY",
  environment: "SANDBOX",
  merchant_code: "GYMTEST1",
  merchant_ref: "6756a1b2c3d4e5f601234567",
  expected_amount: "500000",
  status: "CREATED",
  expires_at: new Date("2026-12-08T03:45:00Z"),
  create_date: "20261208103000",
  version: 0,
  reconciliation_state: "NONE",
});

const refund = () => {
  const id = new Types.ObjectId();
  return {
    _id: id,
    payment_id: new Types.ObjectId(),
    reason: "CANCELLATION",
    reference: `REFUND:${id}`,
    obligation_key: `OBL:${id}`,
    amount: "500000",
    status: "PENDING",
    created_at: new Date(),
    actor_type: "SYSTEM",
    order_id: new Types.ObjectId(),
  };
};

describe("US-68 bước 2 – payments mở rộng cho cổng thanh toán", () => {
  it("US-68-TC19: payment CASH kiểu cũ vẫn hợp lệ, mặc định allocation_status=APPLIED và verified_actor_type=USER", async () => {
    const row = new PaymentModel(legacyPayment());
    await expect(row.validate()).resolves.toBeUndefined();
    expect(row.get("allocation_status")).toBe("APPLIED");
    expect(row.get("verified_actor_type")).toBe("USER");
  });

  it("US-68-TC19: payment USER đã SUCCEEDED mà thiếu verified_by vẫn bị từ chối như trước", async () => {
    const row = new PaymentModel({
      ...legacyPayment(),
      verified_by: undefined,
    });
    await expect(row.validate()).rejects.toMatchObject({
      errors: { verified_by: expect.anything() },
    });
  });

  it("US-68-TC06: payment VNPAY do SYSTEM xác nhận hợp lệ khi không có verified_by", async () => {
    await expect(
      new PaymentModel(gatewayPayment()).validate(),
    ).resolves.toBeUndefined();
  });

  it("US-68-TC06: payment VNPAY SUCCEEDED vẫn bắt buộc paid_at (giờ cổng đã xác minh)", async () => {
    const row = new PaymentModel({ ...gatewayPayment(), paid_at: undefined });
    await expect(row.validate()).rejects.toMatchObject({
      errors: { paid_at: expect.anything() },
    });
  });

  it("US-68-TC11: khoản thu cổng UNAPPLIED hợp lệ", async () => {
    await expect(
      new PaymentModel({
        ...gatewayPayment(),
        allocation_status: "UNAPPLIED",
      }).validate(),
    ).resolves.toBeUndefined();
  });

  it.each([
    ["allocation_status", "PARTIAL"],
    ["verified_actor_type", "ADMIN"],
    ["method", "MOMO"],
  ])(
    "US-68-TC14: %s ngoài danh sách cho phép (%s) bị từ chối",
    async (field, value) => {
      const row = new PaymentModel({ ...gatewayPayment(), [field]: value });
      await expect(row.validate()).rejects.toMatchObject({
        errors: { [field]: expect.anything() },
      });
    },
  );
});

describe("US-68 bước 2 – refunds cho khoản thu cổng", () => {
  it.each(["LATE_GATEWAY_PAYMENT", "EXCESS_GATEWAY_PAYMENT"])(
    "US-68-TC10/TC11: reason %s được chấp nhận",
    async (reason) => {
      await expect(
        new RefundModel({ ...refund(), reason }).validate(),
      ).resolves.toBeUndefined();
    },
  );

  it("US-68-TC14: refund cho giao dịch GYM/PT không có order_id, chỉ có transaction_id", async () => {
    const row = new RefundModel({
      ...refund(),
      reason: "EXCESS_GATEWAY_PAYMENT",
      order_id: undefined,
      transaction_id: new Types.ObjectId(),
    });
    await expect(row.validate()).resolves.toBeUndefined();
  });

  it("US-68-TC14: refund method VNPAY được chấp nhận", async () => {
    await expect(
      new RefundModel({ ...refund(), method: "VNPAY" }).validate(),
    ).resolves.toBeUndefined();
  });

  it("US-68-TC19: refund CANCELLATION/RETURN kiểu cũ vẫn hợp lệ", async () => {
    await expect(new RefundModel(refund()).validate()).resolves.toBeUndefined();
    await expect(
      new RefundModel({
        ...refund(),
        reason: "RETURN",
        return_id: new Types.ObjectId(),
      }).validate(),
    ).resolves.toBeUndefined();
  });
});

describe("US-68 bước 2 – payment_attempts", () => {
  it("US-68-TC01: attempt đủ field hợp lệ", async () => {
    await expect(
      new AttemptModel(attempt()).validate(),
    ).resolves.toBeUndefined();
  });

  it.each([
    "transaction_id",
    "owner_account_id",
    "merchant_code",
    "merchant_ref",
    "expected_amount",
    "expires_at",
    "create_date",
  ])("US-68-TC01: thiếu %s bị từ chối", async (field) => {
    const row = new AttemptModel({ ...attempt(), [field]: undefined });
    await expect(row.validate()).rejects.toMatchObject({
      errors: { [field]: expect.anything() },
    });
  });

  it.each(["CREATED", "PENDING", "UNKNOWN", "SUCCEEDED", "FAILED", "EXPIRED"])(
    "US-68-TC17: status %s được chấp nhận",
    async (status) => {
      await expect(
        new AttemptModel({ ...attempt(), status }).validate(),
      ).resolves.toBeUndefined();
    },
  );

  it("US-68-TC17: status ngoài danh sách (SETTLED) bị từ chối", async () => {
    await expect(
      new AttemptModel({ ...attempt(), status: "SETTLED" }).validate(),
    ).rejects.toMatchObject({ errors: { status: expect.anything() } });
  });

  it.each(["NONE", "SCHEDULED", "MANUAL", "RESOLVED"])(
    "US-68-TC16: reconciliation_state %s được chấp nhận",
    async (state) => {
      await expect(
        new AttemptModel({
          ...attempt(),
          reconciliation_state: state,
        }).validate(),
      ).resolves.toBeUndefined();
    },
  );

  it("US-68-TC24: environment khác SANDBOX bị từ chối", async () => {
    await expect(
      new AttemptModel({ ...attempt(), environment: "PRODUCTION" }).validate(),
    ).rejects.toMatchObject({ errors: { environment: expect.anything() } });
  });

  it("US-68-TC24: provider khác VNPAY bị từ chối", async () => {
    await expect(
      new AttemptModel({ ...attempt(), provider: "MOMO" }).validate(),
    ).rejects.toMatchObject({ errors: { provider: expect.anything() } });
  });

  it.each(["0", "-1", "1.5"])(
    "US-68-TC03: expected_amount %s (không phải số nguyên dương) bị từ chối",
    async (amount) => {
      await expect(
        new AttemptModel({ ...attempt(), expected_amount: amount }).validate(),
      ).rejects.toMatchObject({
        errors: { expected_amount: expect.anything() },
      });
    },
  );
});

describe("US-68 bước 2 – gateway_reconciliation_cases", () => {
  const reconciliationCase = () => ({
    attempt_id: new Types.ObjectId(),
    cause: "LATE_PAYMENT",
    status: "OPEN",
  });

  it.each([
    "LATE_PAYMENT",
    "EXCESS_PAYMENT",
    "AMOUNT_MISMATCH",
    "MISSING_PAY_DATE",
    "UNKNOWN_OUTCOME",
    "CONFLICT",
  ])("US-68-TC10: cause %s được chấp nhận", async (cause) => {
    await expect(
      new CaseModel({ ...reconciliationCase(), cause }).validate(),
    ).resolves.toBeUndefined();
  });

  it("US-68-TC10: thiếu attempt_id hoặc cause lạ bị từ chối", async () => {
    await expect(
      new CaseModel({
        ...reconciliationCase(),
        attempt_id: undefined,
      }).validate(),
    ).rejects.toMatchObject({ errors: { attempt_id: expect.anything() } });
    await expect(
      new CaseModel({ ...reconciliationCase(), cause: "OTHER" }).validate(),
    ).rejects.toMatchObject({ errors: { cause: expect.anything() } });
  });

  it("US-68-TC10: status chỉ OPEN/RESOLVED, created_at tự có", async () => {
    const row = new CaseModel(reconciliationCase());
    await expect(row.validate()).resolves.toBeUndefined();
    expect(row.get("created_at")).toBeInstanceOf(Date);
    await expect(
      new CaseModel({ ...reconciliationCase(), status: "CLOSED" }).validate(),
    ).rejects.toMatchObject({ errors: { status: expect.anything() } });
  });
});
