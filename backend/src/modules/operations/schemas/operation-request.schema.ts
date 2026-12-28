// Tầng dữ liệu (EN-02 bước 2): cấu trúc collection operation_requests, mỗi record là kết quả đã commit của một lệnh có Idempotency-Key.
// Không lưu credential, mật khẩu thô hay secret; record chỉ được insert trong transaction thành công (EN-02-D01).
import { Schema, Types } from 'mongoose';

// EN-02-D01: các thao tác bắt buộc có Idempotency-Key. SHIFT_CREATE, SHIFT_UPDATE: PT tạo/sửa ca nháp (US-24);
// SHIFT_CONFIRM, SHIFT_CANCEL: PT công bố/hủy ca (US-25); PT_BOOKING_CREATE: Member đặt slot PT (US-28);
// PT_BOOKING_CANCEL_OWN: Member tự hủy, PT_BOOKING_CANCEL_SUPPORT: Staff/Admin hủy hỗ trợ (US-29);
// PT_BOOKING_COMPLETE: PT xác nhận buổi đã dạy, PT_BOOKING_CORRECT: Admin xác nhận hỗ trợ/rút xác nhận (US-64).
// PT_REVIEW_CREATE: Member gửi đánh giá buổi PT đã hoàn tất (US-65).
// CART_ADD_ITEM, CART_SET_ITEM, CART_REMOVE_ITEM: Member thêm/sửa số lượng/xóa dòng giỏ (US-40).
// ORDER_CREATE_WEBSITE: Member tạo đơn website từ giỏ đã xác nhận giá (US-41).
// VNPAY_ATTEMPT_CREATE: Member tạo lần thanh toán VNPAY Sandbox (US-68 bước 4).
// VNPAY_RECONCILE: Staff/Admin đối soát lần thanh toán VNPAY bằng QUERYDR (US-68 bước 7).
// VNPAY_REFUND: Staff/Admin hoàn nghĩa vụ qua lệnh REFUND VNPAY Sandbox (US-68 bước 10).
export const OPERATIONS = [
  "NOTIFICATION_BROADCAST_SEND",
  "RETURN_RECEIVE",
  "REFUND_CONFIRM",
  "REFUND_FAIL",
  "ORDER_CREATE_POS",
  "ORDER_CANCEL_OWN",
  "ORDER_CANCEL_SUPPORT",
  "RETAIL_LATE_RECEIPT",
  "SALE_REGISTER",
  "SALE_RENEW",
  "SALE_UPGRADE",
  "SALE_CANCEL",
  "PAYMENT_CONFIRM",
  "MEMBER_CREATE",
  "MEMBER_LINK",
  "SHIFT_CREATE",
  "SHIFT_UPDATE",
  "SHIFT_CONFIRM",
  "SHIFT_CANCEL",
  "ATTENDANCE_CHECK_IN",
  "ATTENDANCE_CHECK_OUT",
  "ATTENDANCE_CORRECT",
  "PT_BOOKING_CREATE",
  "PT_BOOKING_CANCEL_OWN",
  "PT_BOOKING_CANCEL_SUPPORT",
  "PT_BOOKING_COMPLETE",
  "PT_BOOKING_CORRECT",
  "PT_REVIEW_CREATE",
  "TRAINER_CREATE",
  "TRAINER_UPDATE",
  "PUBLIC_SESSION_CREATE",
  "PUBLIC_SESSION_UPDATE",
  "PUBLIC_SESSION_PUBLISH",
  "PUBLIC_SESSION_CANCEL",
  "CATEGORY_CREATE",
  "CATEGORY_UPDATE",
  "PRODUCT_CREATE",
  "PRODUCT_UPDATE",
  "STOCK_ADJUST_CREATE",
  "STOCK_ADJUST_UPDATE",
  "STOCK_ADJUST_POST",
  "STOCK_ISSUE_CREATE",
  "STOCK_ISSUE_UPDATE",
  "STOCK_ISSUE_POST",
  "STOCK_RECEIPT_CREATE",
  "STOCK_RECEIPT_UPDATE",
  "STOCK_RECEIPT_POST",
  "ORDER_PREPARE",
  "ORDER_FULFILL_WEBSITE",
  "ORDER_FULFILL_POS",
  "CART_ADD_ITEM",
  "CART_SET_ITEM",
  "CART_REMOVE_ITEM",
  "ORDER_CREATE_WEBSITE",
  "VNPAY_ATTEMPT_CREATE",
  "VNPAY_RECONCILE",
  "VNPAY_REFUND",
] as const;
export type Operation = (typeof OPERATIONS)[number];

export interface OperationRequest {
  _id: Types.ObjectId;
  actor_id: Types.ObjectId;
  operation: Operation;
  client_key: string;
  request_hash: string;
  result_ids: Record<string, unknown>;
  response_status: number;
  response_body: Record<string, unknown>;
  committed_at: Date;
}

export const OperationRequestSchema = new Schema<OperationRequest>(
  {
    // actor_id lấy từ người đang đăng nhập, không nhận từ client (EN-02-F04).
    actor_id: { type: Schema.Types.ObjectId, ref: "Account", required: true },
    operation: { type: String, required: true, enum: OPERATIONS },
    // UUID v4 do client tạo trong header Idempotency-Key.
    client_key: {
      type: String,
      required: true,
      lowercase: true,
      match:
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    },
    // SHA-256 (64 ký tự hex) của DTO đã chuẩn hóa cộng targetId.
    request_hash: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
    result_ids: { type: Schema.Types.Mixed, required: true, default: {} },
    response_status: { type: Schema.Types.Int32, required: true },
    response_body: { type: Schema.Types.Mixed, required: true, default: {} },
    committed_at: { type: Date, required: true },
  },
  {
    collection: "operation_requests",
    versionKey: false,
    strict: "throw",
    minimize: false,
  },
);

// EN-02-D01, EN-02-TC02: một actor + một thao tác + một key chỉ có một kết quả. Không có TTL vì là khóa tài chính.
OperationRequestSchema.index(
  { actor_id: 1, operation: 1, client_key: 1 },
  { unique: true, name: "operation_requests_actor_operation_key_unique" },
);
