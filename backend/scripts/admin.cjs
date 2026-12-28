// Run after build so CLI and application share exactly the same schemas/services.
require("reflect-metadata");
const { randomUUID } = require("node:crypto");
const { ConfigModule } = require("@nestjs/config");
const { NestFactory } = require("@nestjs/core");
const mongoose = require("mongoose");
const {
  default: configuration,
  ConfigurationError,
  readMongoConfiguration,
} = require("../dist/config/configuration");
const {
  AccountSchema,
} = require("../dist/modules/users/schemas/account.schema");
const { RoleSchema } = require("../dist/modules/users/schemas/role.schema");
const {
  SecurityStateSchema,
  ACCOUNT_ADMINISTRATION,
} = require("../dist/modules/users/schemas/security-state.schema");
const {
  SecurityEventSchema,
} = require("../dist/modules/users/schemas/security-event.schema");
const {
  PermissionSchema,
  RolePermissionSchema,
} = require("../dist/modules/users/schemas/permission.schema");
const {
  AccessCatalogService,
} = require("../dist/modules/users/access-catalog.service");
const {
  MemberRegistrationSchema,
} = require("../dist/modules/members/member-registration.reader");
const {
  MemberLinkEventSchema,
} = require("../dist/modules/members/schemas/member-link-event.schema");
const {
  AuthSessionSchema,
} = require("../dist/modules/auth/schemas/auth-session.schema");
const {
  AuthRateLimitSchema,
} = require("../dist/modules/auth/schemas/auth-rate-limit.schema");
const {
  PasswordResetSchema,
} = require("../dist/modules/auth/schemas/password-reset.schema");
const {
  RegistrationCodeSchema,
} = require("../dist/modules/auth/schemas/registration-code.schema");
const {
  ensurePasswordResetRevisions,
} = require("../dist/modules/auth/password-reset-migration");
const {
  OperationRequestSchema,
} = require("../dist/modules/operations/schemas/operation-request.schema");
const {
  NotificationBroadcastSchema,
} = require("../dist/modules/notifications/schemas/notification-broadcast.schema");
const {
  NotificationSchema,
} = require("../dist/modules/notifications/schemas/notification.schema");
const {
  NotificationRecipientSchema,
} = require("../dist/modules/notifications/schemas/notification-recipient.schema");
const {
  NotificationOutboxSchema,
} = require("../dist/modules/notifications/schemas/notification-outbox.schema");
const {
  NotificationCounterSchema,
} = require("../dist/modules/notifications/schemas/notification-counter.schema");
const {
  EnvironmentCheck,
} = require("../dist/infrastructure/environment/environment-check");
const {
  ensureFinancialIntegrity,
} = require("../dist/infrastructure/transaction/financial-integrity");
const {
  migrateGatewayPayments,
} = require("../dist/infrastructure/transaction/gateway-payments-migration");
const {
  PaymentAttemptSchema,
} = require("../dist/modules/payments/schemas/payment-attempt.schema");
const {
  GatewayReconciliationCaseSchema,
} = require("../dist/modules/payments/schemas/gateway-reconciliation-case.schema");
const {
  RefundGatewayAttemptSchema,
} = require("../dist/modules/payments/schemas/refund-gateway-attempt.schema");
const {
  ensureRemindersIntegrity,
} = require("../dist/modules/reminders/reminders-migration");
const {
  ensureMembersQueryIndexes,
} = require("../dist/modules/members/members-query.indexes");
const {
  ensureSchedulingIntegrity,
} = require("../dist/modules/scheduling/scheduling-migration");
const {
  ensureTrainerReviewsIntegrity,
} = require("../dist/modules/reviews/trainer-reviews-migration");
const {
  ensureTrainersIntegrity,
} = require("../dist/modules/trainers/trainers-migration");
const {
  ensureTrainerActivityIndexes,
} = require("../dist/modules/trainers/trainer-activity-indexes");
const {
  ensureAttendanceIntegrity,
} = require("../dist/modules/attendance/attendance-migration");
const {
  ensurePublicSessionsIntegrity,
} = require("../dist/modules/public-sessions/public-sessions-migration");
const {
  ensureRetailCatalogIntegrity,
} = require("../dist/modules/catalog/retail-catalog.migration");
const { STOCK_MODELS } = require("../dist/modules/stock/stock.schema");
const { CartSchema } = require("../dist/modules/cart/schemas/cart.schema");
const {
  ensureOrdersIntegrity,
} = require("../dist/modules/orders/orders-migration");
const {
  ensureReturnsIntegrity,
} = require("../dist/modules/returns/returns-migration");
const {
  ensureRefundsIntegrity,
} = require("../dist/modules/refunds/refunds-migration");
const { PlanSchema } = require("../dist/modules/plans/schemas/plan.schema");
const {
  ServiceSaleSchema,
} = require("../dist/modules/memberships/schemas/service-sale.schema");
const {
  MembershipSchema,
} = require("../dist/modules/memberships/schemas/membership.schema");
const {
  TransactionSchema,
} = require("../dist/modules/payments/schemas/transaction.schema");
const {
  PaymentSchema,
} = require("../dist/modules/payments/schemas/payment.schema");
const {
  PlanPolicySchema,
} = require("../dist/modules/plans/schemas/plan-policy.schema");
const { mapError } = require("../dist/common/http/http-error.filter");
const { CHATBOT_MODELS } = require("../dist/modules/chatbot/chatbot.schema");
const {
  KNOWLEDGE_MODELS,
} = require("../dist/modules/chatbot/knowledge/knowledge.schema");

