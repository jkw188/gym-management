// Tầng kiểm thử backend (Jest, MongoDB thật chạy dạng MÁY ĐƠN, không có transaction, SMTP sandbox): US-01 bước 2, TC20.
// MongoDB máy đơn không có transaction nên không tạo được tài khoản kèm hồ sơ (F05): gửi mã phải trả 503 ngay từ bước 1.
import "reflect-metadata";
import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { getConnectionToken } from "@nestjs/mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { Connection } from "mongoose";
import { randomBytes } from "node:crypto";
import request from "supertest";
import { configureHttp } from "../src/common/http/configure-http";
import { PasswordService } from "../src/common/security/password.service";
import { UsersRepository } from "../src/modules/users/users.repository";
import { SmtpSandbox } from "./helpers/smtp-sandbox";

const origin = "http://localhost:5173";
const databaseName = "gym_management_test_us01_standalone";
const url = "/api/auth/register/request-code";
const input = {
  fullName: "Nguyễn Văn A",
  phone: "0901234567",
  email: "khach.us01@example.com",
};

describe("US-01 đăng ký có OTP – bước 2: MongoDB máy đơn (không có transaction)", () => {
  let mongo: MongoMemoryServer;
  let app: INestApplication;
  let connection: Connection;
  const smtp = new SmtpSandbox();
  const savedEnv = { ...process.env };

  beforeAll(async () => {
    await smtp.start();
    mongo = await MongoMemoryServer.create({
      binary: { version: "8.0.17" },
      instance: { dbName: databaseName },
    });
    Object.assign(process.env, {
      NODE_ENV: "test",
      PORT: "3000",
      FRONTEND_ORIGIN: origin,
      MONGODB_URI: mongo.getUri(),
      MONGODB_DB: databaseName,
      JWT_ACCESS_SECRET: randomBytes(32).toString("base64url"),
      RESET_OTP_PEPPER: randomBytes(32).toString("base64url"),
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
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    smtp.clear();
    const collections = await connection.db!.collections();
    await Promise.all(
      collections.map((collection) => collection.deleteMany({})),
    );
    await app.get(UsersRepository).ensureRole("MEMBER", "Hội viên");
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await app?.close();
    await mongo?.stop();
    await smtp.stop();
    process.env = savedEnv;
  });

  function requestCode(body: object = input) {
    return request(app.getHttpServer())
      .post(url)
      .set("Origin", origin)
      .send(body);
  }

  async function expectUnavailableAndNothingSent(response: request.Response) {
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("SERVICE_UNAVAILABLE");
    expect(
      await connection.collection("registration_codes").countDocuments(),
    ).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(smtp.messages).toHaveLength(0);
  }

  it("US-01-TC20: DB không có transaction, yêu cầu hợp lệ bị 503 SERVICE_UNAVAILABLE, không tạo mã, không gửi thư", async () => {
    await expectUnavailableAndNothingSent(await requestCode());
  });

  it("US-01-TC20: DB không có transaction, phone đã có account cũng nhận đúng lỗi 503 như yêu cầu hợp lệ", async () => {
    const users = app.get(UsersRepository);
    const role = await users.ensureRole("MEMBER", "Hội viên");
    await users.createAccount({
      roleId: role.id.toHexString(),
      fullName: "Private Member",
      phone: input.phone,
      passwordHash: await app.get(PasswordService).hash("MậtKhẩuHộiViên-123"),
    });

    const conflict = await requestCode();
    const valid = await requestCode({
      ...input,
      phone: "0907654321",
      email: "khac@example.com",
    });

    await expectUnavailableAndNothingSent(conflict);
    expect(conflict.body.error).toEqual(valid.body.error);
  });

  it("US-01-TC20: DB không có transaction, phone có hồ sơ chưa liên kết cũng nhận 503", async () => {
    await connection
      .collection("members")
      .insertOne({ phone: "+84901234567", full_name: "Private Member" });

    await expectUnavailableAndNothingSent(await requestCode());
  });
});
