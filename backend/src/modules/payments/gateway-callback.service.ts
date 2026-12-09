// Tầng nghiệp vụ – US-68 bước 5: GatewayCallbackService.apply – hàm DUY NHẤT áp dụng kết quả cổng VNPAY (IPN, sau này QUERYDR).
// Kiểm merchant/attempt/số tiền, phân loại kết quả, áp dụng tiền cho gói REGISTER qua hàm settle dùng chung với Staff (spec F05, F06, F09, F11).
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClientSession, MongoServerError } from 'mongodb';
import { ServerClock } from '../../common/utils/business-date';
import { fromVndDecimal } from '../../common/utils/vnd-money';
import { DataGuardsService } from '../../infrastructure/transaction/data-guards.service';
import { TransactionRunner } from '../../infrastructure/transaction/transaction-runner';
import { CallbackResult, GatewayOutcome, GatewayReceipt } from './gateway-callback.types';
import { AttemptOutcomeUpdate, PaymentAttemptsRepository } from './payment-attempts.repository';
import { PaymentsQueryRepository } from './payments-query.repository';
import { ReconciliationCasesRepository } from './reconciliation-cases.repository';
import { OPEN_ATTEMPT_STATUSES, PaymentAttempt } from './schemas/payment-attempt.schema';
import { SettlementRepository } from './settlement.repository';
import { SettlementService } from './settlement.service';
import { VnpayConfig } from './vnpay.config';

// Spec D07 (1.4-kit): mã vnp_ResponseCode là thất bại CHẮC CHẮN (không có tiền), chỉ khi đi kèm TransactionStatus 02.
// Mã khác (07 nghi ngờ, 99…) là UNKNOWN.
// 24 khách hủy, 11 hết hạn, 51 không đủ số dư, 65 vượt hạn mức, 75 ngân hàng bảo trì, 79/13 sai mật khẩu/OTP,
// 12 thẻ bị khóa, 09 thẻ chưa đăng ký Internet Banking, 10 xác thực sai quá 3 lần.
const FAILURE_RESPONSE_CODES = ['24', '11', '51', '65', '75', '79', '12', '13', '09', '10'];

// Worker đối soát (bước 7) gọi QUERYDR lần đầu sau 1 phút (spec mục 5: backoff 1, 5, 15 phút).
const FIRST_RECONCILE_DELAY_MS = 60 * 1000;

// US-68-F11: phân loại kết quả cổng.
export function classifyOutcome(responseCode: string, transactionStatus: string): GatewayOutcome {
  // F05: chỉ khi CẢ HAI mã là 00 mới là có tiền.
  if (responseCode === '00' && transactionStatus === '00') return 'SUCCESS';
  // TransactionStatus 01: giao dịch chưa hoàn tất, cổng còn đang xử lý.
  if (transactionStatus === '01') return 'PENDING';
  // Chỉ FAILURE khi cổng báo giao dịch lỗi (TransactionStatus 02) VÀ mã thuộc danh sách thất bại chắc chắn (D07).
  if (transactionStatus === '02' && FAILURE_RESPONSE_CODES.includes(responseCode)) return 'FAILURE';
  // Còn lại: 04 (đảo, khách đã bị trừ tiền), 05, 06, 07, 09 hoặc mã mâu thuẫn (00 + 02, 07 + 00…) → chưa biết có tiền hay không.
  return 'UNKNOWN';
}

@Injectable()
export class GatewayCallbackService {
  constructor(private readonly config: ConfigService, private readonly transactions: TransactionRunner,
    private readonly guards: DataGuardsService, private readonly clock: ServerClock,
    private readonly attempts: PaymentAttemptsRepository, private readonly cases: ReconciliationCasesRepository,
    private readonly query: PaymentsQueryRepository, private readonly settlementData: SettlementRepository,
    private readonly settlement: SettlementService) {}

  // Gọi SAU khi nơi nhận (IPN/QUERYDR) đã kiểm chữ ký. Trả kết quả chỉ khi đã commit (F09: không ack trước rồi mới ghi).
  async apply(receipt: GatewayReceipt): Promise<CallbackResult> {
    const vnpay = this.config.get<VnpayConfig | null>('vnpay');
    if (!vnpay) throw new Error('VNPAY_NOT_CONFIGURED');
    // US-68-TC08, TC24: receipt của merchant khác cấu hình không phải đơn của hệ thống này.
    if (receipt.merchantCode !== vnpay.tmnCode) return 'NOT_FOUND';
    try {
      return await this.transactions.run(session => this.applyWithinSession(session, vnpay, receipt));
    } catch (error) {
      // US-68-TC09: hai callback cùng receipt chạy đua, unique reference chặn bên thua → coi như đã ghi.
      if (error instanceof MongoServerError && error.code === 11000 && error.keyPattern?.reference === 1) return 'ALREADY_CONFIRMED';
      throw error;
    }
  }

