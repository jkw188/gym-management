// Kiểm thử backend (Jest, integration, MongoDB replica set thật trong bộ nhớ) – US-68 bước 2:
// index tiền mới (một payment APPLIED/transaction), index payment_attempts, và migration backfill payment cũ (spec US-68 mục 4).
import "reflect-metadata";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import mongoose, { Connection } from "mongoose";
import { ObjectId } from "mongodb";
import * as os from "node:os";
import { randomUUID } from "node:crypto";
import { toVndDecimal } from "../src/common/utils/vnd-money";
import {
  ensureFinancialIntegrity,
  FINANCIAL_INDEXES,
  hasFinancialIndex,
} from "../src/infrastructure/transaction/financial-integrity";
import { migrateGatewayPayments } from "../src/infrastructure/transaction/gateway-payments-migration";
import { PaymentAttemptSchema } from "../src/modules/payments/schemas/payment-attempt.schema";

const NEW_INDEX = "payments_applied_transaction_unique";
const OLD_INDEX = "payments_succeeded_transaction_unique";

describe("US-68 bước 2 – index tiền và payment_attempts", () => {
  let mongo: MongoMemoryReplSet;
  let connection: Connection;

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({
      binary: { version: "8.0.17" },
      replSet: { count: 1, storageEngine: "wiredTiger" },
    });
    connection = await mongoose
      .createConnection(mongo.getUri(), {
        dbName: "gym_management_test_us68_integrity",
        autoIndex: false,
        runtimeAdapters: { os },
      })
      .asPromise();
    await ensureFinancialIntegrity(connection);
    // Index của payment_attempts có thể khai báo ở schema hoặc trong FINANCIAL_INDEXES; tạo cả hai đường cho chắc.
    await connection
      .model("US68AttemptIndexes", PaymentAttemptSchema)
      .createIndexes();
  }, 600000);
  afterAll(async () => {
    await connection?.close();
    await mongo?.stop();
  });
  beforeEach(async () => {
    for (const name of ["payments", "payment_attempts"])
      await connection.collection(name).deleteMany({});
  });

  const payment = (
    transactionId: ObjectId,
    extra: Record<string, unknown>,
  ) => ({
    transaction_id: transactionId,
    reference: `REF:${randomUUID()}`,
    amount: toVndDecimal("500000"),
    status: "SUCCEEDED",
    ...extra,
  });
  const attempt = (
    transactionId: ObjectId,
    status: string,
    merchantRef = randomUUID().replace(/-/g, "").slice(0, 24),
  ) => ({
    transaction_id: transactionId,
    owner_account_id: new ObjectId(),
    provider: "VNPAY",
    environment: "SANDBOX",
    merchant_code: "GYMTEST1",
    merchant_ref: merchantRef,
    expected_amount: toVndDecimal("500000"),
    status,
    expires_at: new Date(),
    create_date: "20261208103000",
    version: 0,
    reconciliation_state: "NONE",
  });

  it("US-68-TC14: FINANCIAL_INDEXES dùng index mới (SUCCEEDED + APPLIED), không còn index cũ chỉ theo SUCCEEDED", async () => {
    const entry = FINANCIAL_INDEXES.find(
      (item) => item.collection === "payments" && item.index.name === NEW_INDEX,
    );
    expect(entry?.index).toMatchObject({
      key: { transaction_id: 1 },
      unique: true,
      partialFilterExpression: {
        status: "SUCCEEDED",
        allocation_status: "APPLIED",
      },
    });
    expect(
      FINANCIAL_INDEXES.some((item) => item.index.name === OLD_INDEX),
    ).toBe(false);
    expect(await hasFinancialIndex(connection, "payments", entry!.index)).toBe(
      true,
    );
  });

  it("US-68-TC14: một transaction có 1 APPLIED và nhiều UNAPPLIED khác reference vẫn ghi được", async () => {
    const transactionId = new ObjectId();
    await connection
      .collection("payments")
      .insertOne(payment(transactionId, { allocation_status: "APPLIED" }));
    await connection
      .collection("payments")
      .insertOne(payment(transactionId, { allocation_status: "UNAPPLIED" }));
    await connection
      .collection("payments")
      .insertOne(payment(transactionId, { allocation_status: "UNAPPLIED" }));
    expect(
      await connection
        .collection("payments")
        .countDocuments({ transaction_id: transactionId }),
    ).toBe(3);
  });

  it("US-68-TC14: APPLIED thứ hai cho cùng transaction bị index chặn", async () => {
    const transactionId = new ObjectId();
    await connection
      .collection("payments")
      .insertOne(payment(transactionId, { allocation_status: "APPLIED" }));
    await expect(
      connection
        .collection("payments")
        .insertOne(payment(transactionId, { allocation_status: "APPLIED" })),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it("US-68-TC09: cùng receipt reference VNPAY ghi hai lần bị chặn, kể cả UNAPPLIED", async () => {
    const reference = "VNPAY:SANDBOX:GYMTEST1:14712345";
    await connection
      .collection("payments")
      .insertOne(
        payment(new ObjectId(), { reference, allocation_status: "APPLIED" }),
      );
    await expect(
      connection
        .collection("payments")
        .insertOne(
          payment(new ObjectId(), {
            reference,
            allocation_status: "UNAPPLIED",
          }),
        ),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it.each([
    ["PENDING", "PENDING"],
    ["CREATED", "UNKNOWN"],
    ["UNKNOWN", "PENDING"],
  ])(
    "US-68-TC04: transaction đã có attempt %s thì không thêm được attempt %s",
    async (first, second) => {
      const transactionId = new ObjectId();
      await connection
        .collection("payment_attempts")
        .insertOne(attempt(transactionId, first));
      await expect(
        connection
          .collection("payment_attempts")
          .insertOne(attempt(transactionId, second)),
      ).rejects.toMatchObject({ code: 11000 });
    },
  );

  it("US-68-TC04: attempt đã kết thúc (FAILED/EXPIRED/SUCCEEDED) không chiếm slot, vẫn tạo được một attempt mới", async () => {
    const transactionId = new ObjectId();
    for (const status of ["FAILED", "EXPIRED", "SUCCEEDED"])
      await connection
        .collection("payment_attempts")
        .insertOne(attempt(transactionId, status));
    await connection
      .collection("payment_attempts")
      .insertOne(attempt(transactionId, "CREATED"));
    expect(
      await connection
        .collection("payment_attempts")
        .countDocuments({ transaction_id: transactionId }),
    ).toBe(4);
  });

  it("US-68-TC09: cùng (environment, merchant_code, merchant_ref) ghi hai lần bị chặn", async () => {
    await connection
      .collection("payment_attempts")
      .insertOne(
        attempt(new ObjectId(), "FAILED", "SAMEREF000000000000000001"),
      );
    await expect(
      connection
        .collection("payment_attempts")
        .insertOne(
          attempt(new ObjectId(), "FAILED", "SAMEREF000000000000000001"),
        ),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it("US-68-TC09: cùng merchant_ref nhưng merchant_code khác thì ghi được", async () => {
    await connection
      .collection("payment_attempts")
      .insertOne(
        attempt(new ObjectId(), "FAILED", "SAMEREF000000000000000002"),
      );
    await connection
      .collection("payment_attempts")
      .insertOne({
        ...attempt(new ObjectId(), "FAILED", "SAMEREF000000000000000002"),
        merchant_code: "GYMTEST2",
      });
    expect(
      await connection
        .collection("payment_attempts")
        .countDocuments({ merchant_ref: "SAMEREF000000000000000002" }),
    ).toBe(2);
  });
});

describe("US-68 bước 2 – migration payment cũ sang allocation_status", () => {
  let mongo: MongoMemoryReplSet;
  let connection: Connection;

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({
      binary: { version: "8.0.17" },
      replSet: { count: 1, storageEngine: "wiredTiger" },
    });
    connection = await mongoose
      .createConnection(mongo.getUri(), {
        dbName: "gym_management_test_us68_migration",
        autoIndex: false,
        runtimeAdapters: { os },
      })
      .asPromise();
  }, 600000);
  afterAll(async () => {
    await connection?.close();
    await mongo?.stop();
  });
  beforeEach(async () => {
    await connection.dropDatabase();
  });

  // Dữ liệu trước US-68: index cũ partial theo SUCCEEDED, payment không có allocation_status/verified_actor_type.
  async function seedLegacy() {
    const payments = connection.collection("payments");
    await payments.createIndex(
      { transaction_id: 1 },
      {
        unique: true,
        name: OLD_INDEX,
        partialFilterExpression: { status: "SUCCEEDED" },
      },
    );
    const verifier = new ObjectId();
    const rows = [
      {
        _id: new ObjectId(),
        transaction_id: new ObjectId(),
        method: "CASH",
        reference: "CASH:1",
        amount: toVndDecimal("300000"),
        status: "SUCCEEDED",
        verified_by: verifier,
        paid_at: new Date("2026-11-01T03:00:00Z"),
      },
      {
        _id: new ObjectId(),
        transaction_id: new ObjectId(),
        method: "TRANSFER",
        reference: "TRANSFER:1",
        amount: toVndDecimal("450000"),
        status: "SUCCEEDED",
        verified_by: verifier,
        paid_at: new Date("2026-11-02T03:00:00Z"),
      },
      {
        _id: new ObjectId(),
        transaction_id: new ObjectId(),
        method: "TRANSFER",
        reference: "TRANSFER:2",
        amount: toVndDecimal("0"),
        status: "PENDING",
      },
      {
        _id: new ObjectId(),
        transaction_id: new ObjectId(),
        method: "CASH",
        reference: "CASH:2",
        amount: toVndDecimal("0"),
        status: "FAILED",
      },
    ];
    await payments.insertMany(rows);
    return rows;
  }
  const indexNames = async () =>
    (await connection.collection("payments").indexes()).map(
      (index) => index.name,
    );

  it("US-68-TC19: payment SUCCEEDED cũ được backfill APPLIED + USER, các field khác giữ nguyên", async () => {
    const rows = await seedLegacy();
    await migrateGatewayPayments(connection);
    for (const row of rows.filter((item) => item.status === "SUCCEEDED")) {
      const after = await connection
        .collection("payments")
        .findOne({ _id: row._id });
      expect(after).toMatchObject({
        allocation_status: "APPLIED",
        verified_actor_type: "USER",
        method: row.method,
        reference: row.reference,
        verified_by: row.verified_by,
        paid_at: row.paid_at,
      });
      expect(after!.amount.toString()).toBe(row.amount.toString());
    }
  });

  it("US-68-TC19: payment PENDING/FAILED cũ không bị gán allocation_status, không xóa dòng nào", async () => {
    const rows = await seedLegacy();
    await migrateGatewayPayments(connection);
    expect(await connection.collection("payments").countDocuments()).toBe(
      rows.length,
    );
    for (const row of rows.filter((item) => item.status !== "SUCCEEDED")) {
      expect(
        await connection.collection("payments").findOne({ _id: row._id }),
      ).not.toHaveProperty("allocation_status");
    }
  });

  it("US-68-TC14: sau migration có index mới, index cũ được bỏ", async () => {
    await seedLegacy();
    await migrateGatewayPayments(connection);
    const entry = FINANCIAL_INDEXES.find(
      (item) => item.index.name === NEW_INDEX,
    )!;
    expect(await hasFinancialIndex(connection, "payments", entry.index)).toBe(
      true,
    );
    expect(await indexNames()).not.toContain(OLD_INDEX);
  });

  it("US-68-TC14: chạy migration lần hai không lỗi, dữ liệu không đổi", async () => {
    await seedLegacy();
    await migrateGatewayPayments(connection);
    const before = await connection
      .collection("payments")
      .find()
      .sort({ _id: 1 })
      .toArray();
    await expect(migrateGatewayPayments(connection)).resolves.not.toThrow();
    expect(
      await connection.collection("payments").find().sort({ _id: 1 }).toArray(),
    ).toEqual(before);
  });

  it("US-68-TC14: dữ liệu cũ có 2 payment SUCCEEDED cùng transaction thì migration dừng, không tự xóa trùng, không tạo index mới", async () => {
    const transactionId = new ObjectId();
    await connection.collection("payments").insertMany([
      {
        transaction_id: transactionId,
        method: "CASH",
        reference: "DUP:1",
        amount: toVndDecimal("100000"),
        status: "SUCCEEDED",
        verified_by: new ObjectId(),
        paid_at: new Date(),
      },
      {
        transaction_id: transactionId,
        method: "CASH",
        reference: "DUP:2",
        amount: toVndDecimal("100000"),
        status: "SUCCEEDED",
        verified_by: new ObjectId(),
        paid_at: new Date(),
      },
    ]);
    await expect(migrateGatewayPayments(connection)).rejects.toThrow();
    expect(
      await connection
        .collection("payments")
        .countDocuments({ transaction_id: transactionId }),
    ).toBe(2);
    expect(await indexNames()).not.toContain(NEW_INDEX);
  });
});
