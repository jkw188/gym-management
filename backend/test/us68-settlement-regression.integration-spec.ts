// Kiểm thử backend (Jest + Supertest + MongoDB replica set thật) – US-68 bước 3: hồi quy luồng thu tay US-22
// sau khi tách hàm settle dùng chung cho Staff và cổng (spec US-68-F06, TC19). Payment do Staff xác nhận phải
// được ghi APPLIED + USER; khoản thu cổng UNAPPLIED có sẵn không được coi là "đã thu" (US-68-F08, TC14).
import { randomUUID } from "node:crypto";
import request from "supertest";
import { Types } from "mongoose";
import { toVndDecimal } from "../src/common/utils/vnd-money";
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

describe("US-68 bước 3 – hồi quy thu tay sau khi tách hàm settle dùng chung", () => {
  let started: Us18App;
  let world: Us18World;
  const api = us18Api(() => world);

  beforeAll(async () => {
    started = await startUs18App("gym_management_test_us68_settlement", {
      RECEIVING_ACCOUNTS: JSON.stringify(
        TEST_RECEIVING_ACCOUNTS.map((account) => account.code),
      ),
      RECEIVING_ACCOUNT_DETAILS: JSON.stringify(TEST_RECEIVING_ACCOUNTS),
    });
  }, 600000);
  afterAll(async () => stopUs18App(started));
  beforeEach(async () => {
    started.setNow(new Date("2026-11-01T03:00:00Z"));
    world = await seedUs18World(started.app, started.connection);
  });
  afterEach(() => jest.restoreAllMocks());

  const confirmTransfer = (transactionId: string, key: string = randomUUID()) =>
    request(world.app.getHttpServer())
      .post(`/api/transactions/${transactionId}/confirm-payment`)
      .set("Origin", origin)
      .set("Authorization", `Bearer ${world.tokens.STAFF}`)
      .set("Idempotency-Key", key)
      .send({
        method: "TRANSFER",
        amount: "300000",
        evidenceNote: "Đã đối chiếu báo có ngân hàng thực tế",
        receivingAccountCode: "GYM_MAIN",
        bankReference: "US68-TF-001",
        receivedAt: "2026-11-01T03:00:00.000Z",
      });
  const paymentsOf = (transactionId: string) =>
    world.connection
      .collection("payments")
      .find({ transaction_id: new Types.ObjectId(transactionId) })
      .toArray();

  it("US-68-TC19: quầy bán gói, Staff thu CASH → payment APPLIED + USER, verified_by là Staff; một invoice, một membership", async () => {
    const sale = await api.counterSale().expect(201);
    const settled = await api.confirmCash(sale.body.transactionId).expect(200);
    const payments = await paymentsOf(sale.body.transactionId);
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      method: "CASH",
      status: "SUCCEEDED",
      allocation_status: "APPLIED",
      verified_actor_type: "USER",
    });
    expect(String(payments[0].verified_by)).toBe(world.staffId.toHexString());
    expect(
      (await world.connection
        .collection("transactions")
        .findOne({ _id: new Types.ObjectId(sale.body.transactionId) }))!.status,
    ).toBe("SETTLED");
    expect(
      await world.connection
        .collection("invoices")
        .countDocuments({
          transaction_id: new Types.ObjectId(sale.body.transactionId),
        }),
    ).toBe(1);
    expect(settled.body.membershipId).toEqual(expect.any(String));
  });

  it("US-68-TC19: Member tự đăng ký, Staff thu TRANSFER → payment APPLIED + USER như trước", async () => {
    const sale = await api
      .register(api.selfInput({ preferredPaymentMethod: "TRANSFER" }))
      .expect(201);
    await confirmTransfer(sale.body.transactionId).expect(200);
    const payments = await paymentsOf(sale.body.transactionId);
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      method: "TRANSFER",
      status: "SUCCEEDED",
      allocation_status: "APPLIED",
      verified_actor_type: "USER",
    });
  });

  it("US-68-TC19: thu lần hai cho transaction đã SETTLED (khác key) bị 409, vẫn đúng một payment APPLIED", async () => {
    const sale = await api.counterSale().expect(201);
    await api.confirmCash(sale.body.transactionId).expect(200);
    await api.confirmCash(sale.body.transactionId).expect(409);
    const applied = (await paymentsOf(sale.body.transactionId)).filter(
      (payment) => payment.allocation_status === "APPLIED",
    );
    expect(applied).toHaveLength(1);
  });

  it("US-68-TC14: transaction PENDING đã có một khoản thu cổng UNAPPLIED thì Staff vẫn thu được; khoản cũ giữ nguyên UNAPPLIED", async () => {
    const sale = await api.counterSale().expect(201);
    const transactionId = new Types.ObjectId(sale.body.transactionId);
    // Giả lập khoản thu cổng không áp dụng được (F07/F08), ghi thẳng DB vì luồng cổng chưa có ở bước 3.
    const gatewayId = new Types.ObjectId();
    await world.connection
      .collection("payments")
      .insertOne({
        _id: gatewayId,
        id: gatewayId,
        transaction_id: transactionId,
        method: "VNPAY",
        reference: "VNPAY:SANDBOX:GYMTEST1:99990001",
        amount: toVndDecimal("300000"),
        status: "SUCCEEDED",
        allocation_status: "UNAPPLIED",
        verified_actor_type: "SYSTEM",
        provider_transaction_no: "99990001",
        paid_at: new Date("2026-11-01T02:00:00Z"),
        verified_at: new Date("2026-11-01T02:00:05Z"),
      });

    await api.confirmCash(sale.body.transactionId).expect(200);
    const payments = await paymentsOf(sale.body.transactionId);
    expect(payments).toHaveLength(2);
    expect(payments.find((payment) => payment.method === "CASH")).toMatchObject(
      { allocation_status: "APPLIED", verified_actor_type: "USER" },
    );
    expect(
      payments.find((payment) => payment._id.equals(gatewayId)),
    ).toMatchObject({
      allocation_status: "UNAPPLIED",
      verified_actor_type: "SYSTEM",
    });
    expect(
      await world.connection
        .collection("invoices")
        .countDocuments({ transaction_id: transactionId }),
    ).toBe(1);
  });
});
