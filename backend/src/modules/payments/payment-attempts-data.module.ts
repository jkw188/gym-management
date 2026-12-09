// Cấu hình NestJS – US-68 bước 4: module dữ liệu payment_attempts (repository + kiểm PAYMENT_IN_PROGRESS).
// Tách riêng vì PaymentsModule đã import SalesModule và OrdersModule; hai module đó import module này mà không bị vòng.
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PaymentAttemptsRepository } from './payment-attempts.repository';
import { PaymentInProgressService } from './payment-in-progress.service';
import { PaymentAttemptSchema } from './schemas/payment-attempt.schema';

@Module({
  imports: [MongooseModule.forFeature([{ name: 'PaymentAttempt', schema: PaymentAttemptSchema }])],
  providers: [PaymentAttemptsRepository, PaymentInProgressService],
  exports: [PaymentAttemptsRepository, PaymentInProgressService],
})
export class PaymentAttemptsDataModule {}
