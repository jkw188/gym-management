// Tầng cấu hình – US-68 bước 1: đọc biến môi trường VNPAY, CHỈ cho phép VNPAY Sandbox.
// Thiếu mã merchant hoặc secret thì trả null (tắt VNPAY); cấu hình trỏ sang production thì báo lỗi, không khởi động.
import { ConfigurationError } from '../../config/configuration-error';

// Host duy nhất được phép cho cả URL thanh toán và URL QUERYDR/REFUND (spec US-68 mục 4).
const SANDBOX_HOST = "sandbox.vnpayment.vn";
const MAX_EXPIRE_MINUTES = 15;

export type VnpayConfig = {
  tmnCode: string;
  hashSecret: string;
  payUrl: string;
  apiUrl: string;
  returnUrl: string;
  frontendResultUrl: string;
  expireMinutes: number;
  environment: "SANDBOX";
};

// Đọc cấu hình VNPAY; thiếu mã merchant hoặc khóa thì trả null (tắt VNPAY).
export function readVnpayConfig(env: NodeJS.ProcessEnv): VnpayConfig | null {
  const tmnCode = env.VNPAY_TMN_CODE?.trim() ?? "";
  const hashSecret = env.VNPAY_HASH_SECRET?.trim() ?? "";
  // Thiếu một trong hai → tắt VNPAY; API sẽ trả 503 VNPAY_NOT_CONFIGURED (làm ở bước sau).
  if (!tmnCode || !hashSecret) return null;

  // Chỉ ghi TÊN biến sai, không ghi giá trị (để không lộ secret ra log).
  const invalid: string[] = [];

  // US-68-TC24: môi trường khác SANDBOX bị từ chối.
  const environment = env.VNPAY_ENVIRONMENT?.trim() || "SANDBOX";
  if (environment !== "SANDBOX") invalid.push("VNPAY_ENVIRONMENT");

  // US-68-TC24: URL thanh toán và URL API phải là https://sandbox.vnpayment.vn (so đúng cả host, không so chuỗi con).
  const payUrl = env.VNPAY_PAY_URL?.trim() ?? "";
  if (!isSandboxUrl(payUrl)) invalid.push("VNPAY_PAY_URL");
  const apiUrl = env.VNPAY_API_URL?.trim() ?? "";
  if (!isSandboxUrl(apiUrl)) invalid.push("VNPAY_API_URL");

  // Hai URL của mình: backend nhận Return và trang kết quả frontend.
  const returnUrl = env.VNPAY_RETURN_URL?.trim() ?? "";
  if (!isHttpUrl(returnUrl)) invalid.push("VNPAY_RETURN_URL");
  const frontendResultUrl = env.VNPAY_FRONTEND_RESULT_URL?.trim() ?? "";
  if (!isHttpUrl(frontendResultUrl)) invalid.push("VNPAY_FRONTEND_RESULT_URL");

  // Hạn URL thanh toán: số phút nguyên từ 1 đến 15 (spec US-68-F02).
  const expireText = env.VNPAY_EXPIRE_MINUTES?.trim() || String(MAX_EXPIRE_MINUTES);
  const expireMinutes = Number(expireText);
  if (!/^\d+$/.test(expireText) || expireMinutes < 1 || expireMinutes > MAX_EXPIRE_MINUTES) invalid.push("VNPAY_EXPIRE_MINUTES");

  if (invalid.length) throw new ConfigurationError(`Invalid environment variables: ${invalid.join(", ")}`);
  return { tmnCode, hashSecret, payUrl, apiUrl, returnUrl, frontendResultUrl, expireMinutes, environment: "SANDBOX" };
}

// Đúng giao thức https và đúng host sandbox; "sandbox.vnpayment.vn.evil.com" có host khác nên bị loại.
function isSandboxUrl(text: string): boolean {
  try {
    // new URL ném lỗi khi chuỗi không phải địa chỉ, lúc đó trả false ở catch.
    const url = new URL(text);
    return url.protocol === "https:" && url.hostname === SANDBOX_HOST;
  } catch {
    return false;
  }
}

// Kiểm tra chuỗi là địa chỉ http/https hợp lệ.
function isHttpUrl(text: string): boolean {
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
