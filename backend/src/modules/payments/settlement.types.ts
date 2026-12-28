// Tầng kiểu dữ liệu – US-68 bước 3: một khoản thu ĐÃ XÁC MINH, dùng chung cho Staff thu tay (US-22/US-45)
// và cổng thanh toán (US-68 bước 5), để hai đường cùng gọi một hàm settle nội bộ (spec US-68-F06).
import { Types } from 'mongoose';
import { toVndDecimal } from '../../common/utils/vnd-money';
import { PaymentMethod } from './schemas/payment.schema';

// Ai xác nhận khoản thu: nhân viên (USER, có id) hoặc cổng thanh toán (SYSTEM, không có người).
export type SettlementActor =
  { type: "USER"; id: Types.ObjectId } | { type: "SYSTEM" };

export interface VerifiedPayment {
  method: PaymentMethod;
  reference?: string; // tiền mặt không có tham chiếu → dùng CASH:<id payment>
  amount: string; // VND, đã kiểm bằng số tiền phải trả
  paidAt: Date; // giờ tiền vào (báo có / giờ cổng)
  verifiedAt: Date; // giờ server xác nhận
  actor: SettlementActor;
  evidenceNote?: string;
  receivingAccountCode?: string;
  bankReference?: string;
  // US-68-F08 (bước 5): chỉ có khi cổng VNPAY xác nhận.
  providerTransactionNo?: string; // vnp_TransactionNo
  providerAttemptId?: Types.ObjectId; // payment_attempts._id
  providerBankCode?: string; // vnp_BankCode
}

// Document payment SUCCEEDED + APPLIED để ghi vào MongoDB. verified_by chỉ có khi nhân viên xác nhận.
export function toAppliedPayment(
  paymentId: Types.ObjectId,
  transactionId: Types.ObjectId,
  payment: VerifiedPayment,
) {
  return {
    _id: paymentId,
    id: paymentId,
    transaction_id: transactionId,
    method: payment.method,
    reference: payment.reference ?? `CASH:${paymentId.toHexString()}`,
    amount: toVndDecimal(payment.amount),
    status: "SUCCEEDED" as const,
    allocation_status: "APPLIED" as const,
    verified_actor_type: payment.actor.type,
    ...(payment.actor.type === "USER" ? { verified_by: payment.actor.id } : {}),
    verified_at: payment.verifiedAt,
    paid_at: payment.paidAt,
    created_at: payment.verifiedAt,
    ...(payment.evidenceNote ? { evidence_note: payment.evidenceNote } : {}),
    ...(payment.receivingAccountCode
      ? {
          receiving_account_code: payment.receivingAccountCode,
          bank_reference: payment.bankReference,
        }
      : {}),
    ...(payment.providerTransactionNo
      ? { provider_transaction_no: payment.providerTransactionNo }
      : {}),
    ...(payment.providerAttemptId
      ? { provider_attempt_id: payment.providerAttemptId }
      : {}),
    ...(payment.providerBankCode
      ? { provider_bank_code: payment.providerBankCode }
      : {}),
  };
}

// US-68-F07, F08 (bước 6): khoản cổng đã thu thật nhưng KHÔNG áp dụng (tiền muộn/thừa) – cùng dữ liệu, chỉ khác allocation_status.
export function toUnappliedPayment(
  paymentId: Types.ObjectId,
  transactionId: Types.ObjectId,
  payment: VerifiedPayment,
) {
  return {
    ...toAppliedPayment(paymentId, transactionId, payment),
    allocation_status: "UNAPPLIED" as const,
  };
}

// Người tạo thông báo/sự kiện: id nhân viên, hoặc không có khi cổng xác nhận.
export function actorIdOf(actor: SettlementActor): string | undefined {
  return actor.type === "USER" ? actor.id.toHexString() : undefined;
}
