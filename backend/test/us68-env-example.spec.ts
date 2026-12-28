// Kiểm thử backend (Jest unit) – US-68 bước 11, Definition of Done: `.env.example` có đủ biến VNPAY,
// TMN_CODE/HASH_SECRET để trống (không secret trong repo) và URL chỉ trỏ tới Sandbox (spec mục Môi trường).
import { readFileSync } from "node:fs";
import { join } from "node:path";

const VNPAY_KEYS = [
  "VNPAY_TMN_CODE",
  "VNPAY_HASH_SECRET",
  "VNPAY_PAY_URL",
  "VNPAY_API_URL",
  "VNPAY_RETURN_URL",
  "VNPAY_FRONTEND_RESULT_URL",
  "VNPAY_EXPIRE_MINUTES",
  "VNPAY_ENVIRONMENT",
];

// Đọc .env.example thành bảng KEY → giá trị (bỏ dòng trống và comment).
function readEnvExample(): Map<string, string> {
  const text = readFileSync(join(__dirname, "..", ".env.example"), "utf-8");
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const index = trimmed.indexOf("=");
    values.set(trimmed.slice(0, index).trim(), trimmed.slice(index + 1).trim());
  }
  return values;
}

describe("US-68 bước 11 – .env.example cho VNPAY Sandbox", () => {
  const env = readEnvExample();

  it("US-68 DoD: .env.example khai báo đủ 8 biến VNPAY", () => {
    for (const key of VNPAY_KEYS) expect(env.has(key)).toBe(true);
  });

  it("US-68 DoD: VNPAY_TMN_CODE và VNPAY_HASH_SECRET để trống – không commit thông tin merchant", () => {
    expect(env.get("VNPAY_TMN_CODE")).toBe("");
    expect(env.get("VNPAY_HASH_SECRET")).toBe("");
  });

  it("US-68 DoD: URL cổng chỉ trỏ tới sandbox.vnpayment.vn và môi trường là SANDBOX", () => {
    expect(env.get("VNPAY_PAY_URL")).toMatch(
      /^https:\/\/sandbox\.vnpayment\.vn\//,
    );
    expect(env.get("VNPAY_API_URL")).toMatch(
      /^https:\/\/sandbox\.vnpayment\.vn\//,
    );
    expect(env.get("VNPAY_ENVIRONMENT")).toBe("SANDBOX");
  });
});
