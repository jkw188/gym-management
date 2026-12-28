// Tầng nghiệp vụ – US-68-F10: khi transaction còn một lần thanh toán VNPAY chưa rõ kết quả, không cho đường thu/hủy khác chen vào.
// Dùng ở Staff confirm-payment (US-22/US-45), late-receipt (US-45) và Member tự hủy (US-18, US-42).
import { Injectable } from '@nestjs/common';
import { ClientSession } from 'mongodb';
import { Types } from 'mongoose';
import { ApplicationError } from '../../common/errors/application-error';
import { PaymentAttemptsRepository } from './payment-attempts.repository';

@Injectable()
export class PaymentInProgressService {
  constructor(private readonly attempts: PaymentAttemptsRepository) {}

  // US-68-TC12: gọi SAU khi đã khóa transaction, để không có attempt mới chen vào giữa lúc kiểm và lúc ghi.
  async assertNone(transactionId: Types.ObjectId, session: ClientSession): Promise<void> {
    if (await this.attempts.findOpen(transactionId, session)) throw paymentInProgress();
  }
}

// Lỗi 409 dùng chung: đang có lần thanh toán VNPAY chưa rõ kết quả.
export function paymentInProgress() {
  return new ApplicationError(409, "PAYMENT_IN_PROGRESS", "Giao dịch đang có lần thanh toán VNPAY chưa rõ kết quả. Hãy chờ đối soát xong rồi mới đổi cách trả");
}
