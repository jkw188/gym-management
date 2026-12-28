// Tầng nghiệp vụ – US-68 bước 10: Staff/Admin hoàn tiền nghĩa vụ US-46 qua lệnh REFUND của VNPAY Sandbox (F12, F13, D18–D25).
// Ba pha: (1) trong transaction có Idempotency-Key: kiểm điều kiện, giữ ngân sách, tạo lệnh CREATED;
// (2) NGOÀI transaction: đúng một request gửi lệnh tới cổng; (3) trong transaction: ghi kết quả, chỉ SUCCEEDED mới ghi thực chi.
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClientSession, MongoServerError } from 'mongodb';
import { Types } from 'mongoose';
import { ApplicationError } from '../../common/errors/application-error';
import { ServerClock } from '../../common/utils/business-date';
import { validateObjectId } from '../../common/utils/normalization';
import { fromVndDecimal } from '../../common/utils/vnd-money';
import { DataGuardsService } from '../../infrastructure/transaction/data-guards.service';
import { TransactionRunner } from '../../infrastructure/transaction/transaction-runner';
import { IdempotencyService } from '../operations/idempotency.service';
import { PaymentAttemptsRepository } from './payment-attempts.repository';
import { RefundGatewayAttemptsRepository } from './refund-gateway-attempts.repository';
import { VnpayConfig } from './vnpay.config';
import { newRefundRequestId, VnpayRefundClient } from './vnpay-refund.client';

const inProgress = () =>
  new ApplicationError(
    409,
    "REFUND_IN_PROGRESS",
    "Đang có lệnh hoàn qua VNPAY chờ kết quả cho nghĩa vụ này",
  );
const invalidState = (message: string) =>
  new ApplicationError(409, "INVALID_REFUND_STATE", message);

@Injectable()
export class VnpayRefundService {
  constructor(
    private readonly config: ConfigService,
    private readonly commands: IdempotencyService,
    private readonly transactions: TransactionRunner,
    private readonly guards: DataGuardsService,
    private readonly repository: RefundGatewayAttemptsRepository,
    private readonly paymentAttempts: PaymentAttemptsRepository,
    private readonly client: VnpayRefundClient,
    private readonly clock: ServerClock,
  ) {}

  // POST /api/refunds/:id/vnpay-refund → {refundId, attemptId, status, refundStatus}.
  async refundByStaff(actorId: string, id: string, key: string) {
    // D25: thiếu cấu hình VNPAY → 503.
    const vnpay = this.config.get<VnpayConfig | null>("vnpay");
    if (!vnpay)
      throw new ApplicationError(
        503,
        "VNPAY_NOT_CONFIGURED",
        "Thanh toán VNPAY chưa được cấu hình",
      );
    const refundId = new Types.ObjectId(validateObjectId(id));

    // Pha 1. US-68-TC22 (D23): cùng key gửi lại → IdempotencyService trả lại đúng attemptId đã tạo, không tạo lệnh mới.
    const reserved = await this.reserve(actorId, refundId, key);
    const attemptId = new Types.ObjectId(String(reserved.body.attemptId));

    // Pha 2. Chỉ request chuyển được lệnh CREATED → UNKNOWN mới gửi cổng, nên cùng key gửi lại không gọi cổng lần hai.
    if (await this.repository.claimForSending(attemptId, this.clock.now()))
      await this.send(vnpay, attemptId, actorId);

    // Pha 3 xong (hoặc request khác đã gửi): trả trạng thái hiện tại của lệnh và nghĩa vụ.
    const attempt = (await this.repository.findById(attemptId))!;
    const refund = (await this.repository.findRefund(refundId))!;
    return {
      status: 201,
      body: {
        refundId: refundId.toHexString(),
        attemptId: attemptId.toHexString(),
        status: attempt.status,
        refundStatus: refund.status,
      },
    };
  }

  // Pha 1: kiểm điều kiện và tạo lệnh CREATED trong MỘT transaction (operation VNPAY_REFUND, D01).
  private async reserve(
    actorId: string,
    refundId: Types.ObjectId,
    key: string,
  ) {
    try {
      return await this.commands.execute(
        {
          actorId,
          operation: "VNPAY_REFUND",
          clientKey: key,
          targetId: refundId.toHexString(),
          payload: {},
        },
        async (session) => {
          const attemptId = await this.createAttempt(
            session,
            actorId,
            refundId,
          );
          return {
            status: 201,
            resultIds: { refundId, attemptId },
            body: {
              refundId: refundId.toHexString(),
              attemptId: attemptId.toHexString(),
            },
          };
        },
      );
    } catch (error) {
      // US-68-TC22 (D23): hai request khác key chạy đồng thời – unique index "một lệnh chưa rõ / refund" chặn request thua.
      if (
        error instanceof MongoServerError &&
        error.code === 11000 &&
        error.message.includes("refund_gateway_attempts_open_refund_unique")
      ) {
        throw inProgress();
      }
      throw error;
    }
  }

