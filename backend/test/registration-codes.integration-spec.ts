// Tầng kiểm thử backend (Jest, MongoDB thật chạy trong bộ nhớ dạng replica set): kho lưu mã OTP đăng ký của US-01.
// Bước 1 chỉ có schema + repository + index của registration_codes (chưa có endpoint): TC14 (phần lưu trữ).
import "reflect-metadata";
import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { getModelToken } from "@nestjs/mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { Model, Types } from "mongoose";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { configureHttp } from "../src/common/http/configure-http";
import { SmtpSandbox } from "./helpers/smtp-sandbox";

const origin = "http://localhost:5173";
const databaseName = "gym_management_test_us01_codes";
const collectionName = "registration_codes";
// Tên model Mongoose của collection registration_codes (spec không nói tên, đoán theo cách đặt tên model các collection khác).
const modelName = "RegistrationCode";
const otp = "123456";

// Chạy một lệnh node con (dùng cho build và lệnh ensure-indexes), trả về mã thoát và toàn bộ output.
function runProcess(
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: path.join(__dirname, ".."),
      env: { ...process.env, ...env },
      windowsHide: true,
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error("Lệnh con không kết thúc"));
    }, 120000);
    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on("exit", (code) => {
      clearTimeout(timeout);
      resolve({ code, output });
    });
  });
}

// Chuỗi hex 64 ký tự (giống đầu ra SHA-256 / HMAC-SHA256 dạng hex).
function hex64(seed: string): string {
  return createHash("sha256").update(seed).digest("hex");
}

