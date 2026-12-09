// Tầng dữ liệu – US-68 bước 4: nơi duy nhất đọc/ghi collection payment_attempts (lần mở cổng VNPAY).
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession } from 'mongodb';
import { Model, Types } from 'mongoose';
import { OPEN_ATTEMPT_STATUSES, PaymentAttempt } from './schemas/payment-attempt.schema';

@Injectable()
export class PaymentAttemptsRepository {
  constructor(@InjectModel('PaymentAttempt') private readonly attempts: Model<PaymentAttempt>) {}

  // Attempt còn "chưa rõ kết quả" (CREATED/PENDING/UNKNOWN) của transaction, nếu có.
  findOpen(transactionId: Types.ObjectId, session: ClientSession) {
    return this.attempts.findOne({ transaction_id: transactionId, status: { $in: [...OPEN_ATTEMPT_STATUSES] } })
      .session(session).lean<PaymentAttempt>().exec();
  }

  async create(attempt: Omit<PaymentAttempt, 'reconcile_count' | 'created_at'>, session: ClientSession) {
    await this.attempts.create([attempt], { session });
  }
}
