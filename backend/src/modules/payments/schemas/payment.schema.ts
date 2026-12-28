// Tầng dữ liệu (US-17 bước 1): cấu trúc collection payments theo báo cáo mục 4.2.23 – một lần thu tiền cho một transaction.
// US-17 chỉ ĐỌC method/amount/paid_at; reference và verified_by là thông tin đối chiếu nội bộ (US-17-F04).
import { Schema, Types } from "mongoose";
import { fromVndDecimal } from "../../../common/utils/vnd-money";

// US-68 bước 2: thêm VNPAY; allocation_status cho biết khoản thu có được dùng để trả giao dịch không;
// verified_actor_type: USER = nhân viên xác nhận, SYSTEM = cổng thanh toán xác nhận (không có verified_by).
export type PaymentMethod = "CASH" | "TRANSFER" | "VNPAY";
export type PaymentStatus = "PENDING" | "SUCCEEDED" | "FAILED";
export type PaymentAllocationStatus = "APPLIED" | "UNAPPLIED";
export type PaymentActorType = "USER" | "SYSTEM";

export interface Payment {
  _id: Types.ObjectId;
  id: Types.ObjectId;
  transaction_id: Types.ObjectId;
  method: PaymentMethod;
  reference: string;
  amount: Types.Decimal128;
  status: PaymentStatus;
  verified_by?: Types.ObjectId;
  paid_at?: Date;
  verified_at?: Date;
  evidence_note?: string;
  receiving_account_code?: string;
  bank_reference?: string;
  created_at?: Date;
  receipt_purpose?: "ORDER_SETTLEMENT" | "LATE_CANCELLED_ORDER";
  allocation_status?: PaymentAllocationStatus;
  verified_actor_type?: PaymentActorType;
  provider_transaction_no?: string;
  provider_attempt_id?: Types.ObjectId;
  provider_bank_code?: string;
}

export const PaymentSchema = new Schema<Payment>(
  {
    id: { type: Schema.Types.ObjectId, required: true },
    transaction_id: {
      type: Schema.Types.ObjectId,
      ref: "Transaction",
      required: true,
    },
    method: {
      type: String,
      required: true,
      maxlength: 20,
      enum: ["CASH", "TRANSFER", "VNPAY"],
    },
    reference: { type: String, required: true, maxlength: 100 },
    amount: {
      type: Schema.Types.Decimal128,
      required: true,
      validate: function (this: Payment, value: Types.Decimal128) {
        if (this.status !== "SUCCEEDED") return true;
        try {
          return fromVndDecimal(value) !== "0";
        } catch {
          return false;
        }
      },
    },
    status: {
      type: String,
      required: true,
      maxlength: 20,
      enum: ["PENDING", "SUCCEEDED", "FAILED"],
    },
    // US-68-TC19: payment cũ không ghi người xác nhận thì mặc định là USER (nhân viên), như trước US-68.
    verified_actor_type: {
      type: String,
      enum: ["USER", "SYSTEM"],
      default: "USER",
    },
    // US-68-TC06: chỉ bắt buộc verified_by khi nhân viên xác nhận; cổng (SYSTEM) không có người xác nhận.
    verified_by: {
      type: Schema.Types.ObjectId,
      required: function (this: Payment) {
        return (
          this.status === "SUCCEEDED" && this.verified_actor_type !== "SYSTEM"
        );
      },
    },
    paid_at: {
      type: Date,
      required: function (this: Payment) {
        return this.status === "SUCCEEDED";
      },
    },
    verified_at: { type: Date },
    evidence_note: { type: String, maxlength: 500 },
    receiving_account_code: { type: String, maxlength: 40 },
    bank_reference: { type: String, maxlength: 100 },
    created_at: { type: Date, default: Date.now },
    receipt_purpose: {
      type: String,
      enum: ["ORDER_SETTLEMENT", "LATE_CANCELLED_ORDER"],
      default: "ORDER_SETTLEMENT",
    },
    // US-68-TC11/TC19: mặc định APPLIED để mọi chỗ ghi payment cũ (CASH/TRANSFER) giữ nguyên nghĩa "khoản trả cho giao dịch".
    allocation_status: {
      type: String,
      enum: ["APPLIED", "UNAPPLIED"],
      default: "APPLIED",
    },
    // Thông tin cổng VNPAY: số giao dịch phía VNPAY, lần thử (payment_attempts) và mã ngân hàng.
    provider_transaction_no: { type: String, maxlength: 50 },
    provider_attempt_id: { type: Schema.Types.ObjectId },
    provider_bank_code: { type: String, maxlength: 20 },
  },
  { collection: "payments", id: false, versionKey: false },
);
PaymentSchema.index({ transaction_id: 1 }, { name: "payments_transaction" });
PaymentSchema.index(
  { status: 1, paid_at: -1, _id: -1 },
  { name: "payments_status_paid" },
);