  private async applyWithinSession(session: ClientSession, vnpay: VnpayConfig, receipt: GatewayReceipt): Promise<CallbackResult> {
    const found = await this.attempts.findByMerchantRef(vnpay.environment, vnpay.tmnCode, receipt.merchantRef, session);
    if (!found) return 'NOT_FOUND';
    const route = await this.query.transaction(found.transaction_id, session);
    if (!route?.member_id) throw new Error('US68_ATTEMPT_WITHOUT_TRANSACTION');
    // US-68-F09: khóa member → transaction theo EN-02 rồi đọc lại attempt dưới khóa.
    await this.guards.acquire(session, { members: [route.member_id], transactions: [route._id] });
    const attempt = (await this.attempts.findById(found._id, session))!;
    const now = this.clock.now();
    const outcome = classifyOutcome(receipt.responseCode, receipt.transactionStatus);

    // US-68-F08, TC09: mỗi khoản thu cổng có một reference duy nhất; đã có payment → báo 02, không ghi thêm.
    const reference = receipt.transactionNo ? `VNPAY:${vnpay.environment}:${vnpay.tmnCode}:${receipt.transactionNo}` : undefined;
    if (reference && await this.settlementData.paymentExistsByReference(reference, session)) return 'ALREADY_CONFIRMED';

    // US-68-TC08: số tiền hoặc tiền tệ lệch → không áp dụng tiền, mở case cho Staff.
    const amountMatches = receipt.amount === fromVndDecimal(attempt.expected_amount);
    const currencyMatches = receipt.currency === undefined || receipt.currency === 'VND';
    if (!amountMatches || !currencyMatches) {
      await this.cases.openOnce(attempt._id, 'AMOUNT_MISMATCH', now, session);
      return 'INVALID_AMOUNT';
    }

    if (!isOpen(attempt)) {
      // Attempt đã kết thúc: báo lại kết quả không có tiền thì coi như đã ghi.
      if (outcome !== 'SUCCESS') return 'ALREADY_CONFIRMED';
      // Có tiền nhưng attempt đã kết thúc (tiền muộn) thuộc bước 6 (UNAPPLIED + refund + case).
      // Chưa làm thì KHÔNG ack (lỗi → RspCode 99) để VNPAY gửi lại, không làm mất dấu tiền.
      throw new Error('US68_LATE_GATEWAY_PAYMENT_NOT_SUPPORTED_YET');
    }

    // US-68-F11, TC17: thất bại chắc chắn → FAILED, giải phóng slot để Member tạo attempt mới.
    if (outcome === 'FAILURE') {
      await this.markAttempt(attempt, { status: 'FAILED', reconciliation_state: 'NONE' }, session);
      return 'RECORDED';
    }
    // US-68-TC17: đang xử lý/nghi ngờ/mâu thuẫn → giữ slot, lên lịch đối soát QUERYDR.
    if (outcome === 'PENDING' || outcome === 'UNKNOWN') {
      await this.scheduleReconcile(attempt, outcome, now, session);
      return 'RECORDED';
    }

    // SUCCESS. Spec mục 5: thiếu/sai vnp_PayDate thì không lấy giờ nhận callback làm paid_at → đối soát + case MISSING_PAY_DATE.
    if (!receipt.payDate) {
      await this.scheduleReconcile(attempt, 'UNKNOWN', now, session);
      await this.cases.openOnce(attempt._id, 'MISSING_PAY_DATE', now, session);
      return 'RECORDED';
    }
    // Thiếu/sai vnp_TransactionNo thì không có reference duy nhất để ghi payment → đối soát + case UNKNOWN_OUTCOME.
    if (!reference) {
      await this.scheduleReconcile(attempt, 'UNKNOWN', now, session);
      await this.cases.openOnce(attempt._id, 'UNKNOWN_OUTCOME', now, session);
      return 'RECORDED';
    }
    const transaction = (await this.query.transaction(attempt.transaction_id, session))!;
    const sale = await this.query.sale(transaction._id, session);
    // Bước 5 chỉ áp dụng cho gói REGISTER còn PENDING. Nguồn đã hủy/đã thu (tiền muộn/thừa) thuộc bước 6 → chưa ack.
    if (transaction.status !== 'PENDING' || !sale || sale.operation !== 'REGISTER') {
      throw new Error('US68_LATE_GATEWAY_PAYMENT_NOT_SUPPORTED_YET');
    }

    // US-68-TC06, F06: cùng hàm settle với Staff – payment APPLIED SYSTEM, invoice, kích hoạt gói, SETTLED, thông báo trong một session.
    const paidAt = receipt.payDate, amount = receipt.amount!, bankCode = receipt.bankCode;
    await this.settlement.settleServiceSaleWithinSession(session, transaction, sale, async verifiedAt => ({
      method: 'VNPAY', reference, amount, paidAt, verifiedAt, actor: { type: 'SYSTEM' },
      providerTransactionNo: receipt.transactionNo, providerAttemptId: attempt._id, providerBankCode: bankCode,
    }));
    await this.markAttempt(attempt, { status: 'SUCCEEDED', reconciliation_state: 'NONE' }, session);
    return 'CONFIRMED';
  }

  private async scheduleReconcile(attempt: PaymentAttempt, status: 'PENDING' | 'UNKNOWN', now: Date, session: ClientSession) {
    await this.markAttempt(attempt, { status, reconciliation_state: 'SCHEDULED',
      next_reconcile_at: new Date(now.getTime() + FIRST_RECONCILE_DELAY_MS) }, session);
  }

  private async markAttempt(attempt: PaymentAttempt, update: AttemptOutcomeUpdate, session: ClientSession) {
    // Đã khóa transaction nên version không đổi giữa lúc đọc và lúc ghi; khác thì là lỗi dữ liệu → rollback.
    if (!await this.attempts.updateOutcome(attempt._id, attempt.version, update, session)) throw new Error('US68_ATTEMPT_VERSION_CHANGED');
  }
}

function isOpen(attempt: PaymentAttempt): boolean {
  return (OPEN_ATTEMPT_STATUSES as readonly string[]).includes(attempt.status);
}
