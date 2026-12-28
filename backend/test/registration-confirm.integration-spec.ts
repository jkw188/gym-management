// Tầng kiểm thử backend (Jest, MongoDB thật chạy trong bộ nhớ dạng replica set, SMTP sandbox): US-01 bước 3.
// Endpoint POST /api/auth/register xác nhận OTP, tạo account MEMBER kèm hồ sơ hội viên trong một transaction:
// TC01, TC03–TC11, TC15–TC17 (và phần "mã cũ 400" của TC18 vì cần endpoint xác nhận).
import "reflect-metadata";
import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { getConnectionToken } from "@nestjs/mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { Connection, Types } from "mongoose";
import { createHash, randomBytes } from "node:crypto";
import request from "supertest";
import { configureHttp } from "../src/common/http/configure-http";
import { PasswordService } from "../src/common/security/password.service";
import { RegistrationLimiter } from "../src/modules/auth/registration.guard";
import { UsersRepository } from "../src/modules/users/users.repository";
import { extractOtp, SmtpSandbox } from "./helpers/smtp-sandbox";

const origin = "http://localhost:5173";
const databaseName = "gym_management_test_us01_confirm";
const requestCodeUrl = "/api/auth/register/request-code";
const registerUrl = "/api/auth/register";
const pepper = randomBytes(32).toString("base64url");
// F01: password 12–128 ký tự, KHÔNG trim; có khoảng trắng đầu/cuối và emoji để kiểm tra điều đó.
const password = "  Mật khẩu US-01 😀  ";
const identity = {
  fullName: "Nguyễn Văn A",
  phone: "0901234567",
  email: "khach.us01@example.com",
};
const normalizedPhone = "+84901234567";

