// Tầng kiểm thử backend (Jest, MongoDB thật chạy trong bộ nhớ dạng replica set, SMTP sandbox): US-01 bước 2.
// Endpoint POST /api/auth/register/request-code: TC02–06, TC08, TC10, TC12, TC14, TC18, TC19 (TC20 ở 2 file riêng).
import "reflect-metadata";
import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { getConnectionToken } from "@nestjs/mongoose";
import { NextFunction, Request, Response } from "express";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { Connection } from "mongoose";
import { createHash, createHmac, randomBytes } from "node:crypto";
import request from "supertest";
import { configureHttp } from "../src/common/http/configure-http";
import { PasswordService } from "../src/common/security/password.service";
import { PasswordResetMailer } from "../src/modules/auth/password-reset-mailer.service";
import { RegistrationLimiter } from "../src/modules/auth/registration.guard";
import { UsersRepository } from "../src/modules/users/users.repository";
import { extractOtp, SandboxMail, SmtpSandbox } from "./helpers/smtp-sandbox";

const origin = "http://localhost:5173";
const databaseName = "gym_management_test_us01_request_code";
const url = "/api/auth/register/request-code";
const pepper = randomBytes(32).toString("base64url");
// Dữ liệu hợp lệ của bước 1 (F03: chưa gửi password).
const input = {
  fullName: "Nguyễn Văn A",
  phone: "0901234567",
  email: "khach.us01@example.com",
};
const normalizedPhone = "+84901234567";

