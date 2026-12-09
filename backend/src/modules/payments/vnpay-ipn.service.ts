// Tầng nghiệp vụ – US-68 bước 5: nhận IPN VNPAY – kiểm chữ ký TRƯỚC mọi xử lý, đổi query thành GatewayReceipt,
// gọi GatewayCallbackService.apply rồi đổi kết quả sang {RspCode, Message} theo bảng của VNPAY (spec mục 5 API).
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GatewayCallbackService } from './gateway-callback.service';
import { CallbackResult, GatewayReceipt } from './gateway-callback.types';
import { VnpayConfig } from './vnpay.config';
import { fromVnpayAmount, parseVnpayDate, verifyQuery } from './vnpay-signer';

export interface IpnResponse { RspCode: string; Message: string }

const RSP = {
  confirmed: { RspCode: '00', Message: 'Confirm Success' },
  notFound: { RspCode: '01', Message: 'Order not found' },
  alreadyConfirmed: { RspCode: '02', Message: 'Order already confirmed' },
  invalidAmount: { RspCode: '04', Message: 'Invalid amount' },
  invalidSignature: { RspCode: '97', Message: 'Invalid signature' },
  unknownError: { RspCode: '99', Message: 'Unknown error' },
} satisfies Record<string, IpnResponse>;

// RECORDED (FAILED/PENDING/UNKNOWN/case đã ghi bền vững) cũng trả 00: hệ thống đã nhận và lưu kết quả,
// phần chưa rõ sẽ do QUERYDR đối soát (bước 7), không cần VNPAY gửi lại.
const RESPONSE_OF: Record<CallbackResult, IpnResponse> = {
  CONFIRMED: RSP.confirmed, RECORDED: RSP.confirmed, ALREADY_CONFIRMED: RSP.alreadyConfirmed,
  NOT_FOUND: RSP.notFound, INVALID_AMOUNT: RSP.invalidAmount,
};

@Injectable()
export class VnpayIpnService {
  private readonly logger = new Logger(VnpayIpnService.name);

  constructor(private readonly config: ConfigService, private readonly callbacks: GatewayCallbackService) {}

  async handle(query: Record<string, unknown>): Promise<IpnResponse> {
    const vnpay = this.config.get<VnpayConfig | null>('vnpay');
    if (!vnpay) return RSP.unknownError;
    // US-68-TC08: sai/thiếu chữ ký, field lặp hoặc sửa dữ liệu sau khi ký → 97, không đọc tiếp.
    if (!verifyQuery(query, vnpay.hashSecret)) return RSP.invalidSignature;
    const receipt = toReceipt(query as Record<string, string>);
    if (!receipt) return RSP.unknownError;
    try {
      return RESPONSE_OF[await this.callbacks.apply(receipt)];
    } catch (error) {
      // US-68-TC15: lỗi trước commit đã rollback hết → 99 để VNPAY gửi lại. Chỉ log tên lỗi, không log query/chữ ký.
      this.logger.error(`IPN VNPAY lỗi, trả 99: ${error instanceof Error ? error.message : 'không rõ'}`);
      return RSP.unknownError;
    }
  }
}

// Query đã qua verifyQuery nên mọi giá trị là chuỗi. Thiếu field bắt buộc → null.
function toReceipt(query: Record<string, string>): GatewayReceipt | null {
  const { vnp_TmnCode, vnp_TxnRef, vnp_ResponseCode, vnp_TransactionStatus } = query;
  if (!vnp_TmnCode || !vnp_TxnRef || !vnp_ResponseCode || !vnp_TransactionStatus) return null;
  return {
    merchantCode: vnp_TmnCode, merchantRef: vnp_TxnRef,
    amount: toVnd(query.vnp_Amount), currency: query.vnp_CurrCode,
    responseCode: vnp_ResponseCode, transactionStatus: vnp_TransactionStatus,
    // Chỉ nhận mã có dạng hợp lệ để vừa với giới hạn độ dài trong schema payment.
    transactionNo: /^\d{1,50}$/.test(query.vnp_TransactionNo ?? '') && query.vnp_TransactionNo !== '0' ? query.vnp_TransactionNo : undefined,
    bankCode: /^[A-Za-z0-9_]{1,20}$/.test(query.vnp_BankCode ?? '') ? query.vnp_BankCode : undefined,
    payDate: parseVnpayDate(query.vnp_PayDate),
  };
}

// vnp_Amount sai định dạng → null, apply sẽ coi là lệch số tiền.
function toVnd(amount: string | undefined): string | null {
  try { return fromVnpayAmount(amount ?? ''); } catch { return null; }
}
