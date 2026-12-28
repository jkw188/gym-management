// Tầng nghiệp vụ – US-68 bước 5: nhận IPN VNPAY – kiểm chữ ký TRƯỚC mọi xử lý, đổi query thành GatewayReceipt,
// gọi GatewayCallbackService.apply rồi đổi kết quả sang {RspCode, Message} theo bảng của VNPAY (spec mục 5 API).
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GatewayCallbackService } from './gateway-callback.service';
import { CallbackResult } from './gateway-callback.types';
import { VnpayConfig } from './vnpay.config';
import { toGatewayReceipt } from './vnpay-receipt.mapper';
import { verifyQuery } from './vnpay-signer';

export interface IpnResponse {
  RspCode: string;
  Message: string;
}

const RSP = {
  confirmed: { RspCode: "00", Message: "Confirm Success" },
  notFound: { RspCode: "01", Message: "Order not found" },
  alreadyConfirmed: { RspCode: "02", Message: "Order already confirmed" },
  invalidAmount: { RspCode: "04", Message: "Invalid amount" },
  invalidSignature: { RspCode: "97", Message: "Invalid signature" },
  unknownError: { RspCode: "99", Message: "Unknown error" },
} satisfies Record<string, IpnResponse>;

// RECORDED (FAILED/PENDING/UNKNOWN/case đã ghi bền vững) cũng trả 00: hệ thống đã nhận và lưu kết quả,
// phần chưa rõ sẽ do QUERYDR đối soát (bước 7), không cần VNPAY gửi lại.
const RESPONSE_OF: Record<CallbackResult, IpnResponse> = {
  CONFIRMED: RSP.confirmed,
  RECORDED: RSP.confirmed,
  ALREADY_CONFIRMED: RSP.alreadyConfirmed,
  NOT_FOUND: RSP.notFound,
  INVALID_AMOUNT: RSP.invalidAmount,
};

@Injectable()
export class VnpayIpnService {
  private readonly logger = new Logger(VnpayIpnService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly callbacks: GatewayCallbackService,
  ) {}

  // VNPAY gọi vào đây để báo kết quả: kiểm chữ ký trước, sai chữ ký thì từ chối.
  async handle(query: Record<string, unknown>): Promise<IpnResponse> {
    // Chưa cấu hình VNPAY thì trả lỗi 99.
    const vnpay = this.config.get<VnpayConfig | null>("vnpay");
    if (!vnpay) return RSP.unknownError;
    // US-68-TC08: sai/thiếu chữ ký, field lặp hoặc sửa dữ liệu sau khi ký → 97, không đọc tiếp.
    if (!verifyQuery(query, vnpay.hashSecret)) return RSP.invalidSignature;
    // Query đã qua verifyQuery nên mọi giá trị là chuỗi.
    const receipt = toGatewayReceipt(query as Record<string, string>, "IPN");
    if (!receipt) return RSP.unknownError;
    try {
      // Áp dụng kết quả vào giao dịch rồi đổi sang mã trả lời của VNPAY.
      return RESPONSE_OF[await this.callbacks.apply(receipt)];
    } catch (error) {
      // US-68-TC15: lỗi trước commit đã rollback hết → 99 để VNPAY gửi lại. Chỉ log tên lỗi, không log query/chữ ký.
      this.logger.error(`IPN VNPAY lỗi, trả 99: ${error instanceof Error ? error.message : "không rõ"}`);
      return RSP.unknownError;
    }
  }
}
