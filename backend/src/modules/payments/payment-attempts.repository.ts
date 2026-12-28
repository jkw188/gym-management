// Tầng dữ liệu – US-68 bước 4–5, 7: nơi duy nhất đọc/ghi collection payment_attempts (lần mở cổng VNPAY).
// Bước 7: tìm attempt tới hạn QUERYDR (worker), giữ lượt hỏi giữa nhiều instance, hàng đợi đối soát của Staff.
import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { ClientSession } from "mongodb";
import { Model, Types } from "mongoose";
import {
  AttemptStatus,
  OPEN_ATTEMPT_STATUSES,
  PaymentAttempt,
  ReconciliationState,
} from "./schemas/payment-attempt.schema";

// Kết quả cổng ghi lên attempt (bước 5).
export interface AttemptOutcomeUpdate {
  status: AttemptStatus;
  reconciliation_state: ReconciliationState;
  next_reconcile_at?: Date;
  reconcile_count?: number; // bước 7: số lần đã hỏi QUERYDR
}

// Worker giữ lượt hỏi một attempt trong 2 phút để instance khác không hỏi trùng (bước 7).
export const RECONCILE_CLAIM_MS = 2 * 60 * 1000;

@Injectable()
export class PaymentAttemptsRepository {
  constructor(
    @InjectModel("PaymentAttempt")
    private readonly attempts: Model<PaymentAttempt>,
  ) {}

  // Attempt còn "chưa rõ kết quả" (CREATED/PENDING/UNKNOWN) của transaction, nếu có.
  findOpen(transactionId: Types.ObjectId, session: ClientSession) {
    return this.attempts
      .findOne({
        transaction_id: transactionId,
        status: { $in: [...OPEN_ATTEMPT_STATUSES] },
      })
      .session(session)
      .lean<PaymentAttempt>()
      .exec();
  }

  // US-68-F03: vnp_TxnRef cổng gửi về = merchant_ref; tìm theo đúng unique index (environment, merchant_code, merchant_ref).
  // session bỏ trống khi đọc ngoài transaction (Return URL, bước 7).
  findByMerchantRef(
    environment: PaymentAttempt["environment"],
    merchantCode: string,
    merchantRef: string,
    session?: ClientSession,
  ) {
    return this.attempts
      .findOne({
        environment,
        merchant_code: merchantCode,
        merchant_ref: merchantRef,
      })
      .session(session ?? null)
      .lean<PaymentAttempt>()
      .exec();
  }

  // session bỏ trống khi đọc ngoài transaction (bước 7: đọc attempt trước khi gọi QUERYDR).
  findById(id: Types.ObjectId, session?: ClientSession) {
    return this.attempts
      .findById(id)
      .session(session ?? null)
      .lean<PaymentAttempt>()
      .exec();
  }

  // US-68 bước 7 (spec mục 5): attempt chưa rõ cần hỏi QUERYDR:
  // (1) đã lên lịch và tới giờ; (2) chưa từng lên lịch nhưng URL đã hết hạn (Member đóng trình duyệt, IPN không đến – TC16).
  // URL hết hạn không chứng minh không có tiền nên vẫn phải hỏi cổng.
  findDueForReconcile(now: Date, limit: number) {
    return this.attempts
      .find({
        status: { $in: [...OPEN_ATTEMPT_STATUSES] },
        $or: [
          {
            reconciliation_state: "SCHEDULED",
            next_reconcile_at: { $lte: now },
          },
          { reconciliation_state: "NONE", expires_at: { $lte: now } },
        ],
      })
      .sort({ next_reconcile_at: 1, _id: 1 })
      .limit(limit)
      .lean<PaymentAttempt[]>()
      .exec();
  }

  // Giữ lượt hỏi: chỉ instance nào còn thấy ĐÚNG lịch cũ mới đổi được (cập nhật một document là nguyên tử);
  // dời lịch ra sau để instance khác bỏ qua. Không tăng version để không làm hỏng IPN đang ghi cùng attempt.
  // Nếu instance giữ lượt bị tắt giữa chừng, tới giờ mới thì attempt lại được hỏi.
  async claimForReconcile(
    attempt: PaymentAttempt,
    now: Date,
  ): Promise<boolean> {
    const result = await this.attempts.updateOne(
      {
        _id: attempt._id,
        status: { $in: [...OPEN_ATTEMPT_STATUSES] },
        reconciliation_state: attempt.reconciliation_state,
        next_reconcile_at: attempt.next_reconcile_at ?? null,
      },
      {
        $set: {
          reconciliation_state: "SCHEDULED",
          next_reconcile_at: new Date(now.getTime() + RECONCILE_CLAIM_MS),
        },
      },
    );
    return result.modifiedCount === 1;
  }

  // US-68-TC18: hàng đợi Staff – attempt chưa rõ đã chuyển MANUAL, quá lịch đối soát hoặc URL đã hết hạn,
  // cộng các attempt có case OPEN (truyền vào withCaseIds), mới tạo trước.
  findReconciliationQueue(
    now: Date,
    withCaseIds: Types.ObjectId[],
    limit: number,
  ) {
    return this.attempts
      .find({
        $or: [
          {
            status: { $in: [...OPEN_ATTEMPT_STATUSES] },
            $or: [
              { reconciliation_state: "MANUAL" },
              {
                reconciliation_state: "SCHEDULED",
                next_reconcile_at: { $lte: now },
              },
              { expires_at: { $lte: now } },
            ],
          },
          { _id: { $in: withCaseIds } },
        ],
      })
      .sort({ created_at: -1, _id: -1 })
      .limit(limit)
      .lean<PaymentAttempt[]>()
      .exec();
  }

  async create(
    attempt: Omit<PaymentAttempt, "reconcile_count" | "created_at">,
    session: ClientSession,
  ) {
    await this.attempts.create([attempt], { session });
  }

  // Ghi kết quả cổng; chỉ ghi khi version còn đúng (đã khóa transaction nên bình thường luôn đúng), tăng version.
  async updateOutcome(
    id: Types.ObjectId,
    version: number,
    update: AttemptOutcomeUpdate,
    session: ClientSession,
  ): Promise<boolean> {
    const result = await this.attempts.updateOne(
      { _id: id, version },
      { $set: update, $inc: { version: 1 } },
      { session },
    );
    return result.modifiedCount === 1;
  }
}