let indexStage;
async function run() {
  // Tests and UAT use explicit configuration; never fill missing test settings from a personal .env.
  await ConfigModule.forRoot({
    ignoreEnvFile:
      process.env.NODE_ENV === "test" || process.env.DEPLOYMENT_ENV === "uat",
  });
  if (process.argv[2] === "reconcile-inventory") {
    const config = readMongoConfiguration(process.env);
    const connection = mongoose.createConnection(config.mongoUri, {
      dbName: config.mongoDb,
      serverSelectionTimeoutMS: 10000,
      autoIndex: false,
      autoCreate: false,
    });
    try {
      await connection.asPromise();
      const {
        TransactionRunner,
      } = require("../dist/infrastructure/transaction/transaction-runner");
      const {
        reconcileInventory,
      } = require("../dist/modules/inventory/inventory-reconciliation");
      const result = await reconcileInventory(
        connection,
        new TransactionRunner(connection),
      );
      console.info(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          code: "INVENTORY_RECONCILIATION",
          ...result,
        }),
      );
      if (!result.consistent) process.exitCode = 1;
    } finally {
      await connection.close();
    }
    return;
  }
  if (process.argv[2] === "ensure-indexes") {
    // Chỉ cần MONGODB_URI, MONGODB_DB; không bắt buộc JWT/SMTP.
    const config = readMongoConfiguration(process.env);
    indexStage = "connect";
    const connection = mongoose.createConnection(config.mongoUri, {
      dbName: config.mongoDb,
      serverSelectionTimeoutMS: 10000,
      autoIndex: false,
      autoCreate: false,
    });
    try {
      await connection.asPromise();
      indexStage = "apply-indexes";
      for (const { name, schema } of [...CHATBOT_MODELS, ...KNOWLEDGE_MODELS]) {
        await connection.model(name, schema).createIndexes();
      }
      // US-68 bước 2: backfill payment cũ APPLIED/USER, đổi index payments sang bản APPLIED (phải chạy TRƯỚC EN-02).
      await migrateGatewayPayments(connection);
      // EN-02: preflight duplicates, install constraints, backfill missing BSON Int64 revisions.
      await ensureFinancialIntegrity(connection);
      // US-68 bước 2: index payment_attempts (merchant_ref, một attempt chưa rõ/transaction) và hàng đợi đối soát.
      await connection
        .model("PaymentAttempt", PaymentAttemptSchema)
        .createIndexes();
      await connection
        .model("GatewayReconciliationCase", GatewayReconciliationCaseSchema)
        .createIndexes();
      // US-68 bước 10: index refund_gateway_attempts (request_id duy nhất, một lệnh chưa rõ / refund).
      await connection
        .model("RefundGatewayAttempt", RefundGatewayAttemptSchema)
        .createIndexes();
      await ensureRemindersIntegrity(connection);
      await ensureMembersQueryIndexes(connection);
      await ensureTrainersIntegrity(connection);
      await ensurePublicSessionsIntegrity(connection);
      await ensureRetailCatalogIntegrity(connection);
      await ensureOrdersIntegrity(connection);
      await ensureReturnsIntegrity(connection);
      await ensureRefundsIntegrity(connection);
      // US-36: indexes are installed without rewriting any historical receipt or movement.
      for (const { name, schema } of STOCK_MODELS)
        await connection.model(name, schema).createIndexes();
      // US-40 bước 1: index carts (một dòng mỗi member/product, thứ tự dòng); cart_states chỉ cần index _id mặc định.
      await connection.model("Cart", CartSchema).createIndexes();
      // US-14: keep old sale terms intact; only backfill absent business versions.
      for (const [name, schema] of [
        ["Plan", PlanSchema],
        ["ServiceSale", ServiceSaleSchema],
        ["Membership", MembershipSchema],
        ["Transaction", TransactionSchema],
      ]) {
        const model = connection.model(name, schema);
        await model.createIndexes();
        if (name !== "ServiceSale")
          await model.updateMany(
            { version: { $exists: false } },
            { $set: { version: 0 } },
          );
      }
      await connection.model("Plan", PlanSchema).createIndexes();
      await connection.model("PlanPolicy", PlanPolicySchema).createIndexes();
      await connection.model("Payment", PaymentSchema).createIndexes();
      const account = connection.model("Account", AccountSchema);
      const role = connection.model("Role", RoleSchema);
      await Promise.all([
        connection.model("Permission", PermissionSchema).createIndexes(),
        connection
          .model("RolePermission", RolePermissionSchema)
          .createIndexes(),
      ]);
      const securityState = connection.model(
        "SecurityState",
        SecurityStateSchema,
      );
      const securityEvent = connection.model(
        "SecurityEvent",
        SecurityEventSchema,
      );
      await securityEvent.createIndexes();
      await securityState.updateOne(
        { _id: ACCOUNT_ADMINISTRATION },
        { $setOnInsert: { revision: 0n } },
        { upsert: true },
      );
      const members = connection.model(
        "MemberRegistration",
        MemberRegistrationSchema,
      );
      await connection
        .model("MemberLinkEvent", MemberLinkEventSchema)
        .createIndexes();
      const session = connection.model("AuthSession", AuthSessionSchema);
      const rateLimit = connection.model("AuthRateLimit", AuthRateLimitSchema);
      const passwordReset = connection.model(
        "PasswordReset",
        PasswordResetSchema,
      );
      // US-01 bước 1: index registration_codes (mã OTP đăng ký).
      const registrationCode = connection.model(
        "RegistrationCode",
        RegistrationCodeSchema,
      );
      // US-15: retain historical money/creator; old service sales came from the counter.
      await connection
        .collection("service_sales")
        .updateMany(
          { channel: { $exists: false } },
          { $set: { channel: "COUNTER" } },
        );
      // EN-02 bước 2: unique index (actor_id, operation, client_key); collection mới nên chưa có dữ liệu trùng.
      const operationRequest = connection.model(
        "OperationRequest",
        OperationRequestSchema,
      );
      await Promise.all([
        account.createIndexes(),
        role.createIndexes(),
        members.createIndexes(),
        session.createIndexes(),
        rateLimit.createIndexes(),
        passwordReset.createIndexes(),
        registrationCode.createIndexes(),
        operationRequest.createIndexes(),
      ]);
      // EN-03 bước 1: index notifications/recipients/outbox và counter sequence phải có trước khi nhận ghi.
      const broadcast = connection.model(
        "NotificationBroadcast",
        NotificationBroadcastSchema,
      );
      await broadcast.createIndexes();
      const notification = connection.model("Notification", NotificationSchema);
      const recipient = connection.model(
        "NotificationRecipient",
        NotificationRecipientSchema,
      );
      const outbox = connection.model(
        "NotificationOutbox",
        NotificationOutboxSchema,
      );
      const counter = connection.model(
        "NotificationCounter",
        NotificationCounterSchema,
      );
      await Promise.all([
        notification.createIndexes(),
        recipient.createIndexes(),
        outbox.createIndexes(),
      ]);
      // Chỉ tạo counter khi chưa có; chạy lại nhiều lần không đổi value.
      await counter.updateOne(
        { _id: "global" },
        { $setOnInsert: { value: 0n } },
        { upsert: true },
      );
      // US-05: backfill thiếu và chuyển revision Int32 cũ sang Int64, giữ nguyên giá trị/timestamps.
      await ensurePasswordResetRevisions(connection);
      // US-28 bước 1: kiểm dữ liệu lịch, tạo index pt_bookings và guard schedule_guards trước khi mở writer lịch.
      await ensureSchedulingIntegrity(connection);
      await ensureAttendanceIntegrity(connection);
      await ensureTrainerActivityIndexes(connection);
      // US-65 bước 1: index trainer_reviews và owner/snapshot cho đánh giá cũ; chạy SAU lịch vì đọc booking đã có member_id.
      await ensureTrainerReviewsIntegrity(connection);
      console.info(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          code: "INDEXES_ENSURED",
        }),
      );
    } finally {
      await connection.close();
    }
    return;
  }
  if (process.argv[2] === "seed-access") {
    const config = readMongoConfiguration(process.env);
    const connection = mongoose.createConnection(config.mongoUri, {
      dbName: config.mongoDb,
      serverSelectionTimeoutMS: 10000,
      autoIndex: false,
      autoCreate: false,
    });
    try {
      await connection.asPromise();
      const catalog = new AccessCatalogService(
        connection.model("Role", RoleSchema),
        connection.model("Permission", PermissionSchema),
        connection.model("RolePermission", RolePermissionSchema),
      );
      await catalog.seed();
      console.info(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          code: "ACCESS_CATALOG_SEEDED",
        }),
      );
    } finally {
      await connection.close();
    }
    return;
  }
  if (process.argv[2] === "check-environment") {
    // EN-02-F01: verify indexes, write and abort a probe; never repair configuration.
    const config = readMongoConfiguration(process.env);
    const connection = mongoose.createConnection(config.mongoUri, {
      dbName: config.mongoDb,
      serverSelectionTimeoutMS: 10000,
      autoIndex: false,
      autoCreate: false,
    });
    try {
      await connection.asPromise();
      await new EnvironmentCheck(connection).assertReady();
      console.info(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          code: "ENVIRONMENT_READY",
        }),
      );
    } catch (error) {
      // In thẳng lý do (không qua mapError) để người chạy biết thiếu replica set hay thiếu index; thoát mã 1.
      console.error(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          code: "ENVIRONMENT_NOT_READY",
          message:
            error instanceof Error && error.message.startsWith("ENVIRONMENT_")
              ? error.message
              : "Không thể kiểm tra môi trường MongoDB",
        }),
      );
      process.exitCode = 1;
    } finally {
      await connection.close();
    }
    return;
  }
  if (process.argv[2] === "retry-notification") {
    // EN-03 bước 2 (spec mục 2): công cụ vận hành đưa job outbox DEAD về READY theo eventKey, giữ nguyên eventKey.
    // Lỗi 404 NOTIFICATION_OUTBOX_NOT_FOUND / 409 NOTIFICATION_OUTBOX_NOT_DEAD được in mã lỗi ở run().catch, thoát mã 1.
    const eventKey = process.argv[3];
    if (!eventKey)
      throw new ConfigurationError(
        "Usage: npm run retry-notification -- <eventKey>",
      );
    configuration();
    const { AppModule } = require("../dist/app.module");
    const {
      NotificationOutboxService,
    } = require("../dist/modules/notifications/notification-outbox.service");
    const app = await NestFactory.createApplicationContext(AppModule, {
      logger: false,
      abortOnError: false,
    });
    try {
      // App context không chạy worker (spec 1.2): lệnh chỉ đổi trạng thái job, việc gửi để worker của HTTP server làm.
      await app.get(NotificationOutboxService).retryDead(eventKey);
      console.info(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          code: "NOTIFICATION_RETRY_SCHEDULED",
          eventKey,
        }),
      );
    } finally {
      await app.close();
    }
    return;
  }
  if (process.argv[2] !== "seed-admin") throw new Error("UNKNOWN_COMMAND");
  // seed-admin khởi động cả AppModule nên vẫn kiểm toàn bộ cấu hình (JWT, SMTP...) như trước.
  configuration();
  const required = [
    "SEED_ADMIN_PHONE",
    "SEED_ADMIN_NAME",
    "SEED_ADMIN_PASSWORD",
  ];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length)
    throw new ConfigurationError(
      `Missing environment variables: ${missing.join(", ")}`,
    );
  const { AppModule } = require("../dist/app.module");
  const {
    SeedAdminService,
  } = require("../dist/modules/users/seed-admin.service");
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
    abortOnError: false,
  });
  try {
    const result = await app
      .get(SeedAdminService)
      .run({
        phone: process.env.SEED_ADMIN_PHONE,
        fullName: process.env.SEED_ADMIN_NAME,
        password: process.env.SEED_ADMIN_PASSWORD,
        email: process.env.SEED_ADMIN_EMAIL,
      });
    console.info(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        code: "ADMIN_SEED_COMPLETED",
        result,
      }),
    );
  } finally {
    await app.close();
  }
}