describe("US-01 đăng ký có OTP – bước 3: xác nhận mã và tạo tài khoản (register)", () => {
  let mongo: MongoMemoryReplSet;
  let app: INestApplication;
  let connection: Connection;
  const smtp = new SmtpSandbox();
  const savedEnv = { ...process.env };
  let logs: string[] = [];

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
    // Một test ở bước này gọi nhiều hơn 5 request (gửi mã + nhiều lần nhập mã), nên tắt giới hạn IP mặc định.
    // Riêng test TC12 bật lại giới hạn thật bằng useRealIpLimiter().
    jest.spyOn(app.get(RegistrationLimiter), "consume").mockReturnValue(0);
    const collections = await connection.db!.collections();
    await Promise.all(
      collections.map((collection) => collection.deleteMany({})),
    );
    await app.get(UsersRepository).ensureRole("MEMBER", "Hội viên");
  });

  afterEach(async () => {
    // Thư gửi SAU phản hồi 202 nên có thể đến trễ: chờ đủ thư rồi mới sang test sau (bài học từ bước 2).
    if (smtp.running && connection.readyState === 1) {
      const count = await connection
        .collection("registration_codes")
        .countDocuments();
      const deadline = Date.now() + 10000;
      while (
        smtp.messages.length + smtp.rejected.length < count &&
        Date.now() < deadline
      )
        await wait(50);
    }
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.stop();
    await smtp.stop();
    process.env = savedEnv;
  });

  // ---------- Hàm hỗ trợ ----------

  function wait(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function useRealIpLimiter() {
    const limiter = new RegistrationLimiter();
    jest
      .spyOn(app.get(RegistrationLimiter), "consume")
      .mockImplementation(limiter.consume.bind(limiter));
  }

  // Bước 1 (US-01 bước 2): gửi mã rồi đọc OTP trong thư sandbox. Trả challenge và otp để dùng ở bước xác nhận.
  async function prepareCode(
    body: object = identity,
  ): Promise<{ challenge: string; otp: string }> {
    const before = smtp.messages.length;
    const response = await request(app.getHttpServer())
      .post(requestCodeUrl)
      .set("Origin", origin)
      .send(body)
      .expect(202);
    const mails = await smtp.waitForMessages(before + 1);
    const otp = extractOtp(mails[mails.length - 1]);
    expect(otp).toMatch(/^\d{6}$/);
    return { challenge: response.body.challenge, otp: otp! };
  }

  function register(body: unknown) {
    return request(app.getHttpServer())
      .post(registerUrl)
      .set("Origin", origin)
      .send(body as object);
  }

  // Body xác nhận đầy đủ: thông tin như lúc gửi mã + password + challenge + otp.
  function confirmBody(
    code: { challenge: string; otp: string },
    patch: object = {},
  ) {
    return {
      ...identity,
      password,
      challenge: code.challenge,
      otp: code.otp,
      ...patch,
    };
  }

  // Một mã 6 chữ số chắc chắn khác mã đúng.
  function wrongOtp(otp: string): string {
    return String((Number(otp) + 1) % 1_000_000).padStart(6, "0");
  }

  function readCode(challenge: string) {
    const challengeHash = createHash("sha256").update(challenge).digest("hex");
    return connection
      .collection("registration_codes")
      .findOne({ challenge_hash: challengeHash });
  }

  async function count(name: string, filter: object = {}) {
    return connection.collection(name).countDocuments(filter);
  }

  // Không có account MEMBER mới và không có hồ sơ hội viên mới.
  async function expectNoRegistration(
    existingAccounts = 0,
    existingMembers = 0,
  ) {
    expect(await count("accounts")).toBe(existingAccounts);
    expect(await count("members")).toBe(existingMembers);
  }

  // Lùi mốc thời gian của mã để giả lập đã qua `seconds` giây.
  async function pretendSecondsPassed(seconds: number) {
    const collection = connection.collection("registration_codes");
    for (const document of await collection.find().toArray()) {
      const shifted: Record<string, Date> = {};
      for (const field of [
        "created_at",
        "expires_at",
        "used_at",
        "invalidated_at",
      ]) {
        if (document[field] instanceof Date)
          shifted[field] = new Date(document[field].getTime() - seconds * 1000);
      }
      await collection.updateOne({ _id: document._id }, { $set: shifted });
    }
    for (const name of ["auth_rate_limits"]) {
      const limits = connection.collection(name);
      for (const document of await limits.find().toArray()) {
        const shifted: Record<string, Date> = {};
        for (const field of ["window_start", "expires_at"]) {
          if (document[field] instanceof Date)
            shifted[field] = new Date(
              document[field].getTime() - seconds * 1000,
            );
        }
        if (Object.keys(shifted).length > 0)
          await limits.updateOne({ _id: document._id }, { $set: shifted });
      }
    }
  }

  // Tạo account có sẵn (mặc định STAFF bị LOCKED) để thử trùng định danh (F02).
  async function createAccount(options: { phone: string; email?: string }) {
    const users = app.get(UsersRepository);
    const role = await users.ensureRole("STAFF", "STAFF");
    const account = await users.createAccount({
      roleId: role.id.toHexString(),
      fullName: "Private Staff",
      phone: options.phone,
      email: options.email,
      passwordHash: await app.get(PasswordService).hash("MậtKhẩuNhânViên-123"),
    });
    await connection
      .collection("accounts")
      .updateOne({ _id: account._id }, { $set: { status: "LOCKED" } });
    return account._id;
  }

  function expectCodeInvalid(response: request.Response) {
    expect(response.status).toBe(400);
    expect(response.body.error).toEqual({
      code: "REGISTRATION_CODE_INVALID",
      message: expect.any(String),
    });
  }

  // ---------- US-01-TC01: đăng ký đúng ----------

  it('US-01-TC01: trả 201 {id, nextAction: "LOGIN"}, no-store, không set-cookie, không trả token', async () => {
    const code = await prepareCode();

    const response = await register(confirmBody(code));

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      id: expect.stringMatching(/^[a-f\d]{24}$/),
      nextAction: "LOGIN",
    });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(JSON.stringify(response.body)).not.toMatch(
      /token|password|hash|role|memberId/i,
    );
  });

  it("US-01-TC01: tạo account MEMBER ACTIVE, mật khẩu băm argon2id", async () => {
    const code = await prepareCode();

    const response = await register(confirmBody(code)).expect(201);

    const account = await connection
      .collection("accounts")
      .findOne({ _id: new Types.ObjectId(response.body.id) });
    expect(account).toMatchObject({
      full_name: "Nguyễn Văn A",
      phone: normalizedPhone,
      email: identity.email,
      status: "ACTIVE",
    });
    const role = await connection
      .collection("roles")
      .findOne({ _id: account!.role_id });
    expect(role!.code).toBe("MEMBER");
    expect(account!.password_hash).toMatch(/^\$argon2id\$/);
    expect(
      await app.get(PasswordService).verify(account!.password_hash, password),
    ).toBe(true);
  });

  it("US-01-TC01: tạo đúng một hồ sơ members liên kết account mới (F05)", async () => {
    const code = await prepareCode();

    const response = await register(confirmBody(code)).expect(201);

    const accountId = new Types.ObjectId(response.body.id);
    const members = await connection.collection("members").find().toArray();
    expect(members).toHaveLength(1);
    const [member] = members;
    expect(member.account_id).toEqual(accountId);
    expect(member.full_name).toBe("Nguyễn Văn A");
    expect(member.phone).toBe(normalizedPhone);
    expect(member.member_code).toMatch(/^HV-[0-9a-f]{24}$/i);
    expect(member.created_by).toEqual(accountId);
    expect(member.updated_by).toEqual(accountId);
    expect(Number(member.version)).toBe(0);
    expect(Number(member.service_revision)).toBe(0);
  });

  it("US-01-TC01: mã được đánh dấu used_at; không ghi member_link_events", async () => {
    const code = await prepareCode();

    await register(confirmBody(code)).expect(201);

    expect((await readCode(code.challenge))!.used_at).toBeInstanceOf(Date);
    expect(await count("member_link_events")).toBe(0);
  });

  it("US-01-TC01: đăng nhập US-02 được bằng phone và password vừa đăng ký, vai trò MEMBER", async () => {
    const code = await prepareCode();
    const response = await register(confirmBody(code)).expect(201);

    const login = await request(app.getHttpServer())
      .post("/api/auth/login")
      .set("Origin", origin)
      .send({ phone: identity.phone, password })
      .expect(200);

    expect(login.body.user).toMatchObject({
      id: response.body.id,
      roleCode: "MEMBER",
    });
    await request(app.getHttpServer())
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${login.body.accessToken}`)
      .expect(200);
  });

  it("US-01-TC01: log khi xác nhận không chứa password, OTP hay challenge", async () => {
    const code = await prepareCode();

    await register(confirmBody(code)).expect(201);

    const all = logs.join("\n");
    for (const secret of [
      password,
      password.trim(),
      code.otp,
      code.challenge,
      pepper,
    ])
      expect(all).not.toContain(secret);
  });

  // ---------- US-01-TC03: field sai/thiếu, body không phải JSON object ----------

  describe("US-01-TC03: field sai hoặc thiếu bị 400, không tạo account, mã không đổi", () => {
    const cases: { name: string; patch: object }[] = [
      { name: "fullName rỗng", patch: { fullName: "" } },
      { name: "fullName 121 ký tự", patch: { fullName: "A".repeat(121) } },
      { name: "phone là số", patch: { phone: 901234567 } },
      { name: "email sai định dạng", patch: { email: "khong-phai-email" } },
      { name: "password ngắn hơn 12 ký tự", patch: { password: "Ngắn-123" } },
      {
        name: "password dài hơn 128 ký tự",
        patch: { password: "😀".repeat(129) },
      },
      { name: "password không phải chuỗi", patch: { password: 123456789012 } },
      { name: "challenge không phải chuỗi", patch: { challenge: 123 } },
      { name: "otp không phải chuỗi", patch: { otp: 123456 } },
    ];

    it.each(cases)("US-01-TC03: $name", async ({ patch }) => {
      const code = await prepareCode();
      const before = await readCode(code.challenge);

      const response = await register(confirmBody(code, patch));

      expect(response.status).toBe(400);
      await expectNoRegistration();
      // F04: lỗi dữ liệu (kể cả password sai policy) bị từ chối ngay, chưa tốn lượt nhập mã.
      expect(await readCode(code.challenge)).toEqual(before);
    });

    it.each(["fullName", "phone", "email", "password", "challenge", "otp"])(
      "US-01-TC03: thiếu %s",
      async (field) => {
        const code = await prepareCode();
        const body: Record<string, unknown> = confirmBody(code);
        delete body[field];

        const response = await register(body);

        expect(response.status).toBe(400);
        await expectNoRegistration();
      },
    );

    it("US-01-TC03: password sai policy trả VALIDATION_ERROR (không phải lỗi mã), attempts vẫn 0", async () => {
      const code = await prepareCode();

      const response = await register(
        confirmBody(code, { password: "Ngắn-123" }),
      );

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
      expect((await readCode(code.challenge))!.attempts).toBe(0);
    });
  });

  describe("US-01-TC03: body không phải JSON object bị 400, không ghi", () => {
    it("US-01-TC03: body rỗng {}", async () => {
      expect((await register({})).status).toBe(400);
      await expectNoRegistration();
    });

    it("US-01-TC03: body là mảng", async () => {
      expect((await register([{ ...identity, password }])).status).toBe(400);
      await expectNoRegistration();
    });

    it("US-01-TC03: body là văn bản thường", async () => {
      await request(app.getHttpServer())
        .post(registerUrl)
        .set("Origin", origin)
        .type("text")
        .send("not JSON")
        .expect(400);
      await expectNoRegistration();
    });

    it("US-01-TC03: body JSON hỏng", async () => {
      await request(app.getHttpServer())
        .post(registerUrl)
        .set("Origin", origin)
        .type("json")
        .send("{")
        .expect(400);
      await expectNoRegistration();
    });
  });

  // ---------- US-01-TC04: field cấm ----------

  describe("US-01-TC04: gửi field cấm bị 400, không tạo account, mã không đổi", () => {
    const cases: [string, unknown][] = [
      ["roleCode", "ADMIN"],
      ["status", "ACTIVE"],
      ["id", "6b277b5e9011cc1fba89c967"],
      ["account_id", "6b277b5e9011cc1fba89c967"],
      ["version", 1],
      ["confirmPassword", password],
    ];

    it.each(cases)("US-01-TC04: field %s", async (field, value) => {
      const code = await prepareCode();
      const before = await readCode(code.challenge);

      const response = await register(confirmBody(code, { [field]: value }));

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
      await expectNoRegistration();
      expect(await readCode(code.challenge)).toEqual(before);
    });
  });

  // ---------- US-01-TC05: chuẩn hóa ----------

  it("US-01-TC05: email chữ hoa/khoảng trắng ở bước xác nhận vẫn khớp email lúc gửi mã; lưu dạng chữ thường", async () => {
    const code = await prepareCode();

    const response = await register(
      confirmBody(code, { email: "  KHACH.US01@EXAMPLE.COM  " }),
    ).expect(201);

    const account = await connection
      .collection("accounts")
      .findOne({ _id: new Types.ObjectId(response.body.id) });
    expect(account!.email).toBe("khach.us01@example.com");
  });

  it.each(["+84901234567", "+84 901 234 567"])(
    "US-01-TC05: phone %s ở bước xác nhận khớp phone 0901234567 lúc gửi mã; lưu dạng +84",
    async (phone) => {
      const code = await prepareCode();

      const response = await register(confirmBody(code, { phone })).expect(201);

      const account = await connection
        .collection("accounts")
        .findOne({ _id: new Types.ObjectId(response.body.id) });
      expect(account!.phone).toBe(normalizedPhone);
      expect((await connection.collection("members").findOne({}))!.phone).toBe(
        normalizedPhone,
      );
    },
  );

  it("US-01-TC05: fullName có khoảng trắng thừa được chuẩn hóa ở cả account và members", async () => {
    const code = await prepareCode();

    const response = await register(
      confirmBody(code, { fullName: "  Nguyễn   Văn A  " }),
    ).expect(201);

    const account = await connection
      .collection("accounts")
      .findOne({ _id: new Types.ObjectId(response.body.id) });
    expect(account!.full_name).toBe("Nguyễn Văn A");
    expect(
      (await connection.collection("members").findOne({}))!.full_name,
    ).toBe("Nguyễn Văn A");
  });

  it("US-01-TC05: password KHÔNG bị trim: đăng nhập bằng password đã trim thì sai", async () => {
    const code = await prepareCode();
    await register(confirmBody(code)).expect(201);

    const account = await connection
      .collection("accounts")
      .findOne({ phone: normalizedPhone });
    const passwords = app.get(PasswordService);
    expect(await passwords.verify(account!.password_hash, password)).toBe(true);
    expect(
      await passwords.verify(account!.password_hash, password.trim()),
    ).toBe(false);
  });

  it("US-01-TC05: biên Unicode: fullName 120 emoji và password 128 emoji được nhận", async () => {
    const code = await prepareCode({ ...identity, fullName: "😀".repeat(120) });

    await register(
      confirmBody(code, {
        fullName: "😀".repeat(120),
        password: "😀".repeat(128),
      }),
    ).expect(201);

    expect(await count("accounts")).toBe(1);
    expect(await count("members")).toBe(1);
  });

  // ---------- US-01-TC06: trùng định danh ở bước xác nhận ----------

  it.each([
    {
      name: "phone",
      setup: () =>
        createAccount({ phone: normalizedPhone, email: "staff@example.com" }),
    },
    {
      name: "email",
      setup: () =>
        createAccount({ phone: "+84907654321", email: identity.email }),
    },
  ])(
    "US-01-TC06: account STAFF LOCKED trùng $name xuất hiện sau khi gửi mã → xác nhận bị 409 REGISTRATION_CONFLICT chung",
    async ({ setup }) => {
      const code = await prepareCode();
      await setup();

      const response = await register(confirmBody(code));

      expect(response.status).toBe(409);
      expect(response.body.error).toEqual({
        code: "REGISTRATION_CONFLICT",
        message: expect.any(String),
      });
      expect(JSON.stringify(response.body)).not.toMatch(
        /LOCKED|STAFF|Private Staff|staff@example.com|0907654321/,
      );
      await expectNoRegistration(1, 0);
    },
  );

  // ---------- US-01-TC07: hai xác nhận đồng thời ----------

  it("US-01-TC07: hai xác nhận đồng thời cùng phone (hai email, hai mã) → một 201, một 409; đúng 1 account và 1 members", async () => {
    const first = await prepareCode();
    const second = await prepareCode({
      ...identity,
      email: "nguoi.khac@example.com",
    });

    const responses = await Promise.all([
      register(confirmBody(first)),
      register(confirmBody(second, { email: "nguoi.khac@example.com" })),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 409,
    ]);
    expect(
      responses.find((response) => response.status === 409)!.body.error.code,
    ).toBe("REGISTRATION_CONFLICT");
    expect(await count("accounts")).toBe(1);
    expect(await count("members")).toBe(1);
  });

  it("US-01-TC07: hai xác nhận đồng thời cùng email (cùng một mã) → một 201, bên kia bị từ chối; đúng 1 account và 1 members", async () => {
    // Cùng email thì chỉ có một mã còn hiệu lực (gửi lại vô hiệu mã cũ), nên hai xác nhận dùng chung mã đó.
    const code = await prepareCode();

    const responses = await Promise.all([
      register(confirmBody(code)),
      register(confirmBody(code)),
    ]);

    const statuses = responses.map((response) => response.status).sort();
    expect(statuses[0]).toBe(201);
    // Spec ghi "một 409"; bên thua có thể bị chặn bởi unique index (409) hoặc thấy mã đã dùng (400).
    expect([400, 409]).toContain(statuses[1]);
    expect(await count("accounts")).toBe(1);
    expect(await count("members")).toBe(1);
  });

  // ---------- US-01-TC08: hồ sơ khác phone không chặn ----------

  it("US-01-TC08: hồ sơ chưa liên kết nhưng khác phone không chặn; hồ sơ đó không đổi, hồ sơ mới là của account mới", async () => {
    const { insertedId } = await connection
      .collection("members")
      .insertOne({ phone: "+84907654321", full_name: "Offline Other" });
    const before = await connection
      .collection("members")
      .findOne({ _id: insertedId });
    const code = await prepareCode();

    const response = await register(confirmBody(code)).expect(201);

    expect(
      await connection.collection("members").findOne({ _id: insertedId }),
    ).toEqual(before);
    const mine = await connection
      .collection("members")
      .findOne({ account_id: new Types.ObjectId(response.body.id) });
    expect(mine!.phone).toBe(normalizedPhone);
    expect(await count("members")).toBe(2);
  });

  // Spec 1.1c: members.phone unique nên phone đã có hồ sơ liên kết account khác thì không tạo được hồ sơ mới → ra quầy.
  it("US-01-TC08: sau khi gửi mã, phone có hồ sơ đã liên kết account khác → 409 REGISTRATION_NEEDS_HELP, không account mới, hồ sơ không đổi", async () => {
    const code = await prepareCode();
    const otherAccountId = await createAccount({ phone: "+84912345678" });
    const { insertedId } = await connection
      .collection("members")
      .insertOne({ phone: normalizedPhone, account_id: otherAccountId });
    const before = await connection
      .collection("members")
      .findOne({ _id: insertedId });

    const response = await register(confirmBody(code));

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("REGISTRATION_NEEDS_HELP");
    await expectNoRegistration(1, 1);
    expect(
      await connection.collection("members").findOne({ _id: insertedId }),
    ).toEqual(before);
  });

  // ---------- US-01-TC09: quầy tạo hồ sơ giữa bước 1 và bước 2 ----------

  it("US-01-TC09: quầy tạo hồ sơ cùng phone sau khi gửi mã → xác nhận 409 REGISTRATION_NEEDS_HELP, không account, hồ sơ quầy không đổi", async () => {
    const code = await prepareCode();
    const { insertedId } = await connection
      .collection("members")
      .insertOne({
        phone: normalizedPhone,
        full_name: "Offline Member",
        member_code: "QUAY-1",
      });
    const before = await connection
      .collection("members")
      .findOne({ _id: insertedId });

    const response = await register(confirmBody(code));

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("REGISTRATION_NEEDS_HELP");
    expect(JSON.stringify(response.body)).not.toMatch(
      /Offline Member|QUAY-1|account_id/,
    );
    expect(await count("accounts")).toBe(0);
    expect(
      await connection.collection("members").findOne({ _id: insertedId }),
    ).toEqual(before);
    expect(await count("members")).toBe(1);
  });

  it("US-01-TC09: quầy tạo hồ sơ cùng phone trong lúc đang xác nhận (khi đang băm password) → 409, không liên kết, không ghi đè", async () => {
    const code = await prepareCode();
    const passwords = app.get(PasswordService);
    const hash = passwords.hash.bind(passwords);
    jest.spyOn(passwords, "hash").mockImplementationOnce(async (value) => {
      // Hàng rào: quầy ghi hồ sơ đúng lúc server đang băm password (F04: băm ngoài transaction).
      await connection
        .collection("members")
        .insertOne({ phone: normalizedPhone, full_name: "Offline Member" });
      return hash(value);
    });

    const response = await register(confirmBody(code));

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("REGISTRATION_NEEDS_HELP");
    expect(await count("accounts")).toBe(0);
    const member = await connection
      .collection("members")
      .findOne({ phone: normalizedPhone });
    expect(member!.account_id).toBeUndefined();
    expect(member!.full_name).toBe("Offline Member");
    expect(await count("members")).toBe(1);
  });

  // ---------- US-01-TC10: thiếu role MEMBER ----------

  it("US-01-TC10: role MEMBER bị xóa sau khi gửi mã → xác nhận 409 ROLE_NOT_CONFIGURED, không tự seed, không account", async () => {
    const code = await prepareCode();
    await connection.collection("roles").deleteMany({});

    const response = await register(confirmBody(code));

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("ROLE_NOT_CONFIGURED");
    expect(await count("roles")).toBe(0);
    await expectNoRegistration();
  });

  // ---------- US-01-TC11: lỗi ghi members trong transaction ----------

  it("US-01-TC11: ghi members lỗi → 503 SERVICE_UNAVAILABLE, rollback cả account, mã chưa used; gỡ lỗi thì xác nhận lại được", async () => {
    const code = await prepareCode();
    // Validator làm MongoDB từ chối mọi lệnh chèn vào members, giống DB lỗi thật ngay trong transaction.
    await connection.db!.command({
      collMod: "members",
      validator: { _id: { $exists: false } },
      validationLevel: "strict",
      validationAction: "error",
    });
    try {
      const response = await register(confirmBody(code));

      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe("SERVICE_UNAVAILABLE");
      expect(response.headers["set-cookie"]).toBeUndefined();
      expect(JSON.stringify(response.body)).not.toMatch(
        /Mongo|validation|stack|password|hash/i,
      );
      await expectNoRegistration();
      expect((await readCode(code.challenge))!.used_at).toBeUndefined();
    } finally {
      await connection.db!.command({
        collMod: "members",
        validator: {},
        validationLevel: "off",
      });
    }

    // Mã chưa bị đánh dấu dùng nên khách xác nhận lại được ngay khi DB hết lỗi.
    await register(confirmBody(code)).expect(201);
    expect(await count("accounts")).toBe(1);
    expect(await count("members")).toBe(1);
  });

  // ---------- US-01-TC12: giới hạn IP dùng chung hai endpoint ----------

  it("US-01-TC12: request thứ 6/IP/60 giây tính chung gửi mã + xác nhận → 429 Retry-After; X-Forwarded-For giả không lách được", async () => {
    useRealIpLimiter();
    const code = await prepareCode(); // request 1 (gửi mã)
    for (let index = 0; index < 4; index++) {
      expectCodeInvalid(
        await register(confirmBody(code, { otp: wrongOtp(code.otp) })),
      ); // request 2–5
    }
    // Khôi phục lượt nhập để lần 6 chắc chắn bị chặn vì IP chứ không vì mã hết lượt.
    await connection
      .collection("registration_codes")
      .updateMany({}, { $set: { attempts: 0 } });

    const response = await register(confirmBody(code)).set(
      "X-Forwarded-For",
      "192.0.2.3",
    );

    expect(response.status).toBe(429);
    expect(response.body.error.code).toBe("TOO_MANY_REQUESTS");
    const retryAfter = Number(response.headers["retry-after"]);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
    await expectNoRegistration();
  });

  it("US-01-TC12: bộ đếm IP tách theo IP và mở lại sau cửa sổ 60 giây", () => {
    const limiter = new RegistrationLimiter();
    for (let index = 0; index < 5; index++)
      expect(limiter.consume("ip-a", 1000)).toBe(0);
    expect(limiter.consume("ip-a", 1001)).toBe(60);
    expect(limiter.consume("ip-b", 1001)).toBe(0);
    expect(limiter.consume("ip-a", 61000)).toBe(0);
  });

  // ---------- US-01-TC15: nhập sai mã 5 lần ----------

  it("US-01-TC15: mỗi lần nhập sai trả 400 REGISTRATION_CODE_INVALID và attempts tăng 1", async () => {
    const code = await prepareCode();

    for (let attempt = 1; attempt <= 4; attempt++) {
      expectCodeInvalid(
        await register(confirmBody(code, { otp: wrongOtp(code.otp) })),
      );
      expect((await readCode(code.challenge))!.attempts).toBe(attempt);
    }
    await expectNoRegistration();
  });

  it("US-01-TC15: sai 4 lần rồi nhập đúng ở lần 5 vẫn đăng ký được (biên dưới)", async () => {
    const code = await prepareCode();
    for (let attempt = 1; attempt <= 4; attempt++)
      expectCodeInvalid(
        await register(confirmBody(code, { otp: wrongOtp(code.otp) })),
      );

    await register(confirmBody(code)).expect(201);
  });

  it("US-01-TC15: sai lần thứ 5 thì mã bị vô hiệu hóa; nhập đúng sau đó vẫn 400, không account", async () => {
    const code = await prepareCode();
    for (let attempt = 1; attempt <= 5; attempt++)
      expectCodeInvalid(
        await register(confirmBody(code, { otp: wrongOtp(code.otp) })),
      );

    const stored = await readCode(code.challenge);
    expect(stored!.attempts).toBe(5);
    expect(stored!.invalidated_at).toBeInstanceOf(Date);
    expectCodeInvalid(await register(confirmBody(code)));
    await expectNoRegistration();
  });

  // ---------- US-01-TC16: mã hết hạn, đã dùng, challenge lạ ----------

  it("US-01-TC16: mã quá 10 phút → 400 REGISTRATION_CODE_INVALID, không account", async () => {
    const code = await prepareCode();
    await pretendSecondsPassed(10 * 60 + 1);

    expectCodeInvalid(await register(confirmBody(code)));
    await expectNoRegistration();
  });

  it("US-01-TC16: ca đối chứng: mã mới 9 phút 50 giây vẫn dùng được", async () => {
    const code = await prepareCode();
    await pretendSecondsPassed(10 * 60 - 10);

    await register(confirmBody(code)).expect(201);
  });

  it("US-01-TC16: mã đã dùng (used_at có giá trị) → 400 REGISTRATION_CODE_INVALID, không account", async () => {
    const code = await prepareCode();
    await connection
      .collection("registration_codes")
      .updateMany({}, { $set: { used_at: new Date() } });

    expectCodeInvalid(await register(confirmBody(code)));
    await expectNoRegistration();
  });

  it("US-01-TC16: challenge lạ (không có trong DB) → 400 REGISTRATION_CODE_INVALID", async () => {
    const code = await prepareCode();

    expectCodeInvalid(
      await register(
        confirmBody(code, { challenge: randomBytes(32).toString("base64url") }),
      ),
    );
    await expectNoRegistration();
  });

  it("US-01-TC16: hết hạn, đã dùng, challenge lạ và sai mã nhận cùng một lỗi (không phân biệt)", async () => {
    const wrong = await prepareCode();
    const wrongResponse = await register(
      confirmBody(wrong, { otp: wrongOtp(wrong.otp) }),
    );
    const unknownResponse = await register(
      confirmBody(wrong, { challenge: randomBytes(32).toString("base64url") }),
    );
    await connection
      .collection("registration_codes")
      .updateMany({}, { $set: { used_at: new Date() } });
    const usedResponse = await register(confirmBody(wrong));

    for (const response of [wrongResponse, unknownResponse, usedResponse])
      expectCodeInvalid(response);
    expect(unknownResponse.body.error).toEqual(wrongResponse.body.error);
    expect(usedResponse.body.error).toEqual(wrongResponse.body.error);
  });

  // ---------- US-01-TC17: phone/email khác lúc gửi mã ----------

  it.each([
    { name: "phone khác", patch: { phone: "0907654321" } },
    { name: "email khác", patch: { email: "nguoi.khac@example.com" } },
  ])(
    "US-01-TC17: xác nhận với $name lúc gửi mã → 400 REGISTRATION_CODE_INVALID, không account",
    async ({ patch }) => {
      const code = await prepareCode();

      expectCodeInvalid(await register(confirmBody(code, patch)));
      await expectNoRegistration();
    },
  );

  // ---------- US-01-TC18 (phần xác nhận): mã cũ sau khi gửi lại ----------

  it("US-01-TC18: sau khi gửi lại mã, mã cũ → 400 REGISTRATION_CODE_INVALID; mã mới dùng được", async () => {
    const oldCode = await prepareCode();
    await pretendSecondsPassed(61);
    const newCode = await prepareCode();

    expectCodeInvalid(await register(confirmBody(oldCode)));
    await register(confirmBody(newCode)).expect(201);
  });

  // ---------- US-01-TC11: mất DB (để cuối file vì đóng kết nối thật) ----------

  it("US-01-TC11: mất kết nối DB khi xác nhận → 503 SERVICE_UNAVAILABLE, không set-cookie", async () => {
    const code = await prepareCode();
    await connection.close();

    const response = await register(confirmBody(code));

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("SERVICE_UNAVAILABLE");
    expect(response.headers["set-cookie"]).toBeUndefined();
  });
});
