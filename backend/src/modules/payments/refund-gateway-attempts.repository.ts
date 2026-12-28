// Tầng dữ liệu – US-68 bước 10: nơi DUY NHẤT đọc/ghi refund_gateway_attempts và phần refunds/payments/transactions
// mà luồng hoàn tiền qua cổng VNPAY cần (nghĩa vụ hoàn, khoản thu gốc, attempt thanh toán gốc).
import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession } from 'mongodb';
import { Connection, Model, Types } from 'mongoose';
import { Refund } from '../refunds/refund.schema';
import { Payment } from './schemas/payment.schema';
import { OPEN_REFUND_GATEWAY_STATUSES, RefundGatewayAttempt, RefundGatewayStatus } from './schemas/refund-gateway-attempt.schema';
import { Transaction } from './schemas/transaction.schema';

@Injectable()
export class RefundGatewayAttemptsRepository {
  constructor(
    @InjectModel("RefundGatewayAttempt")
    private readonly attempts: Model<RefundGatewayAttempt>,
    @InjectModel("Payment") private readonly payments: Model<Payment>,
    @InjectModel("Transaction")
    private readonly transactions: Model<Transaction>,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  // Model Refund đăng ký ở RefundsModule nên đọc/ghi thẳng collection refunds.
  private refunds() {
    return this.connection.db!.collection<Refund>("refunds");
  }

  findRefund(id: Types.ObjectId, session?: ClientSession) {
    return this.refunds().findOne({ _id: id }, { session });
  }
  findPayment(id: Types.ObjectId, session?: ClientSession) {
    return this.payments
      .findById(id)
      .session(session ?? null)
      .lean<Payment>()
      .exec();
  }
  findTransaction(id: Types.ObjectId, session: ClientSession) {
    return this.transactions
      .findById(id)
      .session(session)
      .lean<Transaction>()
      .exec();
  }
  findById(id: Types.ObjectId, session?: ClientSession) {
    return this.attempts
      .findById(id)
      .session(session ?? null)
      .lean<RefundGatewayAttempt>()
      .exec();
  }
  // Khoản hoàn này có lệnh hoàn nào chưa rõ kết quả không, để không gửi thêm lệnh thứ hai.
  hasOpenAttempt(refundId: Types.ObjectId, session: ClientSession) {
    return this.attempts
      .exists({
        refund_id: refundId,
        status: { $in: [...OPEN_REFUND_GATEWAY_STATUSES] },
      })
      .session(session)
      .exec();
  }

  // D24: các số tiền đang giữ ngân sách của một payment = refund đã SUCCEEDED + lệnh cổng chưa rõ.
  async reservedAmounts(paymentId: Types.ObjectId, session: ClientSession) {
    const succeeded = await this.refunds()
      .find(
        { payment_id: paymentId, status: "SUCCEEDED" },
        { session, projection: { amount: 1 } },
      )
      .toArray();
    const open = await this.attempts
      .find(
        {
          payment_id: paymentId,
          status: { $in: [...OPEN_REFUND_GATEWAY_STATUSES] },
        },
        { amount: 1 },
      )
      .session(session)
      .lean<RefundGatewayAttempt[]>()
      .exec();
    return [
      ...succeeded.map((row) => row.amount),
      ...open.map((row) => row.amount),
    ];
  }

  async create(row: Omit<RefundGatewayAttempt, "_id">, session: ClientSession) {
    const [created] = await this.attempts.create([row], { session });
    return created.toObject() as RefundGatewayAttempt;
  }

  // Chỉ MỘT request được chuyển lệnh từ CREATED sang UNKNOWN ("đã gửi, chưa biết") – request đó mới được gọi cổng.
  // Nếu tiến trình chết sau bước này, lệnh vẫn UNKNOWN: không bao giờ bị coi là "chưa hoàn" (F13).
  async claimForSending(id: Types.ObjectId, now: Date): Promise<boolean> {
    const result = await this.attempts
      .updateOne(
        { _id: id, status: "CREATED" },
        { $set: { status: "UNKNOWN", updated_at: now } },
      )
      .exec();
    return result.modifiedCount === 1;
  }

  // Ghi kết quả cổng cho lệnh đang UNKNOWN (vừa gửi xong).
  saveOutcome(
    id: Types.ObjectId,
    status: RefundGatewayStatus,
    responseCode: string | undefined,
    now: Date,
    session: ClientSession,
  ) {
    return this.attempts
      .updateOne(
        { _id: id, status: "UNKNOWN" },
        {
          $set: {
            status,
            updated_at: now,
            ...(responseCode ? { provider_response_code: responseCode } : {}),
          },
        },
        { session },
      )
      .exec();
  }

  // D21: chỉ khi cổng xác nhận hoàn thành công mới ghi thực chi – đúng một lần (điều kiện status PENDING).
  markRefundSucceeded(
    refundId: Types.ObjectId,
    actorId: Types.ObjectId,
    now: Date,
    session: ClientSession,
  ) {
    return this.refunds().updateOne(
      { _id: refundId, status: "PENDING" },
      {
        $set: {
          status: "SUCCEEDED",
          method: "VNPAY",
          refunded_at: now,
          verified_at: now,
          verified_by: actorId,
        },
        $inc: { version: 1 },
      },
      { session },
    );
  }
}
