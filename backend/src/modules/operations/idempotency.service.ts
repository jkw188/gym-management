// Tầng nghiệp vụ (EN-02 bước 3): chống xử lý lặp theo Idempotency-Key và tra cứu kết quả lệnh đã commit.
// Cùng actor + operation + key chỉ có một kết quả; gửi lại thì trả lại kết quả gốc, không ghi thêm.
import { Injectable } from '@nestjs/common';
import { ClientSession, MongoServerError } from 'mongodb';
import { Types } from 'mongoose';
import { createHash } from 'node:crypto';
import { ApplicationError } from '../../common/errors/application-error';
import { TransactionRunner } from '../../infrastructure/transaction/transaction-runner';
import { AuthPrincipal } from '../auth/auth.types';
import { RoleCode } from '../users/schemas/role.schema';
import { OperationRequestsRepository } from './operation-requests.repository';
import { Operation } from './schemas/operation-request.schema';
import { ACCESS_POLICY } from '../users/access.policy';

// Lệnh nghiệp vụ cần chống lặp. actorId lấy từ người đang đăng nhập, không nhận từ client (EN-02-F04).
export interface IdempotentCommand {
  actorId: string;
  operation: Operation;
  clientKey: string;
  payload: Record<string, unknown>; // DTO đã chuẩn hóa
  targetId?: string; // id đối tượng bị tác động (vd transaction cần thu tiền)
}

// Kết quả work trả về: mã HTTP, body cho client và các id đã tạo.
export interface WorkResult {
  status: number;
  body: Record<string, unknown>;
  resultIds: Record<string, unknown>;
}
export interface OperationResult {
  status: number;
  body: Record<string, unknown>;
}

