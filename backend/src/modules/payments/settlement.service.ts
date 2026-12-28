// Tầng nghiệp vụ – US-22 xác nhận thu tiền cho gói GYM/PT (RETAIL chuyển sang US-45);
// US-68 bước 3: tách hàm settle nội bộ dùng chung cho Staff và cổng thanh toán.
import { Injectable } from '@nestjs/common';
import { ClientSession, MongoServerError } from 'mongodb';
import { Types } from 'mongoose';
import { ApplicationError, ErrorDetail } from '../../common/errors/application-error';
import { ServerClock } from '../../common/utils/business-date';
import { assertPaymentAmount, fromVndDecimal, toVndDecimal } from '../../common/utils/vnd-money';
import { ServiceSale } from '../memberships/schemas/service-sale.schema';
import { NotificationsService } from '../notifications/notifications.service';
import { IdempotencyService } from '../operations/idempotency.service';
import { invalidState, SaleActivation } from '../sales/sale-activation.service';
import { PaymentReviewDto } from './payment-review.dto';
import { normalizePaymentIntent, normalizePaymentReview } from './payment-review.policy';
import { PaymentReviewService } from './payment-review.service';
import { PaymentsQueryRepository } from './payments-query.repository';
import { parseTransactionId } from './payments-query.service';
import { SettlementRepository } from './settlement.repository';
import { actorIdOf, toAppliedPayment, VerifiedPayment } from './settlement.types';
import { PaymentInProgressService } from './payment-in-progress.service';
import { Transaction } from './schemas/transaction.schema';
import { RetailSettlementService } from '../orders/retail-settlement.service';
@Injectable()
export class SettlementService {
  constructor(
    private readonly commands: IdempotencyService,
    private readonly query: PaymentsQueryRepository,
    private readonly repository: SettlementRepository,
    private readonly review: PaymentReviewService,
    private readonly activation: SaleActivation,
    private readonly notifications: NotificationsService,
    private readonly clock: ServerClock,
    private readonly retail: RetailSettlementService,
    private readonly inProgress: PaymentInProgressService,
  ) {}

  // Xác nhận thu tiền: chống gửi trùng, kiểm tra lại, ghi khoản thu, hóa đơn và kích hoạt gói trong một transaction.
  async confirm(
    actorId: string,
    id: string,
    input: PaymentReviewDto,
    key: string,
  ) {
    const transactionId = parseTransactionId(id);
    const intent = normalizePaymentIntent(input);
    try {
      return await this.commands.execute(
        {
          actorId,
          operation: "PAYMENT_CONFIRM",
          clientKey: key,
          targetId: transactionId.toHexString(),
          payload: { ...intent },
        },
        async (session) => {
          const transaction = await this.query.transaction(
            transactionId,
            session,
          );
          if (!transaction)
            throw new ApplicationError(
              404,
              "NOT_FOUND",
              "Không tìm thấy giao dịch",
            );
          if (transaction.kind === "RETAIL")
            return this.retail.confirmWithinSession(
              session,
              actorId,
              transactionId,
              input,
            );
          if (transaction.status === "SETTLED")
            throw await this.alreadySettled(transactionId, session);
          if (
            transaction.status !== "PENDING" ||
            fromVndDecimal(transaction.amount_due) === "0"
          )
            throw invalidState();
          const sale = await this.query.sale(transactionId, session);
          if (!sale || !transaction.member_id) throw invalidState();
          if (!(await this.repository.member(transaction.member_id, session)))
            throw new ApplicationError(
              404,
              "NOT_FOUND",
              "Không tìm thấy hội viên",
            );
          // Phần riêng của Staff: kiểm căn cứ và số tiền, chạy SAU khi đã khóa member → transaction.
          return this.settleServiceSaleWithinSession(
            session,
            transaction,
            sale,
            async (verifiedAt) => {
              // US-68-TC12: còn lần thanh toán VNPAY chưa rõ kết quả thì Staff không thu tay chen vào.
              await this.inProgress.assertNone(transactionId, session);
              const review = await this.review.review(id, input, session);
              if (!review.canConfirm) {
                const code =
                  review.blockingCodes[0] ?? "INVALID_TRANSACTION_STATE";
                throw new ApplicationError(
                  409,
                  code,
                  "Không thể xác nhận khoản thu. Hãy kiểm tra lại giao dịch và căn cứ",
                );
              }
              const normalized = normalizePaymentReview(
                input,
                transaction.created_at,
                verifiedAt,
              );
              const amount = assertPaymentAmount(
                normalized.amount,
                review.amountDue,
              );
              return {
                method: normalized.method,
                reference: normalized.reference,
                amount,
                paidAt: normalized.receivedAt ?? verifiedAt,
                verifiedAt,
                actor: { type: "USER", id: new Types.ObjectId(actorId) },
                evidenceNote: normalized.evidenceNote,
                receivingAccountCode: normalized.receivingAccountCode,
                bankReference: normalized.bankReference,
              };
            },
          );
        },
      );
    } catch (error) {
      // Convert only the business reference constraint. Preserve driver transient/unknown-commit labels.
      if (
        error instanceof MongoServerError &&
        error.code === 11000 &&
        error.keyPattern?.reference === 1
      ) {
        throw new ApplicationError(
          409,
          "PAYMENT_REFERENCE_USED",
          "Tham chiếu đã dùng. Đối chiếu khoản thu gốc, không đổi mã để vượt xung đột",
        );
      }
      throw error;
    }
  }

