// Tầng bảo mật dùng chung: các hàm tạo và kiểm mã OTP email, dùng cho quên mật khẩu (US-05) và đăng ký (US-01).
// Chỉ là hàm thuần (không đọc DB, không gửi thư); luật dùng mã khi nào nằm ở service của từng US.
import {
  createHash,
  createHmac,
  randomInt,
  timingSafeEqual,
} from "node:crypto";

// US-05-F02: OTP 6 chữ số từ bộ sinh số ngẫu nhiên an toàn, giữ số 0 ở đầu.
export function newOtp(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

// challenge_hash = SHA-256(challenge) dạng hex chữ thường, dùng để tìm lại bản ghi mã mà không lưu challenge thô.
export function hashChallenge(challenge: string): string {
  return createHash("sha256").update(challenge).digest("hex");
}

// token_hash = HMAC-SHA256(pepper, text) dạng hex chữ thường. Mỗi US tự ghép text (ví dụ "challenge|otp"),
// nên mã của US này không dùng được cho US khác.
export function hmacHex(pepper: string, text: string): string {
  return createHmac("sha256", pepper).update(text).digest("hex");
}

// So sánh hai hash hex bằng timingSafeEqual (constant-time): thời gian so sánh không cho biết đúng được bao nhiêu ký tự.
export function hashesMatch(storedHex: string, actualHex: string): boolean {
  const stored = Buffer.from(storedHex, "hex");
  const actual = Buffer.from(actualHex, "hex");
  return stored.length === actual.length && timingSafeEqual(stored, actual);
}