// Catalog quyền: năm thao tác S02 dành cho STAFF và ADMIN; ca làm việc S04 chỉ dành cho TRAINER (US-24-F01, US-25).
const OPERATION_ROLES: Record<Operation, RoleCode[]> = {
  ATTENDANCE_CHECK_IN: ACCESS_POLICY["attendance.record"].roles,
  ATTENDANCE_CHECK_OUT: ACCESS_POLICY["attendance.record"].roles,
  ATTENDANCE_CORRECT: ACCESS_POLICY["attendance.correct"].roles,
  NOTIFICATION_BROADCAST_SEND: ACCESS_POLICY["notifications.broadcast"].roles,
  RETURN_RECEIVE: ACCESS_POLICY["returns.manage"].roles,
  REFUND_CONFIRM: ACCESS_POLICY["refunds.confirmPayout"].roles,
  REFUND_FAIL: ACCESS_POLICY["refunds.confirmPayout"].roles,
  ORDER_CREATE_POS: ACCESS_POLICY["pos.create"].roles,
  ORDER_CANCEL_OWN: ACCESS_POLICY["orders.cancelOwn"].roles,
  ORDER_CANCEL_SUPPORT: ACCESS_POLICY["orders.cancelSupport"].roles,
  RETAIL_LATE_RECEIPT: ACCESS_POLICY["transactions.confirmPayment"].roles,
  ORDER_PREPARE: ACCESS_POLICY["orders.prepare"].roles,
  ORDER_FULFILL_WEBSITE: ACCESS_POLICY["orders.fulfill"].roles,
  ORDER_FULFILL_POS: ACCESS_POLICY["pos.fulfill"].roles,
  STOCK_ADJUST_CREATE: ACCESS_POLICY["stockAdjustments.manage"].roles,
  STOCK_ADJUST_UPDATE: ACCESS_POLICY["stockAdjustments.manage"].roles,
  STOCK_ADJUST_POST: ACCESS_POLICY["stockAdjustments.manage"].roles,
  STOCK_ISSUE_CREATE: ACCESS_POLICY["stockIssues.manage"].roles,
  STOCK_ISSUE_UPDATE: ACCESS_POLICY["stockIssues.manage"].roles,
  STOCK_ISSUE_POST: ACCESS_POLICY["stockIssues.manage"].roles,
  STOCK_RECEIPT_CREATE: ACCESS_POLICY["stockReceipts.manage"].roles,
  STOCK_RECEIPT_UPDATE: ACCESS_POLICY["stockReceipts.manage"].roles,
  STOCK_RECEIPT_POST: ACCESS_POLICY["stockReceipts.manage"].roles,
  CATEGORY_CREATE: ACCESS_POLICY["categories.manage"].roles,
  CATEGORY_UPDATE: ACCESS_POLICY["categories.manage"].roles,
  PRODUCT_CREATE: ACCESS_POLICY["products.manage"].roles,
  PRODUCT_UPDATE: ACCESS_POLICY["products.manage"].roles,
  PUBLIC_SESSION_CREATE: ACCESS_POLICY["publicSessions.manage"].roles,
  PUBLIC_SESSION_UPDATE: ACCESS_POLICY["publicSessions.manage"].roles,
  PUBLIC_SESSION_PUBLISH: ACCESS_POLICY["publicSessions.manage"].roles,
  PUBLIC_SESSION_CANCEL: ACCESS_POLICY["publicSessions.manage"].roles,
  TRAINER_CREATE: ACCESS_POLICY["trainers.manage"].roles,
  TRAINER_UPDATE: ACCESS_POLICY["trainers.manage"].roles,
  // US-18 mục 2: Member tra cứu được kết quả đăng ký/hủy do chính mình tạo (vẫn chỉ tìm theo actor đang đăng nhập).
  SALE_REGISTER: [
    ...ACCESS_POLICY["serviceSales.create"].roles,
    ...ACCESS_POLICY["serviceSales.registerOwn"].roles,
  ],
  // US-19-TC09: quầy (serviceSales.create) và Member tự gia hạn (serviceSales.renewOwn); vẫn chỉ tra theo actor đang đăng nhập.
  SALE_RENEW: [
    ...ACCESS_POLICY["serviceSales.create"].roles,
    ...ACCESS_POLICY["serviceSales.renewOwn"].roles,
  ],
  // US-20-TC10: quầy (serviceSales.create) và Member tự nâng cấp (serviceSales.upgradeOwn); vẫn chỉ tra theo actor đang đăng nhập.
  SALE_UPGRADE: [
    ...ACCESS_POLICY["serviceSales.create"].roles,
    ...ACCESS_POLICY["serviceSales.upgradeOwn"].roles,
  ],
  SALE_CANCEL: [
    ...ACCESS_POLICY["serviceSales.cancel"].roles,
    ...ACCESS_POLICY["serviceSales.cancelOwn"].roles,
  ],
  PAYMENT_CONFIRM: ACCESS_POLICY["transactions.confirmPayment"].roles,
  MEMBER_CREATE: ACCESS_POLICY["members.create"].roles,
  MEMBER_LINK: ACCESS_POLICY["members.link"].roles,
  SHIFT_CREATE: ["TRAINER"],
  SHIFT_UPDATE: ["TRAINER"],
  // US-25: quyền shifts.confirmOwn/cancelOwn chỉ cho TRAINER.
  SHIFT_CONFIRM: ["TRAINER"],
  SHIFT_CANCEL: ["TRAINER"],
  // US-28: quyền ptBookings.createOwn chỉ cho MEMBER.
  PT_BOOKING_CREATE: ACCESS_POLICY["ptBookings.createOwn"].roles,
  // US-29: quyền ptBookings.cancelOwn chỉ cho MEMBER; ptBookings.cancelSupport cho STAFF/ADMIN.
  PT_BOOKING_CANCEL_OWN: ACCESS_POLICY["ptBookings.cancelOwn"].roles,
  PT_BOOKING_CANCEL_SUPPORT: ACCESS_POLICY["ptBookings.cancelSupport"].roles,
  // US-64: quyền ptBookings.completeOwn chỉ cho TRAINER.
  PT_BOOKING_COMPLETE: ACCESS_POLICY["ptBookings.completeOwn"].roles,
  // US-64-C01, C02: quyền ptBookings.correct chỉ cho ADMIN.
  PT_BOOKING_CORRECT: ACCESS_POLICY["ptBookings.correct"].roles,
  // US-65: quyền ptReviews.createOwn chỉ cho MEMBER.
  PT_REVIEW_CREATE: ACCESS_POLICY["ptReviews.createOwn"].roles,
  // US-40: quyền cart.writeOwn chỉ cho MEMBER.
  CART_ADD_ITEM: ACCESS_POLICY["cart.writeOwn"].roles,
  CART_SET_ITEM: ACCESS_POLICY["cart.writeOwn"].roles,
  CART_REMOVE_ITEM: ACCESS_POLICY["cart.writeOwn"].roles,
  // US-41: key tạo đơn website chỉ MEMBER tra cứu được, theo quyền orders.createOwn.
  ORDER_CREATE_WEBSITE: ACCESS_POLICY["orders.createOwn"].roles,
  // US-68 bước 4 (D01): key tạo lần thanh toán VNPAY chỉ MEMBER tra cứu được, theo quyền payments.vnpayOwn.
  VNPAY_ATTEMPT_CREATE: ACCESS_POLICY["payments.vnpayOwn"].roles,
  // US-68 bước 7: key đối soát QUERYDR chỉ STAFF/ADMIN tra cứu được, theo quyền payments.vnpayReconcile.
  VNPAY_RECONCILE: ACCESS_POLICY["payments.vnpayReconcile"].roles,
  // US-68 bước 10: key hoàn qua cổng theo quyền xác minh chi hoàn US-46 (STAFF/ADMIN).
  VNPAY_REFUND: ACCESS_POLICY["refunds.confirmPayout"].roles,
};

