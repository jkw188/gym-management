// Tầng tích hợp cổng thanh toán – US-68 bước 7, 10: tiện ích ký/kiểm chữ ký cho API merchant VNPAY (QUERYDR, REFUND).
// Theo tài liệu [V4]: nối giá trị các field theo đúng thứ tự bằng "|" rồi HMAC-SHA512 hex.
import { createHmac, timingSafeEqual } from "node:crypto";

// Thiếu field → chuỗi rỗng.
export function apiChecksum(
  order: string[],
  fields: Record<string, string>,
  secret: string,
): string {
  const data = order.map((key) => fields[key] ?? "").join("|");
  return createHmac("sha512", secret)
    .update(Buffer.from(data, "utf-8"))
    .digest("hex");
}

// So chữ ký bằng timingSafeEqual để không lộ thông tin qua thời gian so sánh.
export function sameHash(expected: string, received: string): boolean {
  const a = Buffer.from(expected, "utf-8"),
    b = Buffer.from(received.toLowerCase(), "utf-8");
  return a.length === b.length && timingSafeEqual(a, b);
}

// Chỉ nhận object phẳng có giá trị chuỗi; field khác kiểu bị bỏ qua (coi như thiếu).
export function toStringFields(body: unknown): Record<string, string> | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(body))
    if (typeof value === "string") fields[key] = value;
  return fields;
}
