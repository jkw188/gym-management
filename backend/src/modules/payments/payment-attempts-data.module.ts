// Cấu hình NestJS – US-68 bước 4–5: module dữ liệu payment_attempts (repository + kiểm PAYMENT_IN_PROGRESS) và gateway_reconciliation_cases.
// Tách riêng vì PaymentsModule đã import SalesModule và OrdersModule; hai module đó import module này mà không bị vòng.
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PaymentAttemptsRepository } from './payment-attempts.repository';
import { PaymentInProgressService } from './payment-in-progress.service';
import { PaymentAttemptSchema } from './schemas/payment-attempt.schema';
import { GatewayReconciliationCaseSchema } from './schemas/gateway-reconciliation-case.schema';
import { ReconciliationCasesRepository } from './reconciliation-cases.repository';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: "PaymentAttempt", schema: PaymentAttemptSchema },
      // US-68 bước 5: case đối soát (AMOUNT_MISMATCH, MISSING_PAY_DATE…).
      {
        name: "GatewayReconciliationCase",
        schema: GatewayReconciliationCaseSchema,
      },
    ]),
  ],
  providers: [
    PaymentAttemptsRepository,
    PaymentInProgressService,
    ReconciliationCasesRepository,
  ],
  exports: [
    PaymentAttemptsRepository,
    PaymentInProgressService,
    ReconciliationCasesRepository,
  ],
})
export class PaymentAttemptsDataModule {}