// Số lần thử lại khi hai request cùng key chạy đua và request này thua ở unique index.
const MAX_DUPLICATE_RETRIES = 3;

@Injectable()
export class IdempotencyService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly requests: OperationRequestsRepository,
  ) {}

  // Chạy work đúng một lần cho mỗi key. work ghi bằng session được truyền vào; record kết quả được insert
  // trong CÙNG transaction, nên work lỗi thì cả dữ liệu nghiệp vụ lẫn record đều rollback (EN-02-TC07).
  async execute(
    command: IdempotentCommand,
    work: (session: ClientSession) => Promise<WorkResult>,
  ): Promise<OperationResult> {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        command.clientKey,
      )
    ) {
      throw new ApplicationError(
        400,
        "VALIDATION_ERROR",
        "Idempotency-Key phải là UUID v4",
      );
    }
    const clientKey = command.clientKey.toLowerCase();
    const actorId = new Types.ObjectId(command.actorId);
    const requestHash = hashRequest(command.payload, command.targetId);

    for (let attempt = 1; ; attempt++) {
      try {
        return await this.transactions.run(async (session) => {
          const existing = await this.requests.findByKey(
            actorId,
            command.operation,
            clientKey,
            session,
          );
          if (existing) {
            // EN-02-TC06: cùng key nhưng payload/target khác sau chuẩn hóa thì từ chối, không ghi thêm.
            if (existing.request_hash !== requestHash) {
              throw new ApplicationError(
                409,
                "IDEMPOTENCY_CONFLICT",
                "Khóa yêu cầu đã dùng cho dữ liệu khác",
              );
            }
            // EN-02-TC04, EN-02-TC07: trả lại đúng mã HTTP và body gốc, không chạy work lần nữa.
            return {
              status: existing.response_status,
              body: existing.response_body,
            };
          }

          const result = await work(session);
          assertSafeResult(result);
          await this.requests.insert(
            {
              actorId,
              operation: command.operation,
              clientKey,
              requestHash,
              resultIds: result.resultIds,
              responseStatus: result.status,
              responseBody: result.body,
              committedAt: new Date(),
            },
            session,
          );
          return { status: result.status, body: result.body };
        });
      } catch (error) {
        // EN-02-TC05: hai request cùng key chạy đua, unique index chặn request thua và transaction của nó bị abort.
        // Thử lại cùng key để đọc record của request thắng; quá số lần thì ném lỗi, không báo thành công giả.
        // Trùng index nghiệp vụ khác (vd payments.reference) là lỗi nghiệp vụ: ném ngay, không retry (EN-02-F03).
        if (isOperationKeyDuplicate(error)) {
          if (attempt < MAX_DUPLICATE_RETRIES) continue;
          // Hết lượt thử mà vẫn trùng key: không biết kết quả, client giữ nguyên key để hỏi lại (EN-02 mục transaction).
          throw new ApplicationError(
            503,
            "OPERATION_OUTCOME_UNKNOWN",
            "Chưa xác định được kết quả. Hãy kiểm tra lại hoặc gửi lại với cùng khóa",
          );
        }
        throw error;
      }
    }
  }

  // API lookup: chỉ chủ sở hữu còn quyền thực hiện operation mới xem được kết quả (EN-02-TC15).
  async lookup(
    principal: AuthPrincipal,
    operation: Operation,
    clientKey: string,
  ) {
    // EN-02-TC15: role hiện tại không được thực hiện operation thì 403.
    if (!OPERATION_ROLES[operation].includes(principal.roleCode)) {
      throw new ApplicationError(403, "FORBIDDEN", "Không có quyền truy cập");
    }
    // EN-02-TC15: chỉ tìm theo actor đang đăng nhập, nên key của người khác cũng ra 404, không lộ kết quả.
    const record = await this.requests.findByKey(
      new Types.ObjectId(principal.id),
      operation,
      clientKey.toLowerCase(),
    );
    if (!record) {
      // EN-02-TC08: chưa thấy không có nghĩa là thất bại; request gốc có thể vẫn đang chạy.
      throw new ApplicationError(
        404,
        "OPERATION_UNKNOWN",
        "Chưa thấy kết quả. Yêu cầu có thể vẫn đang xử lý, chỉ gửi lại với cùng khóa",
      );
    }
    if (
      operation === "ORDER_CANCEL_OWN" &&
      !(await this.requests.ownsOrder(principal.id, record.result_ids.orderId))
    ) {
      throw new ApplicationError(404, "NOT_FOUND", "Không tìm thấy đơn hàng");
    }
    return {
      status: "COMMITTED" as const,
      responseStatus: record.response_status,
      responseBody: record.response_body,
    };
  }
}