describe("US-01 đăng ký có OTP – bước 2: gửi mã (request-code)", () => {
  let mongo: MongoMemoryReplSet;
  let app: INestApplication;
  let connection: Connection;
  const smtp = new SmtpSandbox();
  const savedEnv = { ...process.env };
  // Mọi dòng log ghi qua console trong lúc chạy test, để kiểm tra không lộ OTP/email.
  let logs: string[] = [];
  // TC19: middleware đánh dấu khi phản hồi HTTP của request-code đã ghi xong.
  let responseFinished = false;

  beforeAll(async () => {
    await smtp.start();
    // F05 dùng transaction, mà MongoDB chỉ cho transaction khi chạy replica set, nên test dựng replica set 1 node.
    mongo = await MongoMemoryReplSet.create({
      binary: { version: "8.0.17" },
      replSet: { count: 1, storageEngine: "wiredTiger", dbName: databaseName },
    });
    Object.assign(process.env, {
      NODE_ENV: "test",
      PORT: "3000",
      FRONTEND_ORIGIN: origin,
      MONGODB_URI: mongo.getUri(),
      MONGODB_DB: databaseName,
      JWT_ACCESS_SECRET: randomBytes(32).toString("base64url"),
      RESET_OTP_PEPPER: pepper,
      ...smtp.env(),
    });
    const { AppModule } = await import("../src/app.module");
    app = await NestFactory.create(AppModule, {
      logger: false,
      abortOnError: false,
      bodyParser: false,
    });
    configureHttp(app);
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.path === url) {
        responseFinished = false;
        res.once("finish", () => {
          responseFinished = true;
        });
      }
      next();
    });
    await app.init();
    connection = app.get<Connection>(getConnectionToken());
  }, 600000);

  beforeEach(async () => {
    if (!smtp.running) await smtp.start();
    smtp.mode = "accept";
    smtp.clear();
    logs = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      jest.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logs.push(args.map(String).join(" "));
      });
    }
    // Giới hạn 5 request/IP/60 giây giữ trong bộ nhớ: mỗi test dùng một bộ đếm mới để các test không ảnh hưởng nhau.
    const limiter = new RegistrationLimiter();
    jest
      .spyOn(app.get(RegistrationLimiter), "consume")
      .mockImplementation(limiter.consume.bind(limiter));
    const collections = await connection.db!.collections();
    await Promise.all(
      collections.map((collection) => collection.deleteMany({})),
    );
    await app.get(UsersRepository).ensureRole("MEMBER", "Hội viên");
  });

  afterEach(async () => {
    // Thư được gửi SAU phản hồi 202, nên có thể đến trễ sau khi test kết thúc và lọt vào hộp thư của test sau.
    // Chờ hộp thư nhận đủ thư của mọi mã đã tạo (kể cả thư bị từ chối) rồi mới sang test sau.
    if (smtp.running)
      await waitForAllMails(
        await connection.collection("registration_codes").countDocuments(),
      );
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.stop();
    await smtp.stop();
    process.env = savedEnv;
  });

  // ---------- Hàm hỗ trợ ----------

  // Chờ tới khi hộp thư sandbox nhận đủ `count` thư (nhận hoặc từ chối), tối đa 10 giây (đủ cho SMTP chậm 3 giây).
  async function waitForAllMails(count: number) {
    const deadline = Date.now() + 10000;
    while (
      smtp.messages.length + smtp.rejected.length < count &&
      Date.now() < deadline
    )
      await wait(50);
  }

  function requestCode(body: unknown = input) {
    return request(app.getHttpServer())
      .post(url)
      .set("Origin", origin)
      .send(body as object);
  }

  function readCodes() {
    return connection
      .collection("registration_codes")
      .find()
      .sort({ created_at: 1 })
      .toArray();
  }

  // Tạo account có sẵn (mặc định STAFF bị LOCKED) để thử trùng định danh (F02).
  async function createAccount(options: {
    phone: string;
    email?: string;
    locked?: boolean;
    role?: "STAFF" | "MEMBER";
  }) {
    const users = app.get(UsersRepository);
    const role = await users.ensureRole(
      options.role ?? "STAFF",
      options.role ?? "STAFF",
    );
    const account = await users.createAccount({
      roleId: role.id.toHexString(),
      fullName: "Private Staff",
      phone: options.phone,
      email: options.email,
      passwordHash: await app.get(PasswordService).hash("MậtKhẩuNhânViên-123"),
    });
    if (options.locked ?? true)
      await connection
        .collection("accounts")
        .updateOne({ _id: account._id }, { $set: { status: "LOCKED" } });
    return account._id;
  }

  // Lùi mọi mốc thời gian trong DB để giả lập đã qua `seconds` giây (không phải chờ thật).
  async function pretendSecondsPassed(seconds: number) {
    const fieldsByCollection: Record<string, string[]> = {
      registration_codes: [
        "created_at",
        "expires_at",
        "used_at",
        "invalidated_at",
      ],
      auth_rate_limits: ["window_start", "expires_at"],
    };
    for (const [name, fields] of Object.entries(fieldsByCollection)) {
      const collection = connection.collection(name);
      for (const document of await collection.find().toArray()) {
        const shifted: Record<string, Date> = {};
        for (const field of fields) {
          const value = document[field];
          if (value instanceof Date)
            shifted[field] = new Date(value.getTime() - seconds * 1000);
        }
        if (Object.keys(shifted).length > 0)
          await collection.updateOne({ _id: document._id }, { $set: shifted });
      }
    }
  }

  function wait(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // Đọc OTP trong thư; test hỏng ngay nếu thư không có đúng một mã 6 chữ số.
  function otpOf(mail: SandboxMail): string {
    const otp = extractOtp(mail);
    expect(otp).toMatch(/^\d{6}$/);
    return otp!;
  }

  // F03: challenge_hash = SHA-256(challenge), token_hash = HMAC-SHA256(pepper, "register|" + challenge + "|" + otp), hex chữ thường.
  function challengeHash(challenge: string) {
    return createHash("sha256").update(challenge).digest("hex");
  }
  function tokenHash(challenge: string, otp: string) {
    return createHmac("sha256", pepper)
      .update(`register|${challenge}|${otp}`)
      .digest("hex");
  }

  // Log không được chứa bí mật hay dữ liệu nhận diện người đăng ký.
  function expectLogsSafe(secrets: string[]) {
    const all = logs.join("\n");
    for (const secret of [...secrets, pepper, smtp.pass])
      expect(all).not.toContain(secret);
  }

  // Không có mã nào được tạo và không có thư nào được gửi (dùng cho mọi ca bị từ chối).
  async function expectNothingSent() {
    expect(await readCodes()).toHaveLength(0);
    await wait(500);
    expect(smtp.messages).toHaveLength(0);
    expect(smtp.rejected).toHaveLength(0);
  }

  function expectValidationError(response: request.Response, field?: string) {
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    if (field)
      expect(JSON.stringify(response.body.error.details ?? [])).toContain(
        field,
      );
  }

  // ---------- US-01-TC02: email bắt buộc ----------

  describe("US-01-TC02: thiếu email, email rỗng hoặc sai định dạng bị 400, không tạo mã", () => {
    const cases: { name: string; body: object }[] = [
      {
        name: "thiếu email",
        body: { fullName: input.fullName, phone: input.phone },
      },
      { name: "email rỗng", body: { ...input, email: "" } },
      { name: "email chỉ có khoảng trắng", body: { ...input, email: "   " } },
      {
        name: "email sai định dạng",
        body: { ...input, email: "khong-phai-email" },
      },
    ];

    it.each(cases)("US-01-TC02: $name", async ({ body }) => {
      const response = await requestCode(body);

      expectValidationError(response, "email");
      await expectNothingSent();
    });
  });

  // ---------- US-01-TC03: field sai/thiếu, body không phải JSON object ----------

  describe("US-01-TC03: field sai hoặc thiếu bị 400 VALIDATION_ERROR, không ghi", () => {
    const cases: { name: string; patch: object }[] = [
      { name: "fullName rỗng", patch: { fullName: "" } },
      { name: "fullName 1 ký tự", patch: { fullName: "A" } },
      { name: "fullName 121 ký tự", patch: { fullName: "A".repeat(121) } },
      { name: "fullName không phải chuỗi", patch: { fullName: 123 } },
      { name: "phone là số", patch: { phone: 901234567 } },
      { name: "phone sai định dạng", patch: { phone: "(0901234567" } },
      { name: "phone quá dài", patch: { phone: "0".repeat(33) } },
      { name: "email null", patch: { email: null } },
      { name: "email là số", patch: { email: 123 } },
      {
        name: "email dài hơn 190 ký tự",
        patch: { email: `${"a".repeat(180)}@example.com` },
      },
    ];

    it.each(cases)("US-01-TC03: $name", async ({ patch }) => {
      const response = await requestCode({ ...input, ...patch });

      expectValidationError(response);
      await expectNothingSent();
    });

    it.each(["fullName", "phone"] as const)(
      "US-01-TC03: thiếu %s",
      async (field) => {
        const body: Record<string, unknown> = { ...input };
        delete body[field];

        const response = await requestCode(body);

        expectValidationError(response, field);
        await expectNothingSent();
      },
    );
  });

  describe("US-01-TC03: body không phải JSON object bị 400, không ghi", () => {
    it("US-01-TC03: body rỗng {}", async () => {
      expect((await requestCode({})).status).toBe(400);
      await expectNothingSent();
    });

    it("US-01-TC03: body là mảng", async () => {
      expect((await requestCode([input])).status).toBe(400);
      await expectNothingSent();
    });

    it("US-01-TC03: body là văn bản thường", async () => {
      await request(app.getHttpServer())
        .post(url)
        .set("Origin", origin)
        .type("text")
        .send("not JSON")
        .expect(400);
      await expectNothingSent();
    });

    it("US-01-TC03: body JSON hỏng", async () => {
      await request(app.getHttpServer())
        .post(url)
        .set("Origin", origin)
        .type("json")
        .send("{")
        .expect(400);
      await expectNothingSent();
    });
  });

  // ---------- US-01-TC04: field cấm ----------

  describe("US-01-TC04: gửi field cấm bị 400, không ghi", () => {
    const cases: [string, unknown][] = [
      ["roleCode", "ADMIN"],
      ["status", "ACTIVE"],
      ["id", "6b277b5e9011cc1fba89c967"],
      ["account_id", "6b277b5e9011cc1fba89c967"],
      ["version", 1],
      ["confirmPassword", "MậtKhẩuUS-01-123"],
    ];

    it.each(cases)("US-01-TC04: field %s", async (field, value) => {
      const response = await requestCode({ ...input, [field]: value });

      expect(response.status).toBe(400);
      await expectNothingSent();
    });
  });

  // ---------- US-01-TC05: chuẩn hóa ----------

  it("US-01-TC05: email chữ hoa có khoảng trắng được lưu dạng chữ thường, bỏ khoảng trắng; thư gửi tới email đã chuẩn hóa", async () => {
    await requestCode({ ...input, email: "  KHACH.US01@EXAMPLE.COM  " }).expect(
      202,
    );

    const [code] = await readCodes();
    expect(code.email).toBe("khach.us01@example.com");
    const [mail] = await smtp.waitForMessages(1);
    expect(mail.envelopeTo).toEqual(["khach.us01@example.com"]);
  });

  it.each(["0901234567", "+84901234567", "+84 901 234 567"])(
    "US-01-TC05: phone %s được lưu dạng chuẩn +84",
    async (phone) => {
      await requestCode({ ...input, phone }).expect(202);

      const [code] = await readCodes();
      expect(code.phone).toBe(normalizedPhone);
    },
  );

  it("US-01-TC05: fullName Unicode đúng 120 ký tự (biên trên) được nhận", async () => {
    await requestCode({ ...input, fullName: "😀".repeat(120) }).expect(202);

    expect(await readCodes()).toHaveLength(1);
  });

  it("US-01-TC05: fullName Unicode 121 ký tự (quá biên) bị 400", async () => {
    expectValidationError(
      await requestCode({ ...input, fullName: "😀".repeat(121) }),
    );
    await expectNothingSent();
  });

  // ---------- US-01-TC06: trùng định danh với account có sẵn ----------

  it("US-01-TC06: phone tương đương phone của account STAFF bị LOCKED bị 409 REGISTRATION_CONFLICT, không lộ dữ liệu", async () => {
    await createAccount({ phone: input.phone, email: "staff@example.com" });

    const response = await requestCode({ ...input, phone: "+84 901 234 567" });

    expect(response.status).toBe(409);
    expect(response.body.error).toEqual({
      code: "REGISTRATION_CONFLICT",
      message: expect.any(String),
    });
    expect(JSON.stringify(response.body)).not.toMatch(
      /LOCKED|STAFF|Private Staff|staff@example.com/,
    );
    await expectNothingSent();
  });

  it("US-01-TC06: email (khác hoa thường, có khoảng trắng) của account STAFF bị LOCKED bị 409 REGISTRATION_CONFLICT", async () => {
    await createAccount({ phone: "0907654321", email: "staff@example.com" });

    const response = await requestCode({
      ...input,
      email: " STAFF@EXAMPLE.COM ",
    });

    expect(response.status).toBe(409);
    expect(response.body.error).toEqual({
      code: "REGISTRATION_CONFLICT",
      message: expect.any(String),
    });
    expect(JSON.stringify(response.body)).not.toMatch(
      /LOCKED|STAFF|Private Staff|0907654321/,
    );
    await expectNothingSent();
  });

  it("US-01-TC06: phone của account MEMBER ACTIVE cũng bị 409 REGISTRATION_CONFLICT", async () => {
    await createAccount({ phone: input.phone, role: "MEMBER", locked: false });

    const response = await requestCode();

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("REGISTRATION_CONFLICT");
    await expectNothingSent();
  });

  it("US-01-TC06: trùng phone và trùng email nhận cùng một thông báo (không nói trùng trường nào)", async () => {
    await createAccount({ phone: input.phone, email: "staff@example.com" });

    const byPhone = await requestCode({ ...input, email: "khac@example.com" });
    const byEmail = await requestCode({
      ...input,
      phone: "0907654321",
      email: "staff@example.com",
    });

    expect(byPhone.status).toBe(409);
    expect(byEmail.status).toBe(409);
    expect(byEmail.body.error).toEqual(byPhone.body.error);
  });

  // ---------- US-01-TC08: hồ sơ hội viên ngoại tuyến ----------

  it.each([undefined, null])(
    "US-01-TC08: phone có hồ sơ chưa liên kết (account_id=%s) bị 409 REGISTRATION_NEEDS_HELP, hồ sơ không đổi",
    async (accountId) => {
      const member = {
        phone: normalizedPhone,
        full_name: "Private Member",
        member_code: "PRIVATE",
        ...(accountId === undefined ? {} : { account_id: accountId }),
      };
      const { insertedId } = await connection
        .collection("members")
        .insertOne(member);
      const before = await connection
        .collection("members")
        .findOne({ _id: insertedId });

      const response = await requestCode();

      expect(response.status).toBe(409);
      expect(response.body.error).toEqual({
        code: "REGISTRATION_NEEDS_HELP",
        message: expect.stringContaining("quầy"),
      });
      expect(JSON.stringify(response.body)).not.toMatch(
        /Private Member|PRIVATE|memberId|account_id/,
      );
      expect(
        await connection.collection("members").findOne({ _id: insertedId }),
      ).toEqual(before);
      expect(await connection.collection("accounts").countDocuments()).toBe(0);
      await expectNothingSent();
    },
  );

  // Spec 1.1c: members.phone unique nên phone đã có hồ sơ (kể cả đã liên kết account khác) thì phải ra quầy.
  it("US-01-TC08: phone có hồ sơ đã liên kết account khác → 409 REGISTRATION_NEEDS_HELP, hồ sơ không đổi, không tạo mã", async () => {
    const otherAccountId = await createAccount({ phone: "0912345678" });
    const { insertedId } = await connection
      .collection("members")
      .insertOne({ phone: normalizedPhone, account_id: otherAccountId });
    const before = await connection
      .collection("members")
      .findOne({ _id: insertedId });

    const response = await requestCode();

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("REGISTRATION_NEEDS_HELP");
    expect(JSON.stringify(response.body)).not.toMatch(/account_id|memberId/);
    expect(
      await connection.collection("members").findOne({ _id: insertedId }),
    ).toEqual(before);
    await expectNothingSent();
  });

  it("US-01-TC08: hồ sơ chưa liên kết nhưng khác phone không chặn gửi mã, hồ sơ không đổi", async () => {
    const { insertedId } = await connection
      .collection("members")
      .insertOne({ phone: "+84907654321" });
    const before = await connection
      .collection("members")
      .findOne({ _id: insertedId });

    await requestCode().expect(202);

    expect(await readCodes()).toHaveLength(1);
    expect(
      await connection.collection("members").findOne({ _id: insertedId }),
    ).toEqual(before);
  });

  // ---------- US-01-TC10: thiếu role MEMBER ----------

  it("US-01-TC10: thiếu role MEMBER bị 409 ROLE_NOT_CONFIGURED, không tự seed role, không tạo mã", async () => {
    await connection.collection("roles").deleteMany({});

    const response = await requestCode();

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("ROLE_NOT_CONFIGURED");
    expect(await connection.collection("roles").countDocuments()).toBe(0);
    await expectNothingSent();
  });

  // ---------- US-01-TC12: giới hạn 5 request/IP/60 giây ----------

  it("US-01-TC12: request thứ 6 từ cùng IP trong 60 giây bị 429 có Retry-After, header X-Forwarded-For giả không lách được", async () => {
    // Mỗi request dùng phone/email khác để không chạm cooldown theo email.
    for (let index = 0; index < 5; index++) {
      await requestCode({
        ...input,
        phone: `090123450${index}`,
        email: `khach${index}@example.com`,
      }).expect(202);
    }

    const response = await requestCode({
      ...input,
      phone: "0901234599",
      email: "khach9@example.com",
    }).set("X-Forwarded-For", "192.0.2.3");

    expect(response.status).toBe(429);
    expect(response.body.error.code).toBe("TOO_MANY_REQUESTS");
    const retryAfter = Number(response.headers["retry-after"]);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(await readCodes()).toHaveLength(5);
  });

  // ---------- US-01-TC14: chỉ lưu hash, log không lộ bí mật ----------

  it("US-01-TC14: trả 202 {challenge, expiresInSeconds: 600}", async () => {
    const response = await requestCode();

    expect(response.status).toBe(202);
    expect(Object.keys(response.body).sort()).toEqual([
      "challenge",
      "expiresInSeconds",
    ]);
    expect(response.body.challenge).toEqual(expect.any(String));
    expect(response.body.challenge.length).toBeGreaterThan(0);
    expect(response.body.expiresInSeconds).toBe(600);
  });

  // Spec 1.1b: phản hồi 202 chứa challenge nên không được lưu cache.
  it("US-01-TC14: phản hồi 202 có Cache-Control: no-store", async () => {
    const response = await requestCode().expect(202);

    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it('US-01-TC14: bản ghi lưu challenge_hash = SHA-256(challenge), token_hash = HMAC(pepper, "register|challenge|otp"), không lưu OTP/challenge thô', async () => {
    const response = await requestCode().expect(202);
    const otp = otpOf((await smtp.waitForMessages(1))[0]);

    const codes = await readCodes();
    expect(codes).toHaveLength(1);
    const [code] = codes;
    expect(code.challenge_hash).toBe(challengeHash(response.body.challenge));
    expect(code.token_hash).toBe(tokenHash(response.body.challenge, otp));
    // So từng giá trị bằng nhau (không tìm chuỗi con) để không nhầm với phone/hash có chứa cùng dãy số.
    const values = Object.values(code).map(String);
    expect(values).not.toContain(otp);
    expect(values).not.toContain(response.body.challenge);
  });

  it("US-01-TC14: mã mới có attempts 0, hạn đúng 10 phút, chưa dùng, chưa bị vô hiệu", async () => {
    await requestCode().expect(202);

    const [code] = await readCodes();
    expect(code.attempts).toBe(0);
    expect(code.expires_at.getTime() - code.created_at.getTime()).toBe(
      10 * 60 * 1000,
    );
    expect(code.used_at).toBeUndefined();
    expect(code.invalidated_at).toBeUndefined();
  });

  it("US-01-TC14: gửi mã không tạo account hay hồ sơ hội viên", async () => {
    await requestCode().expect(202);

    expect(await connection.collection("accounts").countDocuments()).toBe(0);
    expect(await connection.collection("members").countDocuments()).toBe(0);
  });

  it("US-01-TC14: thư gửi đúng email đăng ký, có mã 6 chữ số khớp token_hash", async () => {
    const response = await requestCode().expect(202);

    const [mail] = await smtp.waitForMessages(1);
    await wait(500);
    expect(smtp.messages).toHaveLength(1);
    expect(mail.envelopeTo).toEqual([input.email]);
    const [code] = await readCodes();
    expect(code.token_hash).toBe(
      tokenHash(response.body.challenge, otpOf(mail)),
    );
  });

  it("US-01-TC14: log trong lúc gửi mã và gửi thư không chứa OTP, challenge, email, pepper hay SMTP_PASS", async () => {
    const response = await requestCode().expect(202);
    const otp = otpOf((await smtp.waitForMessages(1))[0]);
    await wait(500);

    expectLogsSafe([otp, response.body.challenge, input.email]);
  });

  // ---------- US-01-TC18: gửi lại mã, cooldown, giới hạn theo email ----------

  it("US-01-TC18: gửi lại sau 60 giây tạo challenge mới, mã cũ chưa dùng bị vô hiệu hóa", async () => {
    const first = await requestCode().expect(202);
    await pretendSecondsPassed(61);

    const second = await requestCode().expect(202);

    expect(second.body.challenge).not.toBe(first.body.challenge);
    const codes = await readCodes();
    expect(codes).toHaveLength(2);
    const old = codes.find(
      (code) => code.challenge_hash === challengeHash(first.body.challenge),
    )!;
    const fresh = codes.find(
      (code) => code.challenge_hash === challengeHash(second.body.challenge),
    )!;
    expect(old.invalidated_at).toBeInstanceOf(Date);
    expect(fresh.invalidated_at).toBeUndefined();
    expect(fresh.used_at).toBeUndefined();
  });

  it("US-01-TC18: thư gửi lại có mã mới, khớp challenge mới, khác mã cũ", async () => {
    await requestCode().expect(202);
    const firstOtp = otpOf((await smtp.waitForMessages(1))[0]);
    await pretendSecondsPassed(61);

    const second = await requestCode().expect(202);

    const mails = await smtp.waitForMessages(2);
    const secondOtp = otpOf(mails[1]);
    const fresh = (await readCodes()).find(
      (code) => code.challenge_hash === challengeHash(second.body.challenge),
    )!;
    expect(fresh.token_hash).toBe(tokenHash(second.body.challenge, secondOtp));
    // Hai mã ngẫu nhiên có thể trùng (xác suất 1/1.000.000), nên chỉ so hash: mã cũ không khớp challenge mới trừ khi trùng thật.
    if (firstOtp !== secondOtp)
      expect(fresh.token_hash).not.toBe(
        tokenHash(second.body.challenge, firstOtp),
      );
  });

  it("US-01-TC18: gửi lại cùng email trong 60 giây bị 429 có Retry-After, không tạo mã mới, không gửi thư mới", async () => {
    await requestCode().expect(202);
    await smtp.waitForMessages(1);
    await pretendSecondsPassed(30);

    const response = await requestCode();

    expect(response.status).toBe(429);
    const retryAfter = Number(response.headers["retry-after"]);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(await readCodes()).toHaveLength(1);
    expect((await readCodes())[0].invalidated_at).toBeUndefined();
    await wait(500);
    expect(smtp.messages).toHaveLength(1);
  });

  it("US-01-TC18: cooldown tính theo email: cùng email, khác phone trong 60 giây vẫn bị 429", async () => {
    await requestCode().expect(202);

    const response = await requestCode({
      ...input,
      phone: "0907654321",
      email: " KHACH.US01@example.com ",
    });

    expect(response.status).toBe(429);
    expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
    expect(await readCodes()).toHaveLength(1);
  });

  it("US-01-TC18: ca đối chứng: email khác trong 60 giây vẫn gửi được", async () => {
    await requestCode().expect(202);

    await requestCode({
      ...input,
      phone: "0907654321",
      email: "nguoi.khac@example.com",
    }).expect(202);

    expect(await readCodes()).toHaveLength(2);
  });

  it("US-01-TC18: lần gửi thứ 4 cùng email trong 10 phút (đã qua cooldown) bị 429 có Retry-After, không tạo mã", async () => {
    for (let index = 0; index < 3; index++) {
      await requestCode().expect(202);
      await pretendSecondsPassed(61);
    }

    const response = await requestCode();

    expect(response.status).toBe(429);
    expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
    expect(await readCodes()).toHaveLength(3);
  });

  it("US-01-TC18: ca đối chứng: sau khi qua cửa sổ 10 phút thì gửi lại được", async () => {
    for (let index = 0; index < 3; index++) {
      await requestCode().expect(202);
      await pretendSecondsPassed(61);
    }
    await pretendSecondsPassed(10 * 60);

    await requestCode().expect(202);

    expect(await readCodes()).toHaveLength(4);
  });

  // Spec 1.1b: hai yêu cầu đồng thời cùng email thì chỉ một bên được tạo mã.
  it.each([
    { name: "cùng phone", second: input },
    { name: "khác phone", second: { ...input, phone: "0907654321" } },
  ])(
    "US-01-TC18: hai yêu cầu đồng thời cùng email ($name) → một 202, một 429, chỉ 1 mã còn hiệu lực và 1 thư",
    async ({ second }) => {
      const responses = await Promise.all([requestCode(), requestCode(second)]);

      expect(responses.map((response) => response.status).sort()).toEqual([
        202, 429,
      ]);
      const limited = responses.find((response) => response.status === 429)!;
      expect(limited.body.error.code).toBe("TOO_MANY_REQUESTS");
      expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
      expect(Number(limited.headers["retry-after"])).toBeLessThanOrEqual(60);
      const codes = await readCodes();
      expect(codes).toHaveLength(1);
      expect(codes[0].invalidated_at).toBeUndefined();
      await smtp.waitForMessages(1);
      await wait(1000);
      expect(smtp.messages).toHaveLength(1);
    },
  );

  // ---------- US-01-TC19: thư gửi sau phản hồi 202; SMTP lỗi ----------

  it("US-01-TC19: chỉ bắt đầu gửi thư sau khi phản hồi 202 đã ghi xong", async () => {
    const mailer = app.get(PasswordResetMailer);
    const send = mailer.sendRegistrationCode.bind(mailer);
    const observed: boolean[] = [];
    jest
      .spyOn(mailer, "sendRegistrationCode")
      .mockImplementation((email, otp) => {
        observed.push(responseFinished);
        return send(email, otp);
      });

    await requestCode().expect(202);
    await smtp.waitForMessages(1);

    expect(observed).toEqual([true]);
  });

  it("US-01-TC19: SMTP chậm 3 giây không làm chậm phản hồi 202; mã đã lưu trước khi thư tới", async () => {
    smtp.mode = "slow";
    smtp.slowMs = 3000;

    const startedAt = Date.now();
    const response = await requestCode();
    const elapsed = Date.now() - startedAt;

    expect(response.status).toBe(202);
    expect(elapsed).toBeLessThan(1500);
    expect(await readCodes()).toHaveLength(1);
    expect(smtp.messages).toHaveLength(0);
    // Chờ thư tới hẳn để không lẫn sang test sau.
    await smtp.waitForMessages(1, 10000);
  }, 30000);

  it("US-01-TC19: SMTP từ chối thư vẫn trả 202, có log mã lỗi, log không lộ OTP, challenge, email", async () => {
    smtp.mode = "reject";

    const response = await requestCode();

    expect(response.status).toBe(202);
    const otp = otpOf((await smtp.waitForRejected(1))[0]);
    await wait(1000);
    // "log mã lỗi": có ít nhất một dòng log dạng JSON có field code.
    expect(logs.some((line) => /"code"\s*:\s*"[A-Z_]+"/.test(line))).toBe(true);
    expectLogsSafe([otp, response.body.challenge, input.email]);
  });

  it("US-01-TC19: SMTP không chạy vẫn trả 202, mã vẫn được lưu, có log an toàn", async () => {
    await smtp.stop();

    const response = await requestCode();

    expect(response.status).toBe(202);
    expect(await readCodes()).toHaveLength(1);
    await wait(1500);
    expect(logs.some((line) => /"code"\s*:\s*"[A-Z_]+"/.test(line))).toBe(true);
    expectLogsSafe([response.body.challenge, input.email]);
  }, 30000);
});