run().catch((error) => {
  const mapped = mapError(error);
  const en02 =
    error instanceof Error &&
    /^EN02_(DUPLICATE_DATA|INVALID_REVISION|INDEX_CONFLICT): [a-z_]+\/[a-z_]+$/.test(
      error.message,
    );
  // US-28-G01: dữ liệu lịch vi phạm → in mã SCHEDULE_DATA_INVALID kèm loại vi phạm và id để người vận hành đối chiếu.
  // US-65 bước 1: đánh giá cũ mồ côi hoặc không khớp booking → in REVIEW_DATA_INVALID kèm loại vi phạm và id.
  const dataInvalid =
    error instanceof Error &&
    /^(SCHEDULE|REVIEW|TRAINER|PUBLIC_SESSION|CATALOG)_DATA_INVALID: [a-z_]+\/([0-9a-f]{24}|retail)$/.test(
      error.message,
    );
  // Only report structured driver metadata. Driver messages can contain connection details.
  const indexFailure =
    indexStage &&
    mapped.code === "DATABASE_UNAVAILABLE" &&
    error instanceof Error
      ? {
          operation: "ensure-indexes",
          stage: indexStage,
          mongoError: error.constructor.name,
          mongoCode: Number.isInteger(error.code) ? error.code : undefined,
        }
      : {};
  console.error(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      requestId: randomUUID(),
      code:
        en02 || dataInvalid
          ? error.message.split(":")[0]
          : error instanceof ConfigurationError
            ? "CONFIGURATION_ERROR"
            : mapped.code,
      message:
        en02 || dataInvalid || error instanceof ConfigurationError
          ? error.message
          : mapped.message,
      ...indexFailure,
    }),
  );
  process.exitCode = 1;
});
