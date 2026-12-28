// Tầng dữ liệu – cấu trúc collection refunds (nghĩa vụ hoàn tiền US-46) và index.
import { Schema, Types } from "mongoose";
import { fromVndDecimal } from "../../common/utils/vnd-money";

export const REFUND_STATUSES = ["PENDING", "SUCCEEDED", "FAILED"] as const;
// US-68 bước 2: lý do hoàn mới cho tiền cổng đến muộn/thừa; refund GYM/PT không có order nên dùng transaction_id.
export const REFUND_REASONS = [
  "CANCELLATION",
  "RETURN",
  "LATE_GATEWAY_PAYMENT",
  "EXCESS_GATEWAY_PAYMENT",
] as const;
export interface Refund {
  _id: Types.ObjectId;
  id: Types.ObjectId;
  return_id?: Types.ObjectId;
  order_id?: Types.ObjectId;
  transaction_id?: Types.ObjectId;
  payment_id: Types.ObjectId;
  reason: (typeof REFUND_REASONS)[number];
  reference: string;
  obligation_key: string;
  amount: Types.Decimal128;
  status: (typeof REFUND_STATUSES)[number];
  created_at: Date;
  created_by?: Types.ObjectId;
  actor_type: "USER" | "SYSTEM";
  refunded_at?: Date;
  version: number;
  method?: "CASH" | "TRANSFER" | "VNPAY";
  payout_reference_key?: string;
  payout_evidence?: {
    evidenceNote: string;
    payoutAccountCode?: string;
    bankReference?: string;
    cashVoucherReference?: string;
  };
  verified_at?: Date;
  verified_by?: Types.ObjectId;
  failure_code?: string;
}
export const RefundSchema = new Schema<Refund>(
  {
    id: {
      type: Schema.Types.ObjectId,
      required: true,
      default: function (this: Refund) {
        return this._id;
      },
      validate: function (this: Refund, id: Types.ObjectId) {
        return id.equals(this._id);
      },
    },
    return_id: Schema.Types.ObjectId,
    // US-68-TC14: phải có ít nhất một trong hai – order_id (đơn bán lẻ) hoặc transaction_id (GYM/PT không có đơn).
    order_id: {
      type: Schema.Types.ObjectId,
      required: function (this: Refund) {
        return !this.transaction_id;
      },
    },
    transaction_id: { type: Schema.Types.ObjectId },
    payment_id: { type: Schema.Types.ObjectId, required: true },
    reason: { type: String, required: true, enum: REFUND_REASONS },
    reference: { type: String, required: true, maxlength: 100 },
    obligation_key: { type: String, required: true, maxlength: 100 },
    amount: {
      type: Schema.Types.Decimal128,
      required: true,
      validate: (value: Types.Decimal128) => {
        try {
          return BigInt(fromVndDecimal(value)) > 0n;
        } catch {
          return false;
        }
      },
    },
    status: { type: String, required: true, enum: REFUND_STATUSES },
    created_at: { type: Date, required: true },
    created_by: Schema.Types.ObjectId,
    actor_type: { type: String, required: true, enum: ["USER", "SYSTEM"] },
    refunded_at: Date,
    version: {
      type: Schema.Types.Int32,
      required: true,
      default: 0,
      min: 0,
      max: 2147483647,
    },
    method: { type: String, enum: ["CASH", "TRANSFER", "VNPAY"] },
    payout_reference_key: String,
    payout_evidence: {
      type: new Schema(
        {
          evidenceNote: {
            type: String,
            required: true,
            minlength: 10,
            maxlength: 500,
          },
          payoutAccountCode: String,
          bankReference: String,
          cashVoucherReference: String,
        },
        { _id: false, strict: "throw" },
      ),
    },
    verified_at: Date,
    verified_by: Schema.Types.ObjectId,
    failure_code: String,
  },
  { collection: "refunds", strict: "throw", versionKey: false, id: false },
);
RefundSchema.index(
  { reference: 1 },
  { unique: true, name: "refunds_reference_unique" },
);
RefundSchema.index(
  { payout_reference_key: 1 },
  {
    unique: true,
    partialFilterExpression: { payout_reference_key: { $type: "string" } },
    name: "refunds_payout_reference_unique",
  },
);
RefundSchema.index(
  { obligation_key: 1 },
  { unique: true, name: "refunds_obligation_unique" },
);
RefundSchema.index(
  { order_id: 1, created_at: -1, _id: -1 },
  { name: "refunds_order_created" },
);
RefundSchema.index({ payment_id: 1 }, { name: "refunds_payment" });
RefundSchema.index(
  { status: 1, created_at: -1, _id: -1 },
  { name: "refunds_status_created" },
);
RefundSchema.index(
  { status: 1, refunded_at: -1, _id: -1 },
  { name: "refunds_status_refunded" },
);
