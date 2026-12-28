// Cấu hình NestJS: khai báo các thành phần của chức năng thanh toán.
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { TransactionModule } from '../../infrastructure/transaction/transaction.module';
import { MemberSchema } from '../members/schemas/member.schema';
import { MembershipSchema } from '../memberships/schemas/membership.schema';
import { ServiceSaleSchema } from '../memberships/schemas/service-sale.schema';
import { SalesModule } from '../sales/sales.module';
import { OperationsModule } from '../operations/operations.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SettlementService } from './settlement.service';
import { SettlementRepository } from './settlement.repository';
import { InvoicesService } from './invoices.service';
import { InvoicesController } from './invoices.controller';
import { PaymentReviewService } from './payment-review.service';
import { PaymentsQueryRepository } from './payments-query.repository';
import { PaymentsQueryService } from './payments-query.service';
import { InvoiceSchema } from './schemas/invoice.schema';
import { PaymentSchema } from './schemas/payment.schema';
import { TransactionSchema } from './schemas/transaction.schema';
import { TransactionsController } from './transactions.controller';
import { OrdersModule } from '../orders/orders.module';
import { RefundsModule } from '../refunds/refunds.module';
import { MembersDataModule } from '../members/members-data.module';
import { PaymentAttemptsDataModule } from './payment-attempts-data.module';
import { VnpayAttemptsController } from './vnpay-attempts.controller';
import { VnpayAttemptsService } from './vnpay-attempts.service';
import { GatewayCallbackService } from './gateway-callback.service';
import { VnpayIpnController } from './vnpay-ipn.controller';
import { VnpayIpnService } from './vnpay-ipn.service';
import { PaymentAttemptsController } from './payment-attempts.controller';
import { PaymentAttemptsService } from './payment-attempts.service';
import { VnpayQuerydrClient } from './vnpay-querydr.client';
import { VnpayReconcileService } from './vnpay-reconcile.service';
import { VnpayReconcileWorker } from './vnpay-reconcile.worker';
import { VnpayReturnService } from './vnpay-return.service';
import { VnpaySourceService } from './vnpay-source.service';
import { RefundGatewayAttemptSchema } from './schemas/refund-gateway-attempt.schema';
import { RefundGatewayAttemptsRepository } from './refund-gateway-attempts.repository';
import { VnpayRefundClient } from './vnpay-refund.client';
import { VnpayRefundController } from './vnpay-refund.controller';
import { VnpayRefundService } from './vnpay-refund.service';

@Module({
  // US-68 bước 4: PaymentAttemptsDataModule (payment_attempts), MembersDataModule (account → member của Member đang đăng nhập).
  imports: [
    TransactionModule,
    SalesModule,
    OperationsModule,
    NotificationsModule,
    OrdersModule,
    MembersDataModule,
    PaymentAttemptsDataModule,
    // US-68 bước 6: nghĩa vụ hoàn cho tiền cổng muộn/thừa.
    RefundsModule,
    MongooseModule.forFeature([
      { name: "Member", schema: MemberSchema },
      { name: "Transaction", schema: TransactionSchema },
      { name: "Payment", schema: PaymentSchema },
      { name: "Invoice", schema: InvoiceSchema },
      { name: "ServiceSale", schema: ServiceSaleSchema },
      { name: "Membership", schema: MembershipSchema },
      // US-68 bước 10: lệnh REFUND gửi cổng.
      { name: "RefundGatewayAttempt", schema: RefundGatewayAttemptSchema },
    ]),
  ],
  controllers: [
    TransactionsController,
    InvoicesController,
    VnpayAttemptsController,
    VnpayIpnController,
    // US-68 bước 7: trạng thái attempt, reconcile QUERYDR, hàng đợi đối soát.
    PaymentAttemptsController,
    // US-68 bước 10: hoàn tiền qua cổng.
    VnpayRefundController,
  ],
  providers: [
    PaymentsQueryRepository,
    PaymentsQueryService,
    PaymentReviewService,
    SettlementRepository,
    SettlementService,
    InvoicesService,
    VnpayAttemptsService,
    GatewayCallbackService,
    VnpayIpnService,
    // US-68 bước 7: QUERYDR, Return, đối soát (Staff + worker).
    VnpayQuerydrClient,
    VnpayReconcileService,
    VnpayReturnService,
    PaymentAttemptsService,
    VnpayReconcileWorker,
    // US-68 bước 8: nguồn RENEW/UPGRADE/đơn WEBSITE và hạn nguồn.
    VnpaySourceService,
    // US-68 bước 10: hoàn tiền Sandbox (F12, F13).
    RefundGatewayAttemptsRepository,
    VnpayRefundClient,
    VnpayRefundService,
  ],
  exports: [PaymentReviewService],
})
export class PaymentsModule {}
