// Tầng nghiệp vụ – US-68 bước 5: GatewayCallbackService.apply – hàm DUY NHẤT áp dụng kết quả cổng VNPAY (IPN, sau này QUERYDR).
// Kiểm merchant/attempt/số tiền, phân loại kết quả, áp dụng tiền cho gói REGISTER qua hàm settle dùng chung với Staff (spec F05, F06, F09, F11).
// Bước 6: tiền muộn/thừa → payment UNAPPLIED + nghĩa vụ hoàn + case đối soát (F07, F08).
// Bước 7: QUERYDR dùng chung apply; ghi lịch đối soát backoff sau mỗi lần hỏi cổng.
// Bước 8: thêm RENEW/UPGRADE (settle gói) và đơn WEBSITE (settle bán lẻ US-45); tiền sau hạn quote/giữ hàng là tiền muộn.
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClientSession, MongoServerError } from 'mongodb';
import { Types } from 'mongoose';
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
import { toUnappliedPayment, VerifiedPayment } from './settlement.types';
import { RefundsService } from '../refunds/refunds.service';
import { OrdersRepository } from '../orders/orders.repository';
import { RetailSettlementService } from '../orders/retail-settlement.service';
import { VnpaySourceService } from './vnpay-source.service';
import { VnpayConfig } from './vnpay.config';

// Spec D07 (1.4-kit): mã vnp_ResponseCode là thất bại CHẮC CHẮN (không có tiền), chỉ khi đi kèm TransactionStatus 02.
// Mã khác (07 nghi ngờ, 99…) là UNKNOWN.
// 24 khách hủy, 11 hết hạn, 51 không đủ số dư, 65 vượt hạn mức, 75 ngân hàng bảo trì, 79/13 sai mật khẩu/OTP,
// 12 thẻ bị khóa, 09 thẻ chưa đăng ký Internet Banking, 10 xác thực sai quá 3 lần.
const FAILURE_RESPONSE_CODES = [
  "24",
  "11",
  "51",
  "65",
  "75",
  "79",
  "12",
  "13",
  "09",
  "10",
];

// Spec mục 5: worker hỏi QUERYDR theo backoff 1, 5, 15 phút rồi chuyển MANUAL.
// RECONCILE_BACKOFF_MS[n] = thời gian chờ trước lần hỏi thứ n+1 (n = số lần đã hỏi). Hết mảng → MANUAL.
const MINUTE_MS = 60 * 1000;
export const RECONCILE_BACKOFF_MS = [
  1 * MINUTE_MS,
  5 * MINUTE_MS,
  15 * MINUTE_MS,
];
const FIRST_RECONCILE_DELAY_MS = RECONCILE_BACKOFF_MS[0];

// US-68-F11: phân loại kết quả cổng.
export function classifyOutcome(
  responseCode: string,
  transactionStatus: string,
): GatewayOutcome {
  // F05: chỉ khi CẢ HAI mã là 00 mới là có tiền.
  if (responseCode === "00" && transactionStatus === "00") return "SUCCESS";
  // TransactionStatus 01: giao dịch chưa hoàn tất, cổng còn đang xử lý.
  if (transactionStatus === "01") return "PENDING";
  // Chỉ FAILURE khi cổng báo giao dịch lỗi (TransactionStatus 02) VÀ mã thuộc danh sách thất bại chắc chắn (D07).
  if (
    transactionStatus === "02" &&
    FAILURE_RESPONSE_CODES.includes(responseCode)
  )
    return "FAILURE";
  // Còn lại: 04 (đảo, khách đã bị trừ tiền), 05, 06, 07, 09 hoặc mã mâu thuẫn (00 + 02, 07 + 00…) → chưa biết có tiền hay không.
  return "UNKNOWN";
}

// US-68-D14 (bước 7): QUERYDR – vnp_ResponseCode chỉ là mã TRA CỨU (client đã lọc, chỉ 00 mới tới đây),
// nên kết quả thanh toán đọc từ vnp_TransactionStatus: 00 có tiền, 01 đang xử lý, 02 giao dịch lỗi (không có tiền),
// còn lại (04 đảo, 05, 06, 07 nghi ngờ…) chưa biết. IPN vẫn dùng classifyOutcome (luật D07).
export function classifyQuerydrOutcome(
  transactionStatus: string,
): GatewayOutcome {
  if (transactionStatus === "00") return "SUCCESS";
  if (transactionStatus === "01") return "PENDING";
  if (transactionStatus === "02") return "FAILURE";
  return "UNKNOWN";
}

