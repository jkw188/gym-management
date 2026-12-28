// Tầng dữ liệu – US-68 bước 10 (F12, D05): collection refund_gateway_attempts, mỗi dòng là MỘT lệnh REFUND gửi VNPAY Sandbox
// cho một nghĩa vụ hoàn. Tách khỏi refund_attempts (ghi thao tác chi tay US-46). Index: request_id duy nhất; mỗi refund chỉ một lệnh chưa rõ.
import { Schema, Types } from "mongoose";
import { fromVndDecimal } from "../../../common/utils/vnd-money";

export const REFUND_GATEWAY_STATUSES = [
  "CREATED",
  "ACCEPTED",
  "PENDING",
  "UNKNOWN",
  "SUCCEEDED",
  "FAILED",
] as const;
// Lệnh "chưa rõ kết quả": còn giữ ngân sách và chặn gửi lệnh mới (US-68-F13, D22).
export const OPEN_REFUND_GATEWAY_STATUSES = [
  "CREATED",
  "ACCEPTED",
  "PENDING",
  "UNKNOWN",
] as const;
export type RefundGatewayStatus = (typeof REFUND_GATEWAY_STATUSES)[number];

export interface RefundGatewayAttempt {
  _id: Types.ObjectId;
  refund_id: Types.ObjectId;
  payment_id: Types.ObjectId;
  request_id: string; // vnp_RequestId đã gửi cổng
  amount: Types.Decimal128; // VND, số nguyên dương
  transaction_type: "02" | "03"; // 02 hoàn đủ, 03 hoàn một phần (D19)
  environment: "SANDBOX";
  status: RefundGatewayStatus;
  approved_by: Types.ObjectId; // Staff/Admin bấm hoàn
  provider_response_code?: string;
  created_at: Date;
  updated_at: Date;
}

export const RefundGatewayAttemptSchema = new Schema<RefundGatewayAttempt>(
  {
    refund_id: { type: Schema.Types.ObjectId, required: true },
    payment_id: { type: Schema.Types.ObjectId, required: true },
    request_id: { type: String, required: true, maxlength: 64 },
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
    transaction_type: { type: String, required: true, enum: ["02", "03"] },
    environment: {
      type: String,
      required: true,
      enum: ["SANDBOX"],
      default: "SANDBOX",
    },
    status: {
      type: String,
      required: true,
      enum: REFUND_GATEWAY_STATUSES,
      default: "CREATED",
    },
    approved_by: { type: Schema.Types.ObjectId, required: true },
    provider_response_code: { type: String, maxlength: 10 },
    created_at: { type: Date, required: true },
    updated_at: { type: Date, required: true },
  },
  { collection: "refund_gateway_attempts", versionKey: false },
);

// F12: mỗi lệnh gửi cổng một request_id riêng.
RefundGatewayAttemptSchema.index(
  { request_id: 1 },
  { unique: true, name: "refund_gateway_attempts_request_unique" },
);
// US-68-TC22 (D22, D23): một nghĩa vụ hoàn chỉ có một lệnh chưa rõ kết quả; lệnh FAILED/SUCCEEDED không giữ slot.
RefundGatewayAttemptSchema.index(
  { refund_id: 1 },
  {
    unique: true,
    name: "refund_gateway_attempts_open_refund_unique",
    partialFilterExpression: {
      status: { $in: [...OPEN_REFUND_GATEWAY_STATUSES] },
    },
  },
);
// D24: tính ngân sách hoàn theo payment.
RefundGatewayAttemptSchema.index(
  { payment_id: 1 },
  { name: "refund_gateway_attempts_payment" },
);
