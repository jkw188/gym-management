// Tầng nghiệp vụ – US-68 bước 7: đối soát một attempt VNPAY bằng QUERYDR rồi đưa kết quả vào CHUNG hàm
// GatewayCallbackService (spec F05). Ba nơi dùng: Staff bấm reconcile, Return URL, worker đối soát định kỳ.
// Gọi cổng NGOÀI MongoDB transaction; chỉ phần ghi kết quả chạy trong transaction (spec mục 5).
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClientSession } from 'mongodb';
import { Types } from 'mongoose';
import { ApplicationError } from '../../common/errors/application-error';
import { ServerClock } from '../../common/utils/business-date';
import { TransactionRunner } from '../../infrastructure/transaction/transaction-runner';
import { IdempotencyService } from '../operations/idempotency.service';
import { GatewayCallbackService, isDuplicateReference } from './gateway-callback.service';
import { CallbackResult, GatewayReceipt } from './gateway-callback.types';
import { PaymentAttemptsRepository } from './payment-attempts.repository';
import { PaymentAttempt } from './schemas/payment-attempt.schema';
import { VnpayConfig } from './vnpay.config';
import { VnpayQuerydrClient } from './vnpay-querydr.client';

// NO_ANSWER: cổng không cho kết quả dùng được (lỗi mạng, timeout, sai chữ ký, 91/99…) → attempt vẫn chờ đối soát.
export type ReconcileResult = CallbackResult | "NO_ANSWER";

// Mỗi lượt worker hỏi tối đa 20 attempt.
const WORKER_BATCH = 20;

@Injectable()
export class VnpayReconcileService {
  private readonly logger = new Logger(VnpayReconcileService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly transactions: TransactionRunner,
    private readonly commands: IdempotencyService,
    private readonly attempts: PaymentAttemptsRepository,
    private readonly callbacks: GatewayCallbackService,
    private readonly querydr: VnpayQuerydrClient,
    private readonly clock: ServerClock,
  ) {}

  // US-68-TC16: Staff đối soát thủ công (POST /payment-attempts/:id/reconcile, operation VNPAY_RECONCILE).
  async reconcileByStaff(actorId: string, id: string, key: string) {
    const vnpay = this.config.get<VnpayConfig | null>("vnpay");
    if (!vnpay)
      throw new ApplicationError(
        503,
        "VNPAY_NOT_CONFIGURED",
        "Thanh toán VNPAY chưa được cấu hình",
      );
    const attemptId = parseAttemptId(id);
    // US-68-TC18: attempt không tồn tại → 404, không gọi cổng.
    const attempt = await this.attempts.findById(attemptId);
    if (!attempt)
      throw new ApplicationError(
        404,
        "NOT_FOUND",
        "Không tìm thấy lần thanh toán",
      );

    // Hỏi cổng trước, ngoài transaction. QUERYDR chỉ là tra cứu nên gửi lại cùng key có hỏi lại cũng không ghi gì thêm:
    // IdempotencyService thấy key đã có thì trả nguyên kết quả cũ, không chạy phần ghi (TC16).
    const receipt = await this.querydr.query(vnpay, attempt, this.clock.now());
    // Thua cuộc đua với IPN cùng receipt (unique reference) → chạy lại một lần, lúc đó apply thấy receipt đã có → ALREADY_CONFIRMED.
    for (let round = 1; ; round++) {
      try {
        return await this.commands.execute(
          {
            actorId,
            operation: "VNPAY_RECONCILE",
            clientKey: key,
            targetId: attemptId.toHexString(),
            payload: {},
          },
          async (session) => {
            const result = await this.applyQueryResult(
              session,
              attemptId,
              receipt,
            );
            const after = (await this.attempts.findById(attemptId, session))!;
            return {
              status: 200,
              resultIds: { attemptId },
              body: {
                attemptId: attemptId.toHexString(),
                result,
                status: after.status,
                reconciliationState: after.reconciliation_state,
              },
            };
          },
        );
      } catch (error) {
        if (round < 2 && isDuplicateReference(error)) continue;
        throw error;
      }
    }
  }

  // Return URL và worker: hỏi cổng một lần rồi ghi kết quả (không có Idempotency-Key).
  async reconcileOnce(attempt: PaymentAttempt): Promise<ReconcileResult> {
    const vnpay = this.config.get<VnpayConfig | null>("vnpay");
    if (!vnpay) return "NO_ANSWER";
    const receipt = await this.querydr.query(vnpay, attempt, this.clock.now());
    try {
      return await this.transactions.run((session) =>
        this.applyQueryResult(session, attempt._id, receipt),
      );
    } catch (error) {
      // IPN vừa ghi cùng receipt trước → đã có kết quả.
      if (isDuplicateReference(error)) return "ALREADY_CONFIRMED";
      throw error;
    }
  }

  // Worker (spec mục 5): hỏi các attempt tới hạn; mỗi attempt phải giữ được lượt trước (nhiều instance không hỏi trùng).
  // Lỗi của một attempt không chặn các attempt còn lại; log chỉ có id và mã lỗi.
  async runDue(): Promise<{ checked: number }> {
    const now = this.clock.now();
    let checked = 0;
    for (const attempt of await this.attempts.findDueForReconcile(
      now,
      WORKER_BATCH,
    )) {
      if (!(await this.attempts.claimForReconcile(attempt, now))) continue;
      try {
        await this.reconcileOnce(attempt);
        checked++;
      } catch {
        this.logger.warn(
          `attemptId=${attempt._id.toHexString()} code=VNPAY_RECONCILE_FAILED`,
        );
      }
    }
    return { checked };
  }

  // Có receipt thì đi CHUNG GatewayCallbackService (F05); sau đó ghi lại lần hỏi này để tính backoff.
  private async applyQueryResult(
    session: ClientSession,
    attemptId: Types.ObjectId,
    receipt: GatewayReceipt | null,
  ): Promise<ReconcileResult> {
    const result: ReconcileResult = receipt
      ? await this.callbacks.applyInSession(session, receipt)
      : "NO_ANSWER";
    await this.callbacks.recordQueryRun(session, attemptId, this.clock.now());
    return result;
  }
}

// Kiểm tra mã đúng 24 ký tự hex rồi đổi thành ObjectId.
export function parseAttemptId(id: string) {
  if (!/^[a-f0-9]{24}$/i.test(id))
    throw new ApplicationError(
      400,
      "INVALID_ID",
      "ID phải là ObjectId 24 ký tự hex",
    );
  return new Types.ObjectId(id);
}