  // US-68-F06: hàm settle nội bộ cho gói GYM/PT, dùng chung cho Staff (confirm ở trên) và cổng thanh toán (bước 5).
  // Trong CÙNG session: ghi payment APPLIED, invoice, kích hoạt gói, transaction SETTLED và thông báo.
  // preparePayment chạy sau khi đã khóa member → transaction (US-14) và trả về khoản thu đã xác minh.
  async settleServiceSaleWithinSession(
    session: ClientSession,
    transaction: Transaction,
    sale: ServiceSale,
    preparePayment: (verifiedAt: Date) => Promise<VerifiedPayment>,
  ) {
    const transactionId = transaction._id,
      memberId = transaction.member_id!;
    const paymentId = new Types.ObjectId(),
      invoiceId = new Types.ObjectId();
    const invoiceNo = `INV-${invoiceId.toHexString()}`;
    let verifiedAt = this.clock.now();
    let recipientId: string | undefined;
    let createdBy: string | undefined;
    // US-14 owns member -> transaction locks. Its hook runs AFTER acquiring both locks,
    // in the caller's session. Errors from any following step abort payment/invoice too.
    const activated = await this.activation.activateSaleWithinSession(
      session,
      { saleId: sale._id, memberId, transactionId },
      async () => {
        verifiedAt = this.clock.now();
        const payment = await preparePayment(verifiedAt);
        createdBy = actorIdOf(payment.actor);
        const buyer = await this.repository.member(memberId, session);
        if (!buyer) throw invalidState();
        recipientId = buyer.account_id?.toHexString();
        await this.repository.insertPayment(
          toAppliedPayment(paymentId, transactionId, payment),
          session,
        );
        // Số tiền payment đã được kiểm bằng amount_due (activation kiểm lại ngay sau hook này).
        await this.repository.insertInvoice(
          {
            _id: invoiceId,
            id: invoiceId,
            transaction_id: transactionId,
            invoice_no: invoiceNo,
            issued_at: verifiedAt,
            total_amount: toVndDecimal(payment.amount),
            buyer_snapshot: JSON.stringify({
              fullName: buyer.full_name,
              memberCode: buyer.member_code,
              phone: buyer.phone,
            }),
          },
          session,
        );
      },
    );
    const changed = await this.repository.settle(
      transactionId,
      transaction.version ?? 0,
      verifiedAt,
      session,
    );
    if (changed.modifiedCount !== 1) throw invalidState();
    const event = await this.notifications.persistBusinessEvent(
      session,
      {
        eventKey: `SERVICE_SALE_SETTLED:${sale._id.toHexString()}`,
        title:
          sale.operation === "UPGRADE"
            ? "Nâng cấp gói thành công"
            : sale.operation === "RENEW"
              ? "Gia hạn gói thành công"
              : "Đăng ký gói thành công",
        body: `${sale.operation !== "REGISTER" ? sale.operation + " · " : ""}Gói ${sale.plan_name_snapshot}: ${activated.startDate} – ${activated.endDate}. Giao dịch ${transaction.code}.`,
        memberId: memberId.toHexString(),
        transactionId: transactionId.toHexString(),
        createdBy,
      },
      recipientId ? [recipientId] : [],
    );
    const result = {
      transactionId: transactionId.toHexString(),
      transactionCode: transaction.code,
      status: "SETTLED",
      paymentId: paymentId.toHexString(),
      invoiceId: invoiceId.toHexString(),
      invoiceNo,
      saleId: sale._id.toHexString(),
      ...activated,
      notificationState: event.notificationState,
    };
    return {
      status: 200,
      body: result,
      resultIds: {
        transactionId,
        paymentId,
        invoiceId,
        saleId: sale._id,
        membershipId: activated.membershipId,
      },
    };
  }

  // Giao dịch đã thu rồi: trả lỗi kèm mã khoản thu, hóa đơn, gói để người dùng tra cứu.
  private async alreadySettled(id: Types.ObjectId, session: ClientSession) {
    const sale = await this.query.sale(id, session),
      payments = await this.query.paymentRows(id, session);
    const membership = sale
      ? await this.query.membership(sale._id, session)
      : null;
    const invoice = await this.repository.invoices
      .findOne({ transaction_id: id }, { _id: 1 })
      .session(session)
      .lean()
      .exec();
    const details: ErrorDetail[] = [
      { field: "transactionId", message: id.toHexString() },
    ];
    // US-68: báo id của khoản đã áp dụng, không phải khoản cổng UNAPPLIED.
    const applied = payments.find(
      (row) =>
        row.status === "SUCCEEDED" && row.allocation_status !== "UNAPPLIED",
    );
    for (const [field, value] of Object.entries({
      saleId: sale?._id,
      paymentId: applied?._id,
      invoiceId: invoice?._id,
      membershipId: membership?._id,
    }))
      if (value) details.push({ field, message: value.toHexString() });
    return new ApplicationError(
      409,
      "TRANSACTION_ALREADY_SETTLED",
      "Giao dịch đã hoàn tất. Không thu thêm tiền",
      details,
    );
  }
}