// EN-02-D01: request_hash = SHA-256 của DTO đã chuẩn hóa cộng targetId. Chỉ lưu hash, không lưu payload (EN-02-TC16).
function hashRequest(payload: Record<string, unknown>, targetId = ""): string {
  return createHash("sha256")
    .update(`${canonicalJson(payload)}|${targetId}`)
    .digest("hex");
}

// transactions.request_key is a digest, never the raw UUID header.
export function transactionRequestKey(
  actorId: string,
  operation: Operation,
  clientKey: string,
): string {
  return createHash("sha256")
    .update(
      `${new Types.ObjectId(actorId).toHexString()}|${operation}|${clientKey.toLowerCase()}`,
    )
    .digest("hex");
}

// Callers build response DTOs using their own public-field allowlist (e.g. toShiftResponse).
// Reject non-JSON results and credential fields as a second boundary, before any commit/replay record.
function assertSafeResult(result: WorkResult): void {
  if (
    !Number.isInteger(result.status) ||
    result.status < 200 ||
    result.status > 299
  )
    throw new Error("OPERATION_RESULT_INVALID");
  const inspect = (value: unknown): void => {
    if (
      value === null ||
      typeof value === "string" ||
      typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value))
    )
      return;
    if (Array.isArray(value)) {
      value.forEach(inspect);
      return;
    }
    if (
      typeof value !== "object" ||
      Object.getPrototypeOf(value) !== Object.prototype
    )
      throw new Error("OPERATION_RESULT_NOT_JSON");
    for (const [key, child] of Object.entries(value)) {
      if (
        /password|secret|credential|token|authorization|cookie|pepper|otp/i.test(
          key,
        )
      )
        throw new Error("OPERATION_RESULT_SENSITIVE");
      inspect(child);
    }
  };
  inspect(result.body);
  for (const [key, id] of Object.entries(result.resultIds)) {
    if (
      !/^[a-z][a-zA-Z]*Id$/.test(key) ||
      !(
        id instanceof Types.ObjectId ||
        (typeof id === "string" && /^[a-f\d]{24}$/i.test(id))
      )
    )
      throw new Error("OPERATION_RESULT_IDS_INVALID");
  }
}

// Sắp xếp key của object theo thứ tự chữ cái (cả object lồng nhau), để đổi thứ tự field vẫn ra cùng chuỗi (EN-02-TC04).
// Date đổi thành chuỗi ISO để khác ngày thì khác hash; field undefined bị bỏ như JSON.stringify (EN-02-TC06).
function canonicalJson(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

// Mã 11000 là vi phạm MỘT unique index nào đó; keyPattern cho biết index nào.
// Chỉ coi là chạy đua cùng key khi trùng đúng index (actor_id, operation, client_key) của operation_requests.
function isOperationKeyDuplicate(error: unknown): boolean {
  if (!(error instanceof MongoServerError) || error.code !== 11000)
    return false;
  return (
    JSON.stringify(error.keyPattern) ===
    JSON.stringify({ actor_id: 1, operation: 1, client_key: 1 })
  );
}
