// Tầng dữ liệu – US-68 bước 5: nơi duy nhất đọc/ghi gateway_reconciliation_cases (hồ sơ cần Staff đối soát).
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession } from 'mongodb';
import { Model, Types } from 'mongoose';
import { GatewayReconciliationCase } from './schemas/gateway-reconciliation-case.schema';

@Injectable()
export class ReconciliationCasesRepository {
  constructor(@InjectModel('GatewayReconciliationCase') private readonly cases: Model<GatewayReconciliationCase>) {}

  // Mở case nếu attempt chưa có case OPEN cùng lý do, để VNPAY gửi lại IPN không sinh case trùng.
  async openOnce(attemptId: Types.ObjectId, cause: GatewayReconciliationCase['cause'], now: Date, session: ClientSession) {
    const existing = await this.cases.exists({ attempt_id: attemptId, cause, status: 'OPEN' }).session(session);
    if (existing) return;
    await this.cases.create([{ attempt_id: attemptId, cause, status: 'OPEN', created_at: now }], { session });
  }

  // US-68 bước 6: case cho MỘT khoản tiền muộn/thừa cụ thể (mỗi payment một case, payment mới nên không cần kiểm trùng).
  async open(attemptId: Types.ObjectId, cause: GatewayReconciliationCase['cause'], now: Date, session: ClientSession, paymentId: Types.ObjectId) {
    await this.cases.create([{ attempt_id: attemptId, payment_id: paymentId, cause, status: 'OPEN', created_at: now }], { session });
  }
}
