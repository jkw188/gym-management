// Tầng dữ liệu – US-68 bước 2: collection payment_attempts, mỗi dòng là MỘT lần Member mở cổng VNPAY cho một transaction.
// Index: merchant_ref duy nhất theo (environment, merchant_code); mỗi transaction chỉ một attempt chưa rõ kết quả.
import { Schema, Types } from "mongoose";
import { fromVndDecimal } from "../../../common/utils/vnd-money";

export const ATTEMPT_STATUSES = [
  "CREATED",
  "PENDING",
  "UNKNOWN",
  "SUCCEEDED",
  "FAILED",
  "EXPIRED",
] as const;
// Ba trạng thái "chưa rõ kết quả": còn giữ slot, chưa được tạo attempt mới (spec US-68-F02).
export const OPEN_ATTEMPT_STATUSES = ["CREATED", "PENDING", "UNKNOWN"] as const;
export const RECONCILIATION_STATES = [
  "NONE",
  "SCHEDULED",
  "MANUAL",
  "RESOLVED",
] as const;

export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];
export type ReconciliationState = (typeof RECONCILIATION_STATES)[number];

export interface PaymentAttempt {
  _id: Types.ObjectId;
  transaction_id: Types.ObjectId;
  owner_account_id: Types.ObjectId;
  provider: "VNPAY";
  environment: "SANDBOX";
  merchant_code: string;
  merchant_ref: string; // gửi VNPAY làm vnp_TxnRef
  expected_amount: Types.Decimal128; // VND, số nguyên dương
  status: AttemptStatus;
  expires_at: Date;
  create_date: string; // vnp_CreateDate đã gửi cổng (yyyyMMddHHmmss GMT+7), QUERYDR cần lại
  version: number;
  reconciliation_state: ReconciliationState;
  next_reconcile_at?: Date;
  reconcile_count: number;
  client_key?: string; // Idempotency-Key của lần tạo
  created_at: Date;
}

export const PaymentAttemptSchema = new Schema<PaymentAttempt>(
  {
    transaction_id: {
      type: Schema.Types.ObjectId,
      ref: "Transaction",
      required: true,
    },
    owner_account_id: { type: Schema.Types.ObjectId, required: true },
    // US-68-TC24: chỉ VNPAY Sandbox.
    provider: {
      type: String,
      required: true,
      enum: ["VNPAY"],
      default: "VNPAY",
    },
    environment: {
      type: String,
      required: true,
      enum: ["SANDBOX"],
      default: "SANDBOX",
    },
    merchant_code: { type: String, required: true, maxlength: 20 },
    merchant_ref: { type: String, required: true, maxlength: 100 },
    // US-68-TC03: số tiền phải là số nguyên dương (không nhận 0, số âm, số lẻ).
    expected_amount: {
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
    // US-68-TC17: trạng thái lần thử, mặc định CREATED khi vừa tạo URL.
    status: {
      type: String,
      required: true,
      enum: ATTEMPT_STATUSES,
      default: "CREATED",
    },
    expires_at: { type: Date, required: true },
    create_date: { type: String, required: true, match: /^\d{14}$/ },
    // Số nguyên 32 bit không âm, dùng để chặn ghi chồng khi cập nhật attempt.
    // Int32 tự chặn số lẻ và số vượt 2147483647; Mongoose KHÔNG áp min/max cho Int32 nên chặn số âm bằng validate.
    version: {
      type: Schema.Types.Int32,
      required: true,
      default: 0,
      validate: (value: number) => value >= 0,
    },
    // US-68-TC16: tiến độ đối soát QUERYDR (worker backoff 1, 5, 15 phút rồi MANUAL).
    reconciliation_state: {
      type: String,
      required: true,
      enum: RECONCILIATION_STATES,
      default: "NONE",
    },
    next_reconcile_at: { type: Date },
    reconcile_count: { type: Number, required: true, default: 0, min: 0 },
    client_key: { type: String, maxlength: 100 },
    created_at: { type: Date, required: true, default: Date.now },
  },
  { collection: "payment_attempts", versionKey: false },
);

// US-68-TC09: cùng một merchant_ref không được ghi hai lần trong cùng môi trường và merchant.
PaymentAttemptSchema.index(
  { environment: 1, merchant_code: 1, merchant_ref: 1 },
  { unique: true, name: "payment_attempts_merchant_ref_unique" },
);
// US-68-TC04: một transaction chỉ có một attempt CREATED/PENDING/UNKNOWN; attempt đã kết thúc không giữ slot.
PaymentAttemptSchema.index(
  { transaction_id: 1 },
  {
    unique: true,
    name: "payment_attempts_open_transaction_unique",
    partialFilterExpression: { status: { $in: [...OPEN_ATTEMPT_STATUSES] } },
  },
);
// Worker đối soát tìm attempt tới hạn QUERYDR.
PaymentAttemptSchema.index(
  { reconciliation_state: 1, next_reconcile_at: 1 },
  { name: "payment_attempts_reconcile_due" },
);
