const { randomUUID } = require("node:crypto");
const { setTimeout: pause } = require("node:timers/promises");

const fixture = "uat-fill-v1";
const reason = "Dữ liệu UAT mô phỏng, không thu hoặc chi tiền thật";
const indexText = (index, width = 3) => String(index + 1).padStart(width, "0");
const phoneFor = (index) => `0912007${indexText(index)}`;
const dateAt = (date, time) => `${date}T${time}:00+07:00`;
const vietnamDate = (ms) =>
  new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
const names = ["Nguyễn", "Trần", "Lê", "Phạm", "Võ", "Đặng", "Bùi", "Đỗ"];
const givenNames = [
  "Minh Anh",
  "Thu Hà",
  "Quang Huy",
  "Bảo Ngọc",
  "Hoàng Nam",
  "Thanh Tú",
  "Gia Hân",
  "Nhật Minh",
  "Hải Yến",
  "Đức Phúc",
];
const subjects = ["YOGA", "ZUMBA", "FUNCTIONAL", "AEROBICS", "OTHER"];
const specialties = [
  "Yoga và Pilates",
  "Zumba",
  "Tập chức năng",
  "Aerobics",
  "Sức mạnh",
  "Thể lực",
];
const catalog = [
  [
    "Đồ uống",
    [
      "Nước suối",
      "Nước điện giải",
      "Nước dừa",
      "Trà chanh",
      "Cà phê lạnh",
      "Sữa cacao",
    ],
  ],
  [
    "Dinh dưỡng",
    [
      "Thanh yến mạch",
      "Thanh protein",
      "Bột đạm vani",
      "Bột đạm cacao",
      "Ngũ cốc",
      "Hạt hỗn hợp",
    ],
  ],
  [
    "Phụ kiện",
    ["Bình nước", "Khăn tập", "Dây nhảy", "Bình lắc", "Găng tay", "Đai lưng"],
  ],
  [
    "Dụng cụ",
    [
      "Thảm tập",
      "Dây kháng lực",
      "Bóng tập",
      "Con lăn",
      "Tạ tay",
      "Vòng Pilates",
    ],
  ],
  [
    "Trang phục",
    [
      "Áo tập",
      "Quần tập",
      "Tất thể thao",
      "Băng cổ tay",
      "Mũ thể thao",
      "Túi đựng đồ",
    ],
  ],
];

