// Tầng dữ liệu – US-68 bước 4–5: nơi duy nhất đọc/ghi collection payment_attempts (lần mở cổng VNPAY).
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession } from 'mongodb';
import { Model, Types } from 'mongoose';
import { AttemptStatus, OPEN_ATTEMPT_STATUSES, PaymentAttempt, ReconciliationState } from './schemas/payment-attempt.schema';

// Kết quả cổng ghi lên attempt (bước 5).
export interface AttemptOutcomeUpdate {
  status: AttemptStatus;
  reconciliation_state: ReconciliationState;
  next_reconcile_at?: Date;
}

@Injectable()
export class PaymentAttemptsRepository {
  constructor(@InjectModel('PaymentAttempt') private readonly attempts: Model<PaymentAttempt>) {}

  // Attempt còn "chưa rõ kết quả" (CREATED/PENDING/UNKNOWN) của transaction, nếu có.
  findOpen(transactionId: Types.ObjectId, session: ClientSession) {
    return this.attempts.findOne({ transaction_id: transactionId, status: { $in: [...OPEN_ATTEMPT_STATUSES] } })
      .session(session).lean<PaymentAttempt>().exec();
  }

  // US-68-F03: vnp_TxnRef cổng gửi về = merchant_ref; tìm theo đúng unique index (environment, merchant_code, merchant_ref).
  findByMerchantRef(environment: PaymentAttempt['environment'], merchantCode: string, merchantRef: string, session: ClientSession) {
    return this.attempts.findOne({ environment, merchant_code: merchantCode, merchant_ref: merchantRef })
      .session(session).lean<PaymentAttempt>().exec();
  }

  findById(id: Types.ObjectId, session: ClientSession) {
    return this.attempts.findById(id).session(session).lean<PaymentAttempt>().exec();
  }

  async create(attempt: Omit<PaymentAttempt, 'reconcile_count' | 'created_at'>, session: ClientSession) {
    await this.attempts.create([attempt], { session });
  }

  // Ghi kết quả cổng; chỉ ghi khi version còn đúng (đã khóa transaction nên bình thường luôn đúng), tăng version.
  async updateOutcome(id: Types.ObjectId, version: number, update: AttemptOutcomeUpdate, session: ClientSession): Promise<boolean> {
    const result = await this.attempts.updateOne({ _id: id, version }, { $set: update, $inc: { version: 1 } }, { session });
    return result.modifiedCount === 1;
  }
}
