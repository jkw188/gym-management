// Tầng dữ liệu (US-17 bước 1): cấu trúc collection service_sales theo báo cáo mục 4.2.11 – mỗi document là một lần bán gói.
// US-17 chỉ ĐỌC; luồng tạo/hủy sale thuộc US-14/16. Index unique transaction_id do EN-02 (financial-integrity.ts) tạo.
import { Schema, Types } from 'mongoose';

export type SaleOperation = "REGISTER" | "RENEW" | "UPGRADE";
export type SaleChannel = "COUNTER" | "SELF_SERVICE";
// US-18-F03: cách trả dự kiến của Member, chỉ là ý định thanh toán (không phải đã trả). Quầy và DTO Member dùng chung.
export const PREFERRED_PAYMENT_METHODS = ["CASH", "TRANSFER"] as const;
export type PreferredPaymentMethod = (typeof PREFERRED_PAYMENT_METHODS)[number];

export interface ServiceSale {
  _id: Types.ObjectId;
  id: Types.ObjectId;
  transaction_id: Types.ObjectId;
  member_id: Types.ObjectId; // chủ sở hữu của sale (US-17-F01)
  plan_id: Types.ObjectId;
  operation: SaleOperation;
  previous_sale_id?: Types.ObjectId;
  channel: SaleChannel;
  preferred_payment_method?: PreferredPaymentMethod;
  start_date: string; // YYYY-MM-DD theo giờ Việt Nam
  end_date: string;
  plan_name_snapshot: string; // US-17-F02: hiển thị theo snapshot lúc bán, không theo gói hiện tại
  benefits_snapshot: string;
  list_price_snapshot: Types.Decimal128;
  credit_amount: Types.Decimal128;
  sessions_snapshot: number;
  policy_snapshot: string;
  requested_start_date?: string;
  duration_days_snapshot?: number;
  kind_snapshot?: "GYM" | "PT";
  plan_version_snapshot?: number;
  created_at?: Date;
  source_membership_id?: Types.ObjectId;
  source_version_snapshot?: number;
  conversion_policy_id?: Types.ObjectId;
  conversion_policy_version_snapshot?: number;
  valuation_date?: string;
  quote_expires_at?: Date;
  raw_credit_snapshot?: Types.Decimal128;
  excess_credit_snapshot?: Types.Decimal128;
  carried_sessions_used_snapshot?: number;
}

export const ServiceSaleSchema = new Schema<ServiceSale>(
  {
    id: { type: Schema.Types.ObjectId, required: true },
    transaction_id: {
      type: Schema.Types.ObjectId,
      ref: "Transaction",
      required: true,
    },
    member_id: { type: Schema.Types.ObjectId, ref: "Member", required: true },
    plan_id: { type: Schema.Types.ObjectId, required: true },
    operation: {
      type: String,
      required: true,
      maxlength: 20,
      enum: ["REGISTER", "RENEW", "UPGRADE"],
    },
    previous_sale_id: {
      type: Schema.Types.ObjectId,
      ref: "ServiceSale",
      required: function () {
        return this.operation === "RENEW" || this.operation === "UPGRADE";
      },
    },
    channel: {
      type: String,
      enum: ["COUNTER", "SELF_SERVICE"],
      required: true,
      default: "COUNTER",
    },
    preferred_payment_method: { type: String, enum: PREFERRED_PAYMENT_METHODS },
    start_date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    end_date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    plan_name_snapshot: { type: String, required: true, maxlength: 120 },
    benefits_snapshot: { type: String, required: true, maxlength: 1000 },
    list_price_snapshot: { type: Schema.Types.Decimal128, required: true },
    credit_amount: { type: Schema.Types.Decimal128, required: true },
    sessions_snapshot: { type: Schema.Types.Int32, required: true, min: 0 },
    policy_snapshot: { type: String, required: true, maxlength: 2000 },
    requested_start_date: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    duration_days_snapshot: { type: Schema.Types.Int32, min: 1 },
    kind_snapshot: { type: String, enum: ["GYM", "PT"] },
    plan_version_snapshot: {
      type: Number,
      min: 0,
      validate: Number.isSafeInteger,
    },
    created_at: { type: Date },
    source_membership_id: {
      type: Schema.Types.ObjectId,
      ref: "Membership",
      required: upgradeRequired,
    },
    source_version_snapshot: {
      type: Number,
      min: 0,
      validate: Number.isSafeInteger,
      required: upgradeRequired,
    },
    conversion_policy_id: {
      type: Schema.Types.ObjectId,
      ref: "PlanPolicy",
      required: upgradeRequired,
    },
    conversion_policy_version_snapshot: {
      type: Number,
      min: 0,
      validate: Number.isSafeInteger,
      required: upgradeRequired,
    },
    valuation_date: {
      type: String,
      match: /^\d{4}-\d{2}-\d{2}$/,
      required: upgradeRequired,
    },
    quote_expires_at: { type: Date, required: upgradeRequired },
    raw_credit_snapshot: {
      type: Schema.Types.Decimal128,
      required: upgradeRequired,
      validate: validCredit,
    },
    excess_credit_snapshot: {
      type: Schema.Types.Decimal128,
      required: upgradeRequired,
      validate: validCredit,
    },
    carried_sessions_used_snapshot: {
      type: Schema.Types.Int32,
      min: 0,
      required: upgradeRequired,
    },
  },
  { collection: "service_sales", id: false, versionKey: false },
);

// Spec US-17 mục 2: index service_sales.member_id để lọc theo chủ sở hữu ngay trong DB, xếp mới nhất trước.
ServiceSaleSchema.index(
  { member_id: 1, _id: -1 },
  { name: "service_sales_member_desc" },
);
ServiceSaleSchema.index(
  { transaction_id: 1 },
  { unique: true, name: "service_sales_transaction_unique" },
);
ServiceSaleSchema.index(
  { member_id: 1, kind_snapshot: 1 },
  { name: "service_sales_member_kind" },
);
ServiceSaleSchema.index(
  { source_membership_id: 1, created_at: -1 },
  { name: "service_sales_upgrade_source" },
);

function upgradeRequired(this: ServiceSale) {
  return this.operation === "UPGRADE";
}
function validCredit(value: Types.Decimal128 | undefined) {
  return (
    value === undefined ||
    (/^\d+$/.test(value.toString()) &&
      BigInt(value.toString()) <= 999999999999n)
  );
}