  // Lưu lệnh hoàn trước khi gọi VNPAY, sau khi kiểm tra khoản hoàn hợp lệ và không vượt số đã thu.
  private async createAttempt(
    session: ClientSession,
    actorId: string,
    refundId: Types.ObjectId,
  ): Promise<Types.ObjectId> {
    const found = await this.repository.findRefund(refundId, session);
    if (!found)
      throw new ApplicationError(
        404,
        "NOT_FOUND",
        "Không tìm thấy nghĩa vụ hoàn",
      );
    const payment = await this.repository.findPayment(
      found.payment_id,
      session,
    );
    const transaction = payment
      ? await this.repository.findTransaction(payment.transaction_id, session)
      : null;
    if (!payment || !transaction)
      throw invalidState("Không tìm thấy khoản thu gốc của nghĩa vụ hoàn");
    // Khóa theo thứ tự member → transaction (như các luồng tiền khác) để hai yêu cầu hoàn chạy nối tiếp nhau.
    await this.guards.acquire(session, {
      members: transaction.member_id ? [transaction.member_id] : [],
      transactions: [transaction._id],
    });
    // Đọc lại sau khi khóa để thấy trạng thái mới nhất.
    const refund = (await this.repository.findRefund(refundId, session))!;

    // D18: chỉ refund PENDING (đã SUCCEEDED thì không hoàn lần nữa).
    if (refund.status !== "PENDING")
      throw invalidState("Nghĩa vụ hoàn không còn ở trạng thái chờ hoàn");
    // D18: chỉ khoản thu VNPAY đã thu thành công và có số giao dịch VNPAY mới hoàn qua cổng được.
    if (
      payment.status !== "SUCCEEDED" ||
      payment.method !== "VNPAY" ||
      !payment.provider_attempt_id ||
      !payment.provider_transaction_no
    ) {
      throw invalidState("Chỉ hoàn qua cổng cho khoản thu VNPAY");
    }
    // Lần thanh toán gốc: cần merchant_ref (TxnRef) và create_date (TransactionDate) cho lệnh REFUND (D19).
    const paymentAttempt = await this.paymentAttempts.findById(
      payment.provider_attempt_id,
      session,
    );
    if (!paymentAttempt)
      throw invalidState("Không tìm thấy lần thanh toán VNPAY gốc");
    // D22: còn lệnh chưa rõ → không gửi lệnh mới.
    if (await this.repository.hasOpenAttempt(refundId, session))
      throw inProgress();

    // D24: đã hoàn + đang chờ + lần này ≤ số tiền khoản thu.
    const refundAmount = BigInt(fromVndDecimal(refund.amount));
    const paymentAmount = BigInt(fromVndDecimal(payment.amount));
    const reserved = (
      await this.repository.reservedAmounts(payment._id, session)
    ).reduce((sum, amount) => sum + BigInt(fromVndDecimal(amount)), 0n);
    if (reserved + refundAmount > paymentAmount) {
      throw new ApplicationError(
        409,
        "REFUND_BUDGET_EXCEEDED",
        "Số tiền hoàn vượt số tiền còn lại của khoản thu",
      );
    }

    const now = this.clock.now();
    const created = await this.repository.create(
      {
        refund_id: refundId,
        payment_id: payment._id,
        request_id: newRefundRequestId(),
        amount: refund.amount,
        // D19: hoàn đủ khoản thu → 02, hoàn một phần → 03.
        transaction_type: refundAmount === paymentAmount ? "02" : "03",
        environment: "SANDBOX",
        status: "CREATED",
        approved_by: new Types.ObjectId(actorId),
        created_at: now,
        updated_at: now,
      },
      session,
    );
    return created._id;
  }

  // Pha 2 + 3: gửi lệnh tới cổng ngoài transaction rồi ghi kết quả.
  private async send(
    vnpay: VnpayConfig,
    attemptId: Types.ObjectId,
    actorId: string,
  ) {
    const attempt = (await this.repository.findById(attemptId))!;
    const payment = (await this.repository.findPayment(attempt.payment_id))!;
    const paymentAttempt = (await this.paymentAttempts.findById(
      payment.provider_attempt_id!,
    ))!;
    const outcome = await this.client.refund(
      vnpay,
      {
        requestId: attempt.request_id,
        transactionType: attempt.transaction_type,
        amount: fromVndDecimal(attempt.amount),
        merchantRef: paymentAttempt.merchant_ref,
        transactionNo: payment.provider_transaction_no!,
        transactionDate: paymentAttempt.create_date,
        createdBy: actorId,
      },
      this.clock.now(),
    );

    // Nếu bước ghi này lỗi, lệnh vẫn UNKNOWN (an toàn: không bao giờ coi là chưa hoàn, F13).
    await this.transactions.run(async (session) => {
      const now = this.clock.now();
      await this.repository.saveOutcome(
        attemptId,
        outcome.status,
        outcome.responseCode,
        now,
        session,
      );
      // US-68-TC23 (D21): chỉ SUCCEEDED đã xác minh chữ ký mới ghi thực chi (refund SUCCEEDED, method VNPAY).
      // FAILED/PENDING/UNKNOWN → refund vẫn PENDING.
      if (outcome.status === "SUCCEEDED") {
        await this.repository.markRefundSucceeded(
          attempt.refund_id,
          new Types.ObjectId(actorId),
          now,
          session,
        );
      }
    });
  }
}
