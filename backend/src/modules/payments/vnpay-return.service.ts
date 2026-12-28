// Tầng nghiệp vụ – US-68 bước 7: Return URL VNPAY (trình duyệt Member quay về). Return KHÔNG quyết định đã thu (spec F04):
// chỉ tìm attempt, nhờ QUERYDR hỏi cổng (đường server-to-server) rồi trả địa chỉ trang kết quả frontend để redirect.
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApplicationError } from '../../common/errors/application-error';
import { PaymentAttemptsRepository } from './payment-attempts.repository';
import { OPEN_ATTEMPT_STATUSES } from './schemas/payment-attempt.schema';
import { VnpayConfig } from './vnpay.config';
import { VnpayReconcileService } from './vnpay-reconcile.service';
import { verifyQuery } from './vnpay-signer';

@Injectable()
export class VnpayReturnService {
  private readonly logger = new Logger(VnpayReturnService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly attempts: PaymentAttemptsRepository,
    private readonly reconcile: VnpayReconcileService,
  ) {}

  // Trả URL để redirect 302. US-68-TC18: chỉ về VNPAY_FRONTEND_RESULT_URL đã cấu hình; tham số lạ (returnUrl, next…) bị bỏ qua.
  async handle(query: Record<string, unknown>): Promise<string> {
    const vnpay = this.config.get<VnpayConfig | null>("vnpay");
    if (!vnpay)
      throw new ApplicationError(
        503,
        "VNPAY_NOT_CONFIGURED",
        "Thanh toán VNPAY chưa được cấu hình",
      );
    const result = new URL(vnpay.frontendResultUrl);

    // VNPAY chỉ ký các field vnp_*; field khác trên URL không thuộc chữ ký nên không được dùng.
    const vnpFields: Record<string, unknown> = {};
    for (const key of Object.keys(query))
      if (key.startsWith("vnp_")) vnpFields[key] = query[key];
    // US-68-TC05: sai chữ ký (Return giả mạo) → chỉ về trang kết quả, không tìm attempt, không hỏi cổng.
    if (!verifyQuery(vnpFields, vnpay.hashSecret)) return result.href;
    const fields = vnpFields as Record<string, string>;
    if (fields.vnp_TmnCode !== vnpay.tmnCode || !fields.vnp_TxnRef)
      return result.href;
    const attempt = await this.attempts.findByMerchantRef(
      vnpay.environment,
      vnpay.tmnCode,
      fields.vnp_TxnRef,
    );
    if (!attempt) return result.href;

    // Trang kết quả nhận attemptId rồi tự gọi GET /me/payment-attempts/:id (có kiểm chủ sở hữu) – không lộ dữ liệu người khác.
    result.searchParams.set("attempt", attempt._id.toHexString());
    // US-68-F04: vnp_ResponseCode=00 trên URL KHÔNG đổi SETTLED; chỉ QUERYDR (đã kiểm chữ ký) mới đi vào apply.
    // QUERYDR lỗi thì vẫn redirect; worker sẽ hỏi lại theo lịch.
    if ((OPEN_ATTEMPT_STATUSES as readonly string[]).includes(attempt.status)) {
      try {
        await this.reconcile.reconcileOnce(attempt);
      } catch {
        this.logger.warn(
          `attemptId=${attempt._id.toHexString()} code=VNPAY_RETURN_QUERY_FAILED`,
        );
      }
    }
    return result.href;
  }
}