async function fillUat(env) {
  const { assertUat } = require("./uat.cjs");
  assertUat(env);
  if (
    env.UAT_DATA_CLASSIFICATION !== "DEMO_ONLY" ||
    env.UAT_FILL_SEED !== "ALLOW_DEMO_ONLY"
  ) {
    throw new Error("UAT_FILL_OPT_IN_REQUIRED");
  }

  const {
    PasswordService,
  } = require("../dist/common/security/password.service");
  const { normalizePhone } = require("../dist/common/utils/normalization");
  const adminPhone = normalizePhone(
    env.SAMPLE_ADMIN_PHONE || env.SEED_ADMIN_PHONE,
  );
  const adminPassword = env.SAMPLE_ADMIN_PASSWORD || env.SEED_ADMIN_PASSWORD;
  const samplePassword = env.UAT_FILL_PASSWORD;
  const passwords = new PasswordService();
  passwords.validate(adminPassword);
  passwords.validate(samplePassword);
  if (samplePassword === adminPassword)
    throw new Error("UAT_FILL_DISTINCT_PASSWORD_REQUIRED");

  const { NestFactory } = require("@nestjs/core");
  const { getConnectionToken } = require("@nestjs/mongoose");
  const { ObjectId } = require("mongodb");
  const { AppModule } = require("../dist/app.module");
  const { configureHttp } = require("../dist/common/http/configure-http");
  const app = await NestFactory.create(AppModule, {
    logger: false,
    abortOnError: false,
    bodyParser: false,
  });
  const owner = randomUUID();
  const sessions = new Map();
  let db,
    base,
    claimed = false,
    leaseUntil = 0;
  let stage = "startup";

  async function call(role, route, body, method = "POST", key) {
    const session = sessions.get(role);
    if (
      session &&
      route !== "/auth/login" &&
      route !== "/auth/logout" &&
      Date.now() >= session.refreshAfter
    ) {
      await login(role, session.phone, session.password);
    }
    const accessToken = sessions.get(role)?.accessToken;
    const response = await fetch(`${base}${route}`, {
      method,
      signal: AbortSignal.timeout(15000),
      headers: {
        Origin: env.FRONTEND_ORIGIN,
        "Content-Type": "application/json",
        ...(key ? { "Idempotency-Key": key } : {}),
        ...(accessToken && route !== "/auth/login"
          ? { Authorization: `Bearer ${accessToken}` }
          : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const error = new Error("UAT_FILL_API_FAILED");
      error.status = response.status;
      error.apiCode = /^[A-Z][A-Z_0-9]+$/.test(payload?.error?.code)
        ? payload.error.code
        : "HTTP_FAILED";
      throw error;
    }
    return payload;
  }

  const login = async (role, phone, password) => {
    const result = await call(role, "/auth/login", { phone, password });
    sessions.set(role, {
      phone,
      password,
      accessToken: result.accessToken,
      refreshAfter: Date.now() + 13 * 60000,
    });
    return result.user;
  };
  const find = (collection, id) =>
    db.collection(collection).findOne({ _id: new ObjectId(id) });
  const renewLease = async () => {
    if (leaseUntil - Date.now() > 45000) return;
    const now = new Date();
    const result = await db
      .collection("_uat_fixtures")
      .updateOne(
        { _id: fixture, owner, leaseUntil: { $gt: now } },
        { $set: { leaseUntil: new Date(+now + 90000) } },
      );
    if (!result.matchedCount) throw new Error("UAT_FILL_LEASE_LOST");
    leaseUntil = +now + 90000;
  };

  // Save the exact request and key before writing, so a retry can replay a committed API call.
  // Passwords are passed in memory only. Natural keys recover operations without API idempotency.
  async function write(
    label,
    route,
    body,
    { role = "admin", recover, password } = {},
  ) {
    stage = label;
    await renewLease();
    const steps = db.collection("_uat_fill_steps");
    const id = `${fixture}/${label}`;
    let step = await steps.findOne({ _id: id });
    if (step?.done) return step.result;
    const resultFromDb = step && recover ? await recover() : null;
    if (!step) {
      if (recover && (await recover()))
        throw new Error("UAT_FILL_RESERVED_DATA_EXISTS");
      step = {
        _id: id,
        key: randomUUID(),
        body: typeof body === "function" ? await body() : body,
      };
      await steps.insertOne(step);
    }
    let result = resultFromDb;
    for (let attempt = 0; !result; attempt++) {
      try {
        await renewLease();
        if (attempt && recover) {
          result = await recover();
          if (result) break;
        }
        result = await call(
          role,
          route,
          password ? { ...step.body, password } : step.body,
          "POST",
          step.key,
        );
        break;
      } catch (error) {
        if (attempt >= 4) throw error;
        if (error.apiCode === "QUOTE_EXPIRED" && typeof body === "function") {
          // Checkout checks the committed key before the quote. Expiry here means no order committed.
          step.body = await body();
          await steps.updateOne({ _id: id }, { $set: { body: step.body } });
        } else if (
          error.status === 503 ||
          error.name === "TimeoutError" ||
          error.cause?.code?.startsWith("UND_ERR_")
        ) {
          await pause(750 * (attempt + 1));
        } else {
          throw error;
        }
      }
    }
    await steps.updateOne(
      { _id: id },
      { $set: { done: true, result }, $unset: { body: "" } },
    );
    return result;
  }

  const byKey = (collection, field, value) => async () => {
    const row = await db.collection(collection).findOne({ [field]: value });
    return row && { id: String(row._id), version: row.version };
  };
  const pay = async (label, transactionId) =>
    write(
      label,
      `/transactions/${transactionId}/confirm-payment`,
      async () => ({
        method: "CASH",
        amount: (
          await find("transactions", transactionId)
        ).amount_due.toString(),
        evidenceNote: reason,
      }),
    );

  try {
    configureHttp(app);
    await app.init();
    const connection = app.get(getConnectionToken());
    const {
      EnvironmentCheck,
    } = require("../dist/infrastructure/environment/environment-check");
    await new EnvironmentCheck(connection).assertReady();
    db = connection.db;
    const fixtures = db.collection("_uat_fixtures");
    let marker = await fixtures.findOne({ _id: fixture });
    if (marker?.status === "COMPLETED") {
      console.info(
        JSON.stringify({ code: "UAT_FILL_UNCHANGED", stats: marker.stats }),
      );
      return;
    }
    await app.listen(0, "127.0.0.1");
    base = `http://127.0.0.1:${app.getHttpServer().address().port}/api`;
    stage = "admin-login";
    const admin = await login("admin", adminPhone, adminPassword);
    if (admin.roleCode !== "ADMIN") throw new Error("UAT_FILL_ADMIN_REQUIRED");
    const adminId = admin.id;
    if (marker && marker.adminId !== adminId)
      throw new Error("UAT_FILL_ORIGINAL_ADMIN_REQUIRED");
    const now = new Date();
    leaseUntil = +now + 90000;
    if (marker) {
      marker = await fixtures.findOneAndUpdate(
        { _id: fixture, status: "RUNNING", adminId, leaseUntil: { $lte: now } },
        { $set: { owner, leaseUntil: new Date(leaseUntil) } },
        { returnDocument: "after" },
      );
      if (!marker) throw new Error("UAT_FILL_ALREADY_RUNNING");
    } else {
      marker = {
        _id: fixture,
        status: "RUNNING",
        adminId,
        owner,
        leaseUntil: new Date(leaseUntil),
        startedAt: now,
      };
      await fixtures.insertOne(marker).catch((error) => {
        if (error.code === 11000) throw new Error("UAT_FILL_ALREADY_RUNNING");
        throw error;
      });
    }
    claimed = true;
    const date = (days) => vietnamDate(+marker.startedAt + days * 86400000);
    const stats = {
      accounts: 0,
      trainers: 0,
      members: 0,
      plans: 0,
      sales: 0,
      salesPaid: 0,
      salesCancelled: 0,
      renewals: 0,
      shifts: 0,
      classes: 0,
      bookings: 0,
      bookingsCancelled: 0,
      categories: 0,
      products: 0,
      receipts: 0,
      stockIssues: 0,
      stockAdjustments: 0,
      posOrders: 0,
      webOrders: 0,
      ordersCancelled: 0,
      ordersFulfilled: 0,
      returns: 0,
      refundsPaid: 0,
    };

    const account = async (label, roleCode, fullName, phone) => {
      const result = await write(
        label,
        "/users",
        { fullName, phone, roleCode },
        {
          recover: byKey("accounts", "phone", normalizePhone(phone)),
          password: samplePassword,
        },
      );
      stats.accounts++;
      return result;
    };
    for (let i = 0; i < 3; i++)
      await account(
        `staff-${i}`,
        "STAFF",
        `[UAT] Nhân viên ${i + 1}`,
        phoneFor(899 + i),
      );
    const trainers = [];
    for (const [i, specialty] of specialties.entries()) {
      const phone = phoneFor(909 + i),
        role = `trainer-${i}`;
      const user = await account(
        `${role}-account`,
        "TRAINER",
        `[UAT] PT ${givenNames[i]}`,
        phone,
      );
      const trainer = await write(
        role,
        "/trainers",
        { accountId: user.id, specialty, status: "ACTIVE" },
        { recover: byKey("trainers", "account_id", new ObjectId(user.id)) },
      );
      trainers.push({ ...trainer, role, phone, shifts: [] });
      stats.trainers++;
    }
    const plans = { GYM: [], PT: [] };
    for (const kind of Object.keys(plans))
      for (const [i, days] of [30, 45, 60, 90, 180, 365].entries()) {
        const code = `UAT1_${kind}_${days}`;
        const sessionsQuota = kind === "PT" ? (i + 1) * 4 : 0;
        const name =
          kind === "PT" ? `${sessionsQuota} buổi PT` : `Gym ${days} ngày`;
        const plan = await write(
          `plan-${kind}-${i}`,
          "/admin/plans",
          {
            code,
            name: `[UAT] ${name}`,
            kind,
            durationDays: days,
            sessionsQuota,
            price: String((i + 1) * (kind === "PT" ? 340000 : 150000)),
            benefits: reason,
          },
          { recover: byKey("plans", "code", code) },
        );
        plans[kind].push(plan);
        stats.plans++;
      }

    const members = [];
    for (let i = 0; i < 160; i++) {
      const role = `member-${i}`,
        phone = phoneFor(i);
      const fullName = `[UAT] ${names[i % names.length]} ${givenNames[Math.floor(i / names.length) % givenNames.length]} ${indexText(i)}`;
      const user =
        i < 20
          ? await account(`${role}-account`, "MEMBER", fullName, phone)
          : null;
      const member = await write(
        role,
        "/members",
        {
          phone,
          fullName,
          birthDate: `${1980 + (i % 27)}-06-15`,
          address: `Khu vực ${1 + (i % 12)}, TP.HCM`,
        },
        { recover: byKey("members", "phone", normalizePhone(phone)) },
      );
      if (user)
        await write(`${role}-link`, `/members/${member.id}/link`, {
          accountId: user.id,
          version: member.version,
          verificationMethod: "IN_PERSON_ACCOUNT",
          verificationNote: reason,
        });
      members.push({ ...member, phone, fullName, role });
      stats.members++;
      if (i >= 20 && i % 4 === 0) continue;
      for (const kind of i < 20 || i % 7 === 0 ? ["GYM", "PT"] : ["GYM"]) {
        const plan = plans[kind][i % plans[kind].length];
        const label = `${role}-sale-${kind}`;
        const sale = await write(label, "/service-sales", {
          memberId: member.id,
          planId: plan.id,
          planVersion: plan.version,
          startDate: date(i < 20 || i % 3 ? 0 : 14),
        });
        stats.sales++;
        if (i >= 20 && i % 13 === 0) {
          await write(
            `${label}-cancel`,
            `/service-sales/${sale.saleId}/cancel`,
            { version: sale.transactionVersion, reason },
          );
          stats.salesCancelled++;
        } else if (i < 20 || i % 9 !== 0) {
          await pay(`${label}-payment`, sale.transactionId);
          stats.salesPaid++;
          if (kind === "PT" && i < 8) {
            const membership = await db
              .collection("memberships")
              .findOne({ service_sale_id: new ObjectId(sale.saleId) });
            members[i].membershipId = String(membership._id);
          }
          if (kind === "GYM" && i < 20 && i % 3 === 0) {
            const renewal = await write(
              `${label}-renewal`,
              "/service-renewals",
              {
                memberId: member.id,
                previousSaleId: sale.saleId,
                planVersion: plan.version,
              },
            );
            stats.renewals++;
            stats.sales++;
            if (i % 2) {
              await pay(`${label}-renewal-payment`, renewal.transactionId);
              stats.salesPaid++;
            }
          }
        }
      }
    }

    for (const [i, trainer] of trainers.entries()) {
      stage = `${trainer.role}-login`;
      await login(trainer.role, trainer.phone, samplePassword);
      for (let day = 1; day <= 21; day++) {
        const label = `shift-${i}-${day}`;
        const shift = await write(
          label,
          "/me/work-shifts",
          {
            startAt: dateAt(date(day), "08:00"),
            endAt: dateAt(date(day), "12:00"),
            location: `[UAT] Khu PT ${i + 1}`,
          },
          { role: trainer.role },
        );
        if (day % 7) {
          await write(
            `${label}-confirm`,
            `/me/work-shifts/${shift.id}/confirm`,
            { version: shift.version },
            { role: trainer.role },
          );
          trainer.shifts.push({ id: shift.id, day });
        }
        stats.shifts++;
      }
    }
    for (let day = 1; day <= 21; day++)
      for (let slot = 0; slot < 2; slot++) {
        const subjectCode = subjects[(day + slot) % subjects.length];
        const label = `class-${day}-${slot}`;
        const session = await write(label, "/admin/public-sessions", {
          title: `[UAT] ${subjectCode} ${slot ? "buổi tối" : "buổi chiều"}`,
          trainerId: trainers[(day + slot) % trainers.length].id,
          subjectCode,
          location: `[UAT] Studio ${slot + 1}`,
          startAt: dateAt(date(day), slot ? "19:00" : "17:00"),
          endAt: dateAt(date(day), slot ? "20:00" : "18:00"),
        });
        if (day % 8)
          await write(
            `${label}-publish`,
            `/admin/public-sessions/${session.id}/publish`,
            { version: session.version },
          );
        stats.classes++;
      }
    for (const [i, member] of members.slice(0, 8).entries()) {
      stage = `${member.role}-login`;
      await login(member.role, member.phone, samplePassword);
      const trainer = trainers[i % trainers.length];
      for (const [j, shift] of trainer.shifts
        .slice(2 * i, 2 * i + 2)
        .entries()) {
        const label = `booking-${i}-${shift.day}`;
        const booking = await write(
          label,
          "/me/pt-bookings",
          {
            membershipId: member.membershipId,
            trainerId: trainer.id,
            shiftId: shift.id,
            startAt: dateAt(date(shift.day), "09:00"),
          },
          { role: member.role },
        );
        stats.bookings++;
        if (i % 2 && j === 1) {
          await write(`${label}-cancel`, `/pt-bookings/${booking.id}/cancel`, {
            version: booking.version,
            reason,
          });
          stats.bookingsCancelled++;
        }
      }
    }

    const products = [];
    for (const [i, [group, items]] of catalog.entries()) {
      const name = `[UAT] ${group}`;
      const category = await write(
        `category-${i}`,
        "/admin/categories",
        { name, status: "ACTIVE" },
        { recover: byKey("categories", "name", name) },
      );
      stats.categories++;
      const receiptItems = [];
      for (const [j, productName] of items.entries()) {
        const sku = `UAT1_${i + 1}_${j + 1}`;
        const price = (i + 1) * (j + 2) * 5000;
        const product = await write(
          `product-${i}-${j}`,
          "/admin/products",
          {
            categoryId: category.id,
            sku,
            name: `[UAT] ${productName}`,
            price: String(price),
            description: reason,
            status: "ACTIVE",
          },
          { recover: byKey("products", "sku", sku) },
        );
        products.push(product.id);
        receiptItems.push({
          productId: product.id,
          quantity: 32 + 2 * j,
          unitCost: String(price * 0.6),
        });
        stats.products++;
      }
      for (let j = 0; j < 3; j++) {
        const label = `receipt-${i}-${j}`;
        const receipt = await write(label, "/stock-receipts", {
          reason,
          sourceReference: `UAT1-PN-${i + 1}-${j + 1}`,
          items: receiptItems,
        });
        if (j < 2)
          await write(`${label}-post`, `/stock-receipts/${receipt.id}/post`, {
            version: receipt.version,
          });
        stats.receipts++;
      }
      for (let j = 0; j < 2; j++) {
        const label = `stock-issue-${i}-${j}`;
        const issue = await write(label, "/stock-issues", {
          reason,
          sourceReference: `UAT1-PX-${i + 1}-${j + 1}`,
          items: receiptItems
            .slice(j * 3, j * 3 + 3)
            .map((item) => ({ ...item, quantity: 3 + j })),
        });
        if (!j)
          await write(`${label}-post`, `/stock-issues/${issue.id}/post`, {
            version: issue.version,
          });
        stats.stockIssues++;
      }
      const label = `stock-adjustment-${i}`;
      const adjustment = await write(label, "/stock-adjustments", async () => {
        const items = [];
        for (const [j, { productId, unitCost }] of receiptItems
          .slice(0, 2)
          .entries()) {
          const inventory = await call(
            "admin",
            `/inventory/${productId}`,
            undefined,
            "GET",
          );
          items.push({
            productId,
            unitCost,
            countedQuantity: inventory.onHand + (j ? 2 : -2),
            expectedInventoryVersion: inventory.version,
          });
        }
        return { reason, sourceReference: `UAT1-PDK-${i + 1}`, items };
      });
      if (i % 2 === 0)
        await write(
          `${label}-post`,
          `/stock-adjustments/${adjustment.id}/post`,
          { version: adjustment.version },
        );
      stats.stockAdjustments++;
    }

    const getOrder = (id) => call("admin", `/orders/${id}`, undefined, "GET");
    for (let i = 0; i < 90; i++) {
      const label = `pos-${i}`;
      const items = [
        { productId: products[i % products.length], quantity: 2 },
        { productId: products[(i + 11) % products.length], quantity: 1 },
      ];
      const intent = {
        ...(i % 4
          ? { memberId: members[i].id }
          : { buyerName: "[UAT] Khách tại quầy" }),
        preferredPaymentMethod: "CASH",
        items,
      };
      const order = await write(label, "/pos/orders", async () => ({
        ...intent,
        quoteToken: (await call("admin", "/pos/orders/preview", intent))
          .quoteToken,
      }));
      stats.posOrders++;
      if (i % 10 === 0) {
        await write(
          `${label}-cancel`,
          `/orders/${order.id}/cancel`,
          async () => ({ version: (await getOrder(order.id)).version, reason }),
        );
        stats.ordersCancelled++;
        continue;
      }
      if (i % 10 === 1) continue;
      await pay(`${label}-payment`, order.transactionId);
      if (i % 10 === 2) continue;
      await write(
        `${label}-fulfill`,
        `/pos/orders/${order.id}/fulfill`,
        async () => ({ version: (await getOrder(order.id)).version }),
      );
      stats.ordersFulfilled++;
      if (i % 4 !== 0) continue;
      const returned = await write(
        `${label}-return`,
        `/orders/${order.id}/returns`,
        async () => {
          const detail = await getOrder(order.id);
          return {
            version: detail.version,
            reason,
            items: [
              {
                orderItemId: detail.items[0].id,
                quantity: 1,
                restockable: i % 8 === 0,
                conditionNote: reason,
              },
            ],
          };
        },
      );
      stats.returns++;
      if (i % 8 !== 0) continue;
      await write(
        `${label}-refund`,
        `/refunds/${returned.refundId}/confirm`,
        async () => ({
          version: 0,
          method: "CASH",
          amount: returned.amount,
          paidOutAt: new Date().toISOString(),
          cashVoucherReference: `UAT1-PC-${i + 1}`,
          evidenceNote: reason,
        }),
      );
      stats.refundsPaid++;
    }

    for (const [i, member] of members.slice(0, 8).entries())
      for (let j = 0; j < 3; j++) {
        const label = `web-${i}-${j}`;
        const { role } = member;
        const cart = await write(
          `${label}-cart`,
          "/me/cart/items",
          async () => ({
            version: (await call(role, "/me/cart", undefined, "GET")).version,
            productId: products[(i * 3 + j) % products.length],
            quantity: j + 1,
          }),
          { role },
        );
        const order = await write(
          label,
          "/me/orders",
          async () => ({
            cartVersion: cart.version,
            quoteToken: (
              await call(role, "/me/orders/preview", {
                cartVersion: cart.version,
              })
            ).quoteToken,
            recipientName: member.fullName,
            recipientPhone: member.phone,
            preferredPaymentMethod: "CASH",
          }),
          { role },
        );
        stats.webOrders++;
        if (j === 0 && i % 2 === 0) {
          await write(
            `${label}-cancel`,
            `/orders/${order.id}/cancel`,
            async () => ({
              version: (await getOrder(order.id)).version,
              reason,
            }),
          );
          stats.ordersCancelled++;
        }
        if (j === 1) {
          await write(
            `${label}-prepare`,
            `/orders/${order.id}/prepare`,
            async () => ({ version: (await getOrder(order.id)).version }),
          );
          if (i % 2 === 0) {
            await pay(`${label}-payment`, order.transactionId);
            await write(
              `${label}-fulfill`,
              `/orders/${order.id}/fulfill`,
              async () => ({ version: (await getOrder(order.id)).version }),
            );
            stats.ordersFulfilled++;
          }
        }
      }

    await renewLease();
    await fixtures.updateOne(
      { _id: fixture, owner },
      { $set: { status: "COMPLETED", stats, completedAt: new Date() } },
    );
    console.info(JSON.stringify({ code: "UAT_FILL_SEEDED", stats }));
  } catch (error) {
    console.error(
      JSON.stringify({
        code: "UAT_FILL_STOPPED",
        stage,
        status: error.status,
        apiCode: error.apiCode,
      }),
    );
    throw error;
  } finally {
    try {
      if (claimed)
        await db
          .collection("_uat_fixtures")
          .updateOne(
            { _id: fixture, owner },
            { $set: { leaseUntil: new Date(0) }, $unset: { owner: "" } },
          );
      await Promise.all(
        [...sessions.keys()].map((role) =>
          call(role, "/auth/logout", {}).catch(() => undefined),
        ),
      );
    } finally {
      await app.close();
    }
  }
}

module.exports = { fillUat };