describe("US-01 đăng ký có OTP – bước 1: lưu trữ registration_codes", () => {
  let mongo: MongoMemoryReplSet;
  let app: INestApplication;
  let codes: Model<unknown>;
  // Bật US-05 thì app cần cấu hình SMTP, nên file này dùng hộp thư sandbox chỉ để app khởi động được.
  const smtp = new SmtpSandbox();
  const savedEnv = { ...process.env };

  beforeAll(async () => {
    await smtp.start();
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
    codes = app.get<Model<unknown>>(getModelToken(modelName));
    // Tạo đủ index khai báo trong schema trước khi kiểm tra.
    await codes.createIndexes();
  }, 600000);

  beforeEach(async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    // Xóa dữ liệu mọi collection để các test không ảnh hưởng nhau. Index vẫn giữ.
    const collections = await codes.db.db!.collections();
    await Promise.all(
      collections.map((collection) => collection.deleteMany({})),
    );
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await app?.close();
    await mongo?.stop();
    await smtp.stop();
    process.env = savedEnv;
  });

  // ---------- Hàm hỗ trợ ----------

  // Một bản ghi mã đăng ký hợp lệ theo bảng ràng buộc registration_codes (mục 1, F05). overrides để làm ca sai.
  function validCode(overrides: Record<string, unknown> = {}) {
    const id = new Types.ObjectId();
    const now = new Date("2026-12-20T03:00:00.000Z");
    return {
      _id: id,
      // Bảng ràng buộc: "_id=id".
      id,
      email: "khach.us01@example.com",
      phone: "0901234567",
      challenge_hash: hex64(`challenge-${id.toHexString()}`),
      token_hash: hex64(`token-${id.toHexString()}`),
      attempts: 0,
      expires_at: new Date(now.getTime() + 10 * 60 * 1000),
      created_at: now,
      ...overrides,
    };
  }

  // Đọc thẳng collection (không qua Mongoose) để thấy đúng những gì nằm trong DB.
  function readRaw() {
    return codes.db.collection(collectionName).find({}).toArray();
  }

  async function readIndexes() {
    return codes.db.collection(collectionName).indexes();
  }

  function findIndex(
    indexes: Awaited<ReturnType<typeof readIndexes>>,
    key: object,
  ) {
    return indexes.find(
      (index) => JSON.stringify(index.key) === JSON.stringify(key),
    );
  }

  // ---------- US-01-TC14 (phần lưu trữ): chỉ lưu hash, không lưu OTP thô ----------

  it("US-01-TC14: model ghi vào đúng collection registration_codes", () => {
    expect(codes.collection.collectionName).toBe(collectionName);
  });

  it("US-01-TC14: bản ghi hợp lệ chỉ chứa các field trong bảng ràng buộc, có challenge_hash/token_hash, không có OTP thô", async () => {
    await codes.create(validCode());

    const [stored] = await readRaw();
    const allowed = [
      "_id",
      "id",
      "email",
      "phone",
      "challenge_hash",
      "token_hash",
      "attempts",
      "expires_at",
      "used_at",
      "invalidated_at",
      "created_at",
    ];
    expect(Object.keys(stored).every((key) => allowed.includes(key))).toBe(
      true,
    );
    expect(stored.challenge_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.token_hash).toMatch(/^[0-9a-f]{64}$/);
    // Không có field nào tên otp / code, và không giá trị nào bằng mã 6 số thô.
    expect(stored).not.toHaveProperty("otp");
    expect(stored).not.toHaveProperty("code");
    // So sánh từng giá trị bằng nhau, không tìm chuỗi con: phone mẫu 0901234567 có chứa "123456" nhưng không phải OTP.
    expect(Object.values(stored).map(String)).not.toContain(otp);
  });

  it("US-01-TC14: cố ghi thêm field otp thô thì bị từ chối hoặc bị bỏ, DB không có OTP thô", async () => {
    // Schema chặt có thể ném lỗi (strict: 'throw') hoặc lặng lẽ bỏ field lạ; cả hai đều chấp nhận được, miễn DB không chứa OTP.
    await codes.create(validCode({ otp })).catch(() => undefined);

    const stored = await readRaw();
    expect(stored.every((document) => !("otp" in document))).toBe(true);
    expect(
      stored.every(
        (document) => !Object.values(document).map(String).includes(otp),
      ),
    ).toBe(true);
  });

  it("US-01-TC14: attempts lưu kiểu Int32 (BSON int)", async () => {
    await codes.create(validCode({ attempts: 3 }));

    const [result] = await codes.db
      .collection(collectionName)
      .aggregate([{ $project: { type: { $type: "$attempts" } } }])
      .toArray();
    expect(result.type).toBe("int");
  });

  // Bảng ràng buộc: mỗi dòng là một ca dữ liệu sai phải bị schema từ chối, không ghi được vào DB.
  describe("US-01-TC14: dữ liệu sai ràng buộc bị từ chối, không ghi", () => {
    const cases: { name: string; overrides: Record<string, unknown> }[] = [
      {
        name: "challenge_hash không phải hex 64 ký tự",
        overrides: { challenge_hash: "abc123" },
      },
      {
        name: "challenge_hash có ký tự ngoài hex",
        overrides: { challenge_hash: "Z".repeat(64) },
      },
      // Spec 1.1a: hex64 chữ thường.
      {
        name: "challenge_hash hex chữ hoa",
        overrides: { challenge_hash: "A".repeat(64) },
      },
      {
        name: "token_hash không phải hex 64 ký tự",
        overrides: { token_hash: "abc123" },
      },
      {
        name: "token_hash hex chữ hoa",
        overrides: { token_hash: "B".repeat(64) },
      },
      { name: "attempts âm", overrides: { attempts: -1 } },
      { name: "attempts không phải số nguyên", overrides: { attempts: 1.5 } },
      {
        name: "email dài hơn 190 ký tự",
        overrides: { email: `${"a".repeat(180)}@example.com` },
      },
      { name: "phone dài hơn 20 ký tự", overrides: { phone: "0".repeat(21) } },
      {
        name: "thiếu challenge_hash",
        overrides: { challenge_hash: undefined },
      },
      { name: "thiếu token_hash", overrides: { token_hash: undefined } },
      { name: "thiếu expires_at", overrides: { expires_at: undefined } },
      { name: "thiếu email", overrides: { email: undefined } },
      { name: "thiếu phone", overrides: { phone: undefined } },
    ];

    it.each(cases)("US-01-TC14: $name", async ({ overrides }) => {
      await expect(codes.create(validCode(overrides))).rejects.toThrow();
      expect(await readRaw()).toHaveLength(0);
    });
  });

  it("US-01-TC14: hai bản ghi trùng challenge_hash thì bản thứ hai bị từ chối (unique)", async () => {
    const first = validCode();
    await codes.create(first);

    await expect(
      codes.create(validCode({ challenge_hash: first.challenge_hash })),
    ).rejects.toThrow();
    expect(await readRaw()).toHaveLength(1);
  });

  // Spec 1.1a: token_hash unique.
  it("US-01-TC14: hai bản ghi trùng token_hash thì bản thứ hai bị từ chối (unique)", async () => {
    const first = validCode();
    await codes.create(first);

    await expect(
      codes.create(validCode({ token_hash: first.token_hash })),
    ).rejects.toThrow();
    expect(await readRaw()).toHaveLength(1);
  });

  // Spec 1.1a: id unique.
  it("US-01-TC14: có index unique id và token_hash", async () => {
    const indexes = await readIndexes();

    expect(findIndex(indexes, { id: 1 })?.unique).toBe(true);
    expect(findIndex(indexes, { token_hash: 1 })?.unique).toBe(true);
  });

  it("US-01-TC14: có index unique challenge_hash, index email+created_at và TTL expires_at 1 ngày", async () => {
    const indexes = await readIndexes();

    expect(findIndex(indexes, { challenge_hash: 1 })?.unique).toBe(true);
    expect(findIndex(indexes, { email: 1, created_at: 1 })).toBeDefined();
    // "TTL expires_at +1 ngày (chỉ dọn rác, hạn do service kiểm)".
    expect(findIndex(indexes, { expires_at: 1 })?.expireAfterSeconds).toBe(
      24 * 60 * 60,
    );
  });

  // Đầu ra bước 1: "schema + repository registration_codes và index; ensure-indexes".
  // Lệnh ensure-indexes đọc code trong dist nên test build trước. Chạy 2 lần để chắc lệnh chạy lại được.
  it("US-01-TC14: lệnh ensure-indexes tạo đủ index registration_codes và chạy lại lần 2 vẫn thành công", async () => {
    const build = await runProcess(
      [require.resolve("@nestjs/cli/bin/nest.js"), "build"],
      {},
    );
    expect(build).toMatchObject({ code: 0 });
    await codes.db
      .collection(collectionName)
      .drop()
      .catch(() => undefined);

    const first = await runProcess(["scripts/admin.cjs", "ensure-indexes"], {});
    const second = await runProcess(
      ["scripts/admin.cjs", "ensure-indexes"],
      {},
    );

    expect(first.code).toBe(0);
    expect(second.code).toBe(0);
    const indexes = await readIndexes();
    expect(findIndex(indexes, { challenge_hash: 1 })?.unique).toBe(true);
    expect(findIndex(indexes, { token_hash: 1 })?.unique).toBe(true);
    expect(findIndex(indexes, { id: 1 })?.unique).toBe(true);
    expect(findIndex(indexes, { email: 1, created_at: 1 })).toBeDefined();
    expect(findIndex(indexes, { expires_at: 1 })?.expireAfterSeconds).toBe(
      24 * 60 * 60,
    );
  }, 240000);
});
