// Tầng nghiệp vụ – US-68 bước 7: đọc trạng thái lần thanh toán VNPAY cho Member (chỉ attempt của mình)
// và hàng đợi đối soát cho Staff/Admin. Chỉ trả field của hợp đồng, không trả dữ liệu cổng/ngân hàng (spec mục 5, TC18).
import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { ApplicationError } from '../../common/errors/application-error';
import { ServerClock } from '../../common/utils/business-date';
import { fromVndDecimal } from '../../common/utils/vnd-money';
import { RefundsService } from '../refunds/refunds.service';
import { PaymentAttemptsRepository } from './payment-attempts.repository';
import { PaymentsQueryRepository } from './payments-query.repository';
import { ReconciliationCasesRepository } from './reconciliation-cases.repository';
import { parseAttemptId } from './vnpay-reconcile.service';

// Hàng đợi hiện tối đa 200 dòng (đồ án: đủ cho Sandbox).
const QUEUE_LIMIT = 200;

export interface AttemptView {
  attemptId: string;
  status: string; // trạng thái attempt: CREATED/PENDING/UNKNOWN/SUCCEEDED/FAILED/EXPIRED
  transactionStatus: string; // PENDING = "Đang xác minh" trên UI; SETTLED = đã thu
  applicationState: "APPLIED" | "UNAPPLIED" | "NONE"; // tiền cổng đã áp dụng cho giao dịch, chưa áp dụng (muộn/thừa), hay chưa có tiền
  refundState?: string; // chỉ có khi tiền UNAPPLIED đã có nghĩa vụ hoàn
  expiresAt: string;
  // US-68 D28: để trang kết quả biết nhắc gì sau khi trả xong.
  sourceType: "ORDER" | "SERVICE"; // ORDER = đơn bán lẻ WEBSITE; SERVICE = đăng ký/gia hạn/nâng cấp gói
  orderCode: string | null; // mã đơn ORD-… (null khi SERVICE)
  pickupLocation: string | null; // quầy nhận hàng của đơn (null khi SERVICE)
}

@Injectable()
export class PaymentAttemptsService {
  constructor(
    private readonly attempts: PaymentAttemptsRepository,
    private readonly cases: ReconciliationCasesRepository,
    private readonly query: PaymentsQueryRepository,
    private readonly refunds: RefundsService,
    private readonly clock: ServerClock,
  ) {}

  // US-68-TC05, TC18: GET /me/payment-attempts/:id – attempt của người khác hoặc không tồn tại đều 404 (không IDOR).
  async viewOwn(accountId: string, id: string): Promise<AttemptView> {
    const attempt = await this.attempts.findById(parseAttemptId(id));
    if (!attempt || !attempt.owner_account_id.equals(new Types.ObjectId(accountId))) {
      throw new ApplicationError(404, "NOT_FOUND", "Không tìm thấy lần thanh toán");
    }
    const transaction = await this.query.transaction(attempt.transaction_id);
    if (!transaction) throw new Error("US68_ATTEMPT_WITHOUT_TRANSACTION");
    // Khoản tiền đã ghi nhận cho lần thanh toán này, chưa có thì là null.
    const payment = await this.query.paymentOfAttempt(attempt._id);
    // US-68-TC05 (D28): giao dịch RETAIL là đơn WEBSITE → kèm mã đơn và quầy nhận; GYM/PT là gói tập.
    const order = transaction.kind === "RETAIL" ? await this.query.orderOfTransaction(transaction._id) : null;
    const view: AttemptView = {
      attemptId: attempt._id.toHexString(),
      status: attempt.status,
      transactionStatus: transaction.status,
      applicationState: payment ? (payment.allocation_status ?? "APPLIED") : "NONE",
      expiresAt: attempt.expires_at.toISOString(),
      sourceType: transaction.kind === "RETAIL" ? "ORDER" : "SERVICE",
      orderCode: order?.code ?? null,
      pickupLocation: order?.pickup_location_snapshot ?? null,
    };
    // Tiền đã vào nhưng không dùng được cho giao dịch thì cho khách biết việc hoàn tiền tới đâu.
    if (payment?.allocation_status === "UNAPPLIED") {
      const refundState = await this.refunds.gatewayRefundStatus(payment._id);
      if (refundState) view.refundState = refundState;
    }
    return view;
  }

  // US-68-TC18: GET /payment-attempts?reconciliation=open – attempt chưa rõ đã quá lịch/hết hạn/MANUAL và attempt có case OPEN.
  async reconciliationQueue() {
    const now = this.clock.now();
    // Lấy các hồ sơ đang mở, rồi lấy các lần thanh toán cần xử lý (gồm cả những lần có hồ sơ đó).
    const openCases = await this.cases.listOpen(QUEUE_LIMIT);
    const rows = await this.attempts.findReconciliationQueue(
      now,
      openCases.map((item) => item.attempt_id),
      QUEUE_LIMIT,
    );
    const items = rows.map((attempt) => ({
      attemptId: attempt._id.toHexString(),
      transactionId: attempt.transaction_id.toHexString(),
      status: attempt.status,
      reconciliationState: attempt.reconciliation_state,
      reconcileCount: attempt.reconcile_count,
      nextReconcileAt: attempt.next_reconcile_at?.toISOString() ?? null,
      expiresAt: attempt.expires_at.toISOString(),
      expectedAmount: fromVndDecimal(attempt.expected_amount),
      openCases: openCases
        .filter((item) => item.attempt_id.equals(attempt._id))
        .map((item) => ({
          caseId: item._id.toHexString(),
          cause: item.cause,
          paymentId: item.payment_id?.toHexString() ?? null,
          createdAt: item.created_at.toISOString(),
        })),
    }));
    return { items, asOf: now.toISOString() };
  }
}