@Injectable()
export class GatewayCallbackService {
  constructor(
    private readonly config: ConfigService,
    private readonly transactions: TransactionRunner,
    private readonly guards: DataGuardsService,
    private readonly clock: ServerClock,
    private readonly attempts: PaymentAttemptsRepository,
    private readonly cases: ReconciliationCasesRepository,
    private readonly query: PaymentsQueryRepository,
    private readonly settlementData: SettlementRepository,
    private readonly settlement: SettlementService,
    private readonly refunds: RefundsService,
    private readonly sources: VnpaySourceService,
    private readonly orders: OrdersRepository,
    private readonly retail: RetailSettlementService,
  ) {}

  // Gọi SAU khi nơi nhận (IPN/QUERYDR) đã kiểm chữ ký. Trả kết quả chỉ khi đã commit (F09: không ack trước rồi mới ghi).
  async apply(receipt: GatewayReceipt): Promise<CallbackResult> {
    try {
      return await this.transactions.run((session) =>
        this.applyInSession(session, receipt),
      );
    } catch (error) {
      // US-68-TC09: hai callback cùng receipt chạy đua, unique reference chặn bên thua → coi như đã ghi.
      if (isDuplicateReference(error)) return "ALREADY_CONFIRMED";
      throw error;
    }
  }

  // Bước 7: cùng logic với apply nhưng chạy trong session của nơi gọi (reconcile của Staff có Idempotency-Key).
  async applyInSession(
    session: ClientSession,
    receipt: GatewayReceipt,
  ): Promise<CallbackResult> {
    const vnpay = this.config.get<VnpayConfig | null>("vnpay");
    if (!vnpay) throw new Error("VNPAY_NOT_CONFIGURED");
    // US-68-TC08, TC24: receipt của merchant khác cấu hình không phải đơn của hệ thống này.
    if (receipt.merchantCode !== vnpay.tmnCode) return "NOT_FOUND";
    return this.applyWithinSession(session, vnpay, receipt);
  }

  // US-68 bước 7 (spec mục 5, worker đối soát): ghi lại MỘT lần hỏi QUERYDR. Attempt đã có kết quả thì thôi.
  // Còn chưa rõ: tăng reconcile_count và hẹn lần sau theo backoff 1, 5, 15 phút; hỏi đủ 3 lần vẫn chưa rõ → MANUAL (hàng đợi Staff).
  // Attempt CREATED mà đã hỏi cổng vẫn chưa biết kết quả → UNKNOWN (TC17: không FAILED, vẫn giữ slot).
  async recordQueryRun(
    session: ClientSession,
    attemptId: Types.ObjectId,
    now: Date,
  ): Promise<void> {
    const found = await this.attempts.findById(attemptId, session);
    if (!found || !isOpen(found)) return;
    const route = await this.query.transaction(found.transaction_id, session);
    if (!route?.member_id) throw new Error("US68_ATTEMPT_WITHOUT_TRANSACTION");
    // Khóa member → transaction (EN-02) như apply; guard re-entrant nên gọi sau apply trong cùng session vẫn được.
    await this.guards.acquire(session, {
      members: [route.member_id],
      transactions: [route._id],
    });
    const attempt = (await this.attempts.findById(attemptId, session))!;
    if (!isOpen(attempt)) return;
    const count = attempt.reconcile_count + 1;
    const status = attempt.status === "CREATED" ? "UNKNOWN" : attempt.status;
    const nextDelay = RECONCILE_BACKOFF_MS[count];
    const update: AttemptOutcomeUpdate =
      nextDelay === undefined
        ? { status, reconciliation_state: "MANUAL", reconcile_count: count }
        : {
            status,
            reconciliation_state: "SCHEDULED",
            next_reconcile_at: new Date(now.getTime() + nextDelay),
            reconcile_count: count,
          };
    await this.markAttempt(attempt, update, session);
  }

