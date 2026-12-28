// Tầng dữ liệu – US-68 bước 2: collection gateway_reconciliation_cases, hồ sơ cần Staff đối soát
// khi tiền cổng đến muộn/thừa, sai số tiền, thiếu giờ thanh toán, chưa rõ kết quả hoặc mâu thuẫn.
import { Schema, Types } from "mongoose";

export const RECONCILIATION_CAUSES = [
  "LATE_PAYMENT",
  "EXCESS_PAYMENT",
  "AMOUNT_MISMATCH",
  "MISSING_PAY_DATE",
  "UNKNOWN_OUTCOME",
  "CONFLICT",
] as const;

export interface GatewayReconciliationCase {
  _id: Types.ObjectId;
  attempt_id: Types.ObjectId;
  payment_id?: Types.ObjectId;
  cause: (typeof RECONCILIATION_CAUSES)[number];
  status: "OPEN" | "RESOLVED";
  resolution_note?: string;
  resolved_by?: Types.ObjectId;
  created_at: Date;
  resolved_at?: Date;
}

export const GatewayReconciliationCaseSchema =
  new Schema<GatewayReconciliationCase>(
    {
      attempt_id: { type: Schema.Types.ObjectId, required: true },
      payment_id: { type: Schema.Types.ObjectId },
      // US-68-TC10: lý do mở case, chỉ trong danh sách spec mục 4.
      cause: { type: String, required: true, enum: RECONCILIATION_CAUSES },
      status: {
        type: String,
        required: true,
        enum: ["OPEN", "RESOLVED"],
        default: "OPEN",
      },
      resolution_note: { type: String, maxlength: 500 },
      resolved_by: { type: Schema.Types.ObjectId },
      created_at: { type: Date, required: true, default: Date.now },
      resolved_at: { type: Date },
    },
    { collection: "gateway_reconciliation_cases", versionKey: false },
  );

// Hàng đợi đối soát của Staff: case OPEN, cũ trước.
GatewayReconciliationCaseSchema.index(
  { status: 1, created_at: 1 },
  { name: "gateway_cases_status_created" },
);
GatewayReconciliationCaseSchema.index(
  { attempt_id: 1 },
  { name: "gateway_cases_attempt" },
);
