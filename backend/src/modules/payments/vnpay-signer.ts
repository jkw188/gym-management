// Tầng tích hợp cổng thanh toán – US-68 bước 1: ký và kiểm chữ ký VNPAY PAY 2.1.0 (HMAC-SHA512),
// đổi số tiền VND ↔ đơn vị VNPAY (×100) bằng BigInt, định dạng/đọc ngày yyyyMMddHHmmss theo GMT+7.
import { createHmac, timingSafeEqual } from "node:crypto";

const HASH_FIELDS = ["vnp_SecureHash", "vnp_SecureHashType"];
const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000; // Việt Nam luôn GMT+7, không có giờ mùa hè.

// Encode như form URL: encodeURIComponent rồi đổi khoảng trắng %20 thành + (quy tắc của VNPAY).
function encode(text: string): string {
  return encodeURIComponent(text).replace(/%20/g, "+");
}

// Chuỗi đem đi ký: bỏ giá trị rỗng và 2 field chữ ký, sắp key tăng dần, nối key=value bằng &.
function buildSignData(params: Record<string, string>): string {
  return Object.keys(params)
    .filter((key) => params[key] !== "" && !HASH_FIELDS.includes(key))
    .sort()
    .map((key) => `${encode(key)}=${encode(params[key])}`)
    .join("&");
}

// US-68-TC01: chữ ký HMAC-SHA512 dạng hex của bộ tham số.
export function signParams(
  params: Record<string, string>,
  secret: string,
): string {
  return createHmac("sha512", secret)
    .update(Buffer.from(buildSignData(params), "utf-8"))
    .digest("hex");
}

// US-68-TC01: URL thanh toán = URL cấu hình + chuỗi đã ký + vnp_SecureHash.
export function buildPaymentUrl(
  payUrl: string,
  params: Record<string, string>,
  secret: string,
): string {
  return `${payUrl}?${buildSignData(params)}&vnp_SecureHash=${signParams(params, secret)}`;
}

// US-68-TC08: kiểm chữ ký kết quả VNPAY gửi về (IPN/Return). Phải gọi TRƯỚC mọi xử lý khác.
// Query có field lặp (Express biến thành mảng) hoặc giá trị không phải chuỗi → coi là sai.
export function verifyQuery(
  query: Record<string, unknown>,
  secret: string,
): boolean {
  const params: Record<string, string> = {};
  for (const key of Object.keys(query)) {
    const value = query[key];
    if (typeof value !== "string") return false;
    params[key] = value;
  }
  const received = params.vnp_SecureHash;
  if (!received) return false;

  const expected = Buffer.from(signParams(params, secret), "utf-8");
  const actual = Buffer.from(received.toLowerCase(), "utf-8");
  // timingSafeEqual ném lỗi khi khác độ dài, nên so độ dài trước.
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

// US-68-F03: vnp_OrderInfo = "Thanh toan giao dich <mã giao dịch>", không dấu, chỉ chữ, số, khoảng trắng.
// encodeURIComponent để nguyên ! ' ( ) * ~ còn VNPAY thì encode, nên chuỗi có các ký tự này sẽ bị báo sai chữ ký.
// Mã TX-<hex> cũng bị bỏ dấu - để đúng "không ký tự đặc biệt" của F03 (ví dụ "Thanh toan giao dich TX6756…").
export function buildOrderInfo(transactionCode: string): string {
  const plain = `Thanh toan giao dich ${transactionCode}`
    .normalize("NFD") // tách chữ có dấu thành chữ gốc + dấu
    .replace(/[\u0300-\u036f]/g, "") // bỏ phần dấu
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
  return plain
    .replace(/[^A-Za-z0-9 ]/g, "") // bỏ mọi ký tự khác chữ, số, khoảng trắng
    .replace(/ +/g, " ")
    .trim();
}

// US-68-TC01: VND (chuỗi số nguyên dương) → số gửi VNPAY = VND × 100. Dùng BigInt, không dùng float.
export function toVnpayAmount(vnd: string): string {
  if (!/^[1-9]\d*$/.test(vnd))
    throw new Error("Số tiền VND phải là số nguyên dương");
  return (BigInt(vnd) * 100n).toString();
}

// US-68-TC08: vnp_Amount VNPAY trả về → VND. Phải là số nguyên dương chia hết cho 100.
export function fromVnpayAmount(amount: string): string {
  if (!/^[1-9]\d*$/.test(amount) || BigInt(amount) % 100n !== 0n)
    throw new Error("vnp_Amount không hợp lệ");
  return (BigInt(amount) / 100n).toString();
}

// US-68-TC01: Date → yyyyMMddHHmmss theo giờ Việt Nam, không phụ thuộc múi giờ của máy chạy server.
// Cộng 7 giờ rồi đọc bằng các hàm getUTC*.
export function formatVnpayDate(date: Date): string {
  const vn = new Date(date.getTime() + VIETNAM_OFFSET_MS);
  const two = (value: number) => String(value).padStart(2, "0");
  return (
    `${vn.getUTCFullYear()}${two(vn.getUTCMonth() + 1)}${two(vn.getUTCDate())}` +
    `${two(vn.getUTCHours())}${two(vn.getUTCMinutes())}${two(vn.getUTCSeconds())}`
  );
}

// US-68-TC08: đọc vnp_PayDate (giờ Việt Nam). Sai định dạng hoặc ngày không có thật → null,
// để nơi gọi mở case MISSING_PAY_DATE thay vì lấy giờ nhận callback.
export function parseVnpayDate(text: unknown): Date | null {
  if (typeof text !== "string") return null;
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(text);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  const date = new Date(
    Date.UTC(year, month - 1, day, hour, minute, second) - VIETNAM_OFFSET_MS,
  );
  // Date.UTC tự "tràn" tháng 13 thành tháng 1 năm sau; định dạng lại không khớp chuỗi gốc thì là ngày sai.
  if (formatVnpayDate(date) !== text) return null;
  return date;
}