  // Áp kết quả cổng thanh toán vào giao dịch: khóa dữ liệu, kiểm tra trùng và số tiền rồi mới ghi nhận.
  private async applyWithinSession(
    session: ClientSession,
    vnpay: VnpayConfig,
    receipt: GatewayReceipt,
  ): Promise<CallbackResult> {
    const found = await this.attempts.findByMerchantRef(
      vnpay.environment,
      vnpay.tmnCode,
      receipt.merchantRef,
      session,
    );
    if (!found) return "NOT_FOUND";
    const route = await this.query.transaction(found.transaction_id, session);
    if (!route?.member_id) throw new Error("US68_ATTEMPT_WITHOUT_TRANSACTION");
    // US-68-F09: khóa member → transaction (→ order nếu là đơn bán lẻ, bước 8) theo EN-02 rồi đọc lại attempt dưới khóa.
    const orderId = await this.sources.orderIdToLock(route, session);
    await this.guards.acquire(session, {
      members: [route.member_id],
      transactions: [route._id],
      ...(orderId ? { orders: [orderId] } : {}),
    });
    const attempt = (await this.attempts.findById(found._id, session))!;
    const now = this.clock.now();
    // US-68-D14: IPN theo D07 (ResponseCode + TransactionStatus); QUERYDR theo TransactionStatus.
    const outcome =
      receipt.channel === "QUERYDR"
        ? classifyQuerydrOutcome(receipt.transactionStatus)
        : classifyOutcome(receipt.responseCode, receipt.transactionStatus);

    // US-68-F08, TC09: mỗi khoản thu cổng có một reference duy nhất; đã có payment → báo 02, không ghi thêm.
    const reference = receipt.transactionNo
      ? `VNPAY:${vnpay.environment}:${vnpay.tmnCode}:${receipt.transactionNo}`
      : undefined;
    if (
      reference &&
      (await this.settlementData.paymentExistsByReference(reference, session))
    )
      return "ALREADY_CONFIRMED";

    // US-68-TC08: số tiền hoặc tiền tệ lệch → không áp dụng tiền, mở case cho Staff.
    const amountMatches =
      receipt.amount === fromVndDecimal(attempt.expected_amount);
    const currencyMatches =
      receipt.currency === undefined || receipt.currency === "VND";
    if (!amountMatches || !currencyMatches) {
      await this.cases.openOnce(attempt._id, "AMOUNT_MISMATCH", now, session);
      return "INVALID_AMOUNT";
    }

    // Kết quả KHÔNG có tiền (thất bại / đang xử lý / chưa rõ).
    if (outcome !== "SUCCESS") {
      // Attempt đã kết thúc: báo lại kết quả không có tiền thì coi như đã ghi.
      if (!isOpen(attempt)) return "ALREADY_CONFIRMED";
      // US-68-F11, TC17: thất bại chắc chắn → FAILED, giải phóng slot để Member tạo attempt mới.
      if (outcome === "FAILURE")
        await this.markAttempt(
          attempt,
          { status: "FAILED", reconciliation_state: "NONE" },
          session,
        );
      // US-68-TC17: đang xử lý/nghi ngờ/mâu thuẫn → giữ slot, lên lịch đối soát QUERYDR.
      else await this.scheduleReconcile(attempt, outcome, now, session);
      return "RECORDED";
    }

    // SUCCESS. Spec mục 5: thiếu/sai vnp_PayDate thì không lấy giờ nhận callback làm paid_at → case MISSING_PAY_DATE;
    // thiếu/sai vnp_TransactionNo thì không có reference duy nhất để ghi payment → case UNKNOWN_OUTCOME.
    // Attempt còn mở thì lên lịch đối soát; đã kết thúc thì chỉ mở case cho Staff.
    if (!receipt.payDate || !reference) {
      if (isOpen(attempt))
        await this.scheduleReconcile(attempt, "UNKNOWN", now, session);
      await this.cases.openOnce(
        attempt._id,
        !receipt.payDate ? "MISSING_PAY_DATE" : "UNKNOWN_OUTCOME",
        now,
        session,
      );
      return "RECORDED";
    }
    const transaction = (await this.query.transaction(
      attempt.transaction_id,
      session,
    ))!;
    // Bước 8: nguồn là gói REGISTER/RENEW/UPGRADE hoặc đơn WEBSITE (attempt chỉ tạo được cho các nguồn này).
    const source = await this.sources.load(transaction, session);
    if (!source) throw new Error("US68_SOURCE_NOT_SUPPORTED");
    const verified: VerifiedPayment = {
      method: "VNPAY",
      reference,
      amount: receipt.amount!,
      paidAt: receipt.payDate,
      verifiedAt: now,
      actor: { type: "SYSTEM" },
      providerTransactionNo: receipt.transactionNo,
      providerAttemptId: attempt._id,
      providerBankCode: receipt.bankCode,
    };

    // US-68-TC06, TC07, TC21, F06: attempt còn mở, giao dịch còn chờ trả và nguồn còn trong hạn → áp dụng tiền bằng
    // CÙNG hàm settle với Staff. Quá hạn quote UPGRADE / giữ hàng thì không áp dụng (TC10, F07: không nới hạn nguồn).
    const deadline = this.sources.deadlineOf(source);
    const sourceValid =
      (!deadline || now < deadline.at) &&
      (source.kind === "SALE" || this.sources.orderAwaitsPayment(source.order));
    if (isOpen(attempt) && transaction.status === "PENDING" && sourceValid) {
      if (source.kind === "SALE") {
        // Gói: payment APPLIED SYSTEM, invoice, kích hoạt REGISTER/RENEW/UPGRADE (US-14/19/20), SETTLED, thông báo.
        await this.settlement.settleServiceSaleWithinSession(
          session,
          transaction,
          source.sale,
          async (verifiedAt) => ({ ...verified, verifiedAt }),
        );
      } else {
        // Đơn WEBSITE (US-45): chỉ settlement – đơn vẫn chờ bàn giao, hạn giữ hàng và tồn kho không đổi (TC07).
        await this.orders.assertPaymentIntegrity(transaction, session);
        await this.retail.settleOrderWithinSession(
          session,
          source.order,
          transaction,
          verified,
        );
      }
      await this.markAttempt(
        attempt,
        { status: "SUCCEEDED", reconciliation_state: "NONE" },
        session,
      );
      return "CONFIRMED";
    }

    // US-68-F07, F08: tiền thật đã vào nhưng không áp dụng được → giữ dấu tiền, không hồi sinh nguồn, không cấp gói.
    // Giao dịch đã thu bằng khoản khác (SETTLED) → tiền THỪA (TC11, TC14); đã hủy hoặc attempt đã kết thúc → tiền MUỘN (TC10, TC13).
    const excess = transaction.status === "SETTLED";
    await this.recordUnapplied(
      transaction._id,
      attempt,
      verified,
      excess,
      session,
    );
    // Attempt còn mở (ví dụ giao dịch vừa bị hủy) → đã có kết quả cổng, trả slot.
    if (isOpen(attempt))
      await this.markAttempt(
        attempt,
        { status: "SUCCEEDED", reconciliation_state: "NONE" },
        session,
      );
    return "RECORDED";
  }

