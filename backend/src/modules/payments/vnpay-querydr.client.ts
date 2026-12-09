// Tầng tích hợp cổng thanh toán – US-68 bước 7: gọi QUERYDR của VNPAY Sandbox (POST JSON tới VNPAY_API_URL) để hỏi
// kết quả một attempt khi IPN chậm/mất. Ký request và kiểm chữ ký phản hồi theo tài liệu [V4] (chuỗi nối bằng "|").
// Luôn gọi NGOÀI MongoDB transaction (spec mục 5). Không log body, chữ ký hay dữ liệu ngân hàng.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { GatewayReceipt } from './gateway-callback.types';
import { PaymentAttempt } from './schemas/payment-attempt.schema';
import { VnpayConfig } from './vnpay.config';
import { toGatewayReceipt } from './vnpay-receipt.mapper';
import { formatVnpayDate } from './vnpay-signer';

// [V4]: thứ tự field trong chuỗi checksum của request và của phản hồi QUERYDR.
const REQUEST_HASH_FIELDS = ['vnp_RequestId', 'vnp_Version', 'vnp_Command', 'vnp_TmnCode', 'vnp_TxnRef',
  'vnp_TransactionDate', 'vnp_CreateDate', 'vnp_IpAddr', 'vnp_OrderInfo'];
const RESPONSE_HASH_FIELDS = ['vnp_ResponseId', 'vnp_Command', 'vnp_ResponseCode', 'vnp_Message', 'vnp_TmnCode', 'vnp_TxnRef',
  'vnp_Amount', 'vnp_BankCode', 'vnp_PayDate', 'vnp_TransactionNo', 'vnp_TransactionType', 'vnp_TransactionStatus',
  'vnp_OrderInfo', 'vnp_PromotionCode', 'vnp_PromotionAmount'];

// Chờ cổng tối đa 10 giây; quá hạn coi như chưa biết kết quả (US-68-TC17).
const TIMEOUT_MS = 10_000;
// IP của máy chủ gọi API (server-to-server).
const SERVER_IP = '127.0.0.1';

@Injectable()
export class VnpayQuerydrClient {
  // Trả GatewayReceipt khi cổng tra cứu được giao dịch và phản hồi đúng chữ ký, đúng merchant, đúng attempt.
  // Mọi trường hợp khác (lỗi mạng, timeout, sai chữ ký, mã 91 không tìm thấy, 99…) → null = CHƯA BIẾT, không phải thất bại.
  async query(vnpay: VnpayConfig, attempt: PaymentAttempt, now: Date): Promise<GatewayReceipt | null> {
    // US-68-TC16: TxnRef = merchant_ref; TransactionDate = vnp_CreateDate đã gửi lúc tạo URL; CreateDate = giờ server GMT+7.
    const request: Record<string, string> = {
      vnp_RequestId: randomBytes(16).toString('hex'), // 32 ký tự chữ số hex, mỗi lần một mã
      vnp_Version: '2.1.0', vnp_Command: 'querydr', vnp_TmnCode: vnpay.tmnCode, vnp_TxnRef: attempt.merchant_ref,
      vnp_OrderInfo: 'Truy van ket qua thanh toan',
      vnp_TransactionDate: attempt.create_date, vnp_CreateDate: formatVnpayDate(now), vnp_IpAddr: SERVER_IP,
    };
    request.vnp_SecureHash = this.checksum(REQUEST_HASH_FIELDS, request, vnpay.hashSecret);

    let body: unknown;
    try {
      const response = await fetch(vnpay.apiUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request), signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) return null;
      body = await response.json();
    } catch {
      return null; // US-68-TC17: lỗi mạng/timeout/phản hồi không phải JSON
    }

    const fields = toStringFields(body);
    if (!fields) return null;
    // US-68-TC17: phản hồi sai chữ ký thì không tin, kể cả khi báo thành công.
    if (!this.sameHash(this.checksum(RESPONSE_HASH_FIELDS, fields, vnpay.hashSecret), fields.vnp_SecureHash ?? '')) return null;
    // Phải đúng merchant và đúng attempt đã hỏi.
    if (fields.vnp_TmnCode !== vnpay.tmnCode || fields.vnp_TxnRef !== attempt.merchant_ref) return null;
    // vnp_ResponseCode của QUERYDR là kết quả TRA CỨU: chỉ 00 mới có thông tin giao dịch (91 không tìm thấy, 99 lỗi…).
    if (fields.vnp_ResponseCode !== '00') return null;
    return toGatewayReceipt(fields, 'QUERYDR');
  }

  // [V4]: nối giá trị các field theo đúng thứ tự bằng "|" (thiếu → chuỗi rỗng) rồi HMAC-SHA512 hex.
  private checksum(order: string[], fields: Record<string, string>, secret: string): string {
    const data = order.map(key => fields[key] ?? '').join('|');
    return createHmac('sha512', secret).update(Buffer.from(data, 'utf-8')).digest('hex');
  }

  private sameHash(expected: string, received: string): boolean {
    const a = Buffer.from(expected, 'utf-8'), b = Buffer.from(received.toLowerCase(), 'utf-8');
    return a.length === b.length && timingSafeEqual(a, b);
  }
}

// Chỉ nhận object phẳng có giá trị chuỗi; field khác kiểu bị bỏ qua (coi như thiếu).
function toStringFields(body: unknown): Record<string, string> | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(body)) if (typeof value === 'string') fields[key] = value;
  return fields;
}