  // US-68-F07, F08: payment SUCCEEDED UNAPPLIED + nghĩa vụ hoàn PENDING (bằng đúng số tiền) + case OPEN trỏ tới payment, cùng session.
  private async recordUnapplied(
    transactionId: Types.ObjectId,
    attempt: PaymentAttempt,
    payment: VerifiedPayment,
    excess: boolean,
    session: ClientSession,
  ) {
    const paymentId = new Types.ObjectId();
    const [created] = await this.settlementData.insertPayment(
      toUnappliedPayment(paymentId, transactionId, payment),
      session,
    );
    await this.refunds.gatewayPayment(
      created.toObject(),
      excess ? "EXCESS_GATEWAY_PAYMENT" : "LATE_GATEWAY_PAYMENT",
      payment.verifiedAt,
      session,
    );
    await this.cases.open(
      attempt._id,
      excess ? "EXCESS_PAYMENT" : "LATE_PAYMENT",
      payment.verifiedAt,
      session,
      paymentId,
    );
  }

  // Kết quả chưa rõ thì hẹn giờ để hệ thống hỏi lại cổng thanh toán.
  private async scheduleReconcile(
    attempt: PaymentAttempt,
    status: "PENDING" | "UNKNOWN",
    now: Date,
    session: ClientSession,
  ) {
    await this.markAttempt(
      attempt,
      {
        status,
        reconciliation_state: "SCHEDULED",
        next_reconcile_at: new Date(now.getTime() + FIRST_RECONCILE_DELAY_MS),
      },
      session,
    );
  }

  // Cập nhật kết quả một lần thanh toán, chỉ khi version chưa đổi.
  private async markAttempt(
    attempt: PaymentAttempt,
    update: AttemptOutcomeUpdate,
    session: ClientSession,
  ) {
    // Đã khóa transaction nên version không đổi giữa lúc đọc và lúc ghi; khác thì là lỗi dữ liệu → rollback.
    if (
      !(await this.attempts.updateOutcome(
        attempt._id,
        attempt.version,
        update,
        session,
      ))
    )
      throw new Error("US68_ATTEMPT_VERSION_CHANGED");
  }
}

export function isDuplicateReference(error: unknown): boolean {
  return (
    error instanceof MongoServerError &&
    error.code === 11000 &&
    error.keyPattern?.reference === 1
  );
}

function isOpen(attempt: PaymentAttempt): boolean {
  return (OPEN_ATTEMPT_STATUSES as readonly string[]).includes(attempt.status);
}
