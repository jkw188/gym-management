// Tầng giao diện – gọi API: US-68 bước 9, thanh toán VNPAY Sandbox. Gọi backend qua apiClient (src/api/client.ts).
// Frontend KHÔNG quyết định đã thu: chỉ tạo attempt, đọc trạng thái backend đã lưu và nhờ Staff đối soát (spec F04).
import { apiClient } from '../../api/client';

// 201 của POST /me/transactions/:id/vnpay-attempts.
export interface VnpayAttemptCreated {
  attemptId: string;
  paymentUrl: string;
  expiresAt: string;
}

// 200 của GET /me/payment-attempts/:id – chỉ field hợp đồng, không có dữ liệu cổng/ngân hàng.
export interface VnpayAttemptView {
  attemptId: string;
  status:
    "CREATED" | "PENDING" | "UNKNOWN" | "SUCCEEDED" | "FAILED" | "EXPIRED";
  transactionStatus: string;
  applicationState: "APPLIED" | "UNAPPLIED" | "NONE";
  refundState?: string;
  expiresAt: string;
  // US-68 D28: loại giao dịch để nhắc đúng việc tiếp theo; orderCode/pickupLocation null khi là gói tập.
  sourceType?: "ORDER" | "SERVICE";
  orderCode?: string | null;
  pickupLocation?: string | null;
}

// Một dòng hàng đợi đối soát (GET /payment-attempts?reconciliation=open).
export interface ReconciliationItem {
  attemptId: string;
  transactionId: string;
  status: string;
  reconciliationState: string;
  reconcileCount: number;
  nextReconcileAt: string | null;
  expiresAt: string;
  expectedAmount: string;
  openCases: {
    caseId: string;
    cause: string;
    paymentId: string | null;
    createdAt: string;
  }[];
}
export interface ReconciliationQueue {
  items: ReconciliationItem[];
  asOf: string;
}
export interface ReconciliationResult {
  attemptId: string;
  result:
    | "CONFIRMED"
    | "ALREADY_CONFIRMED"
    | "NOT_FOUND"
    | "INVALID_AMOUNT"
    | "RECORDED"
    | "NO_ANSWER";
  status: VnpayAttemptView["status"];
  reconciliationState: string;
}

// Gửi POST kèm Idempotency-Key, để gửi lại không tạo hai lần.
function postWithKey<T>(path: string, body: unknown, idempotencyKey: string) {
  return apiClient.request<T>(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(body),
  });
}

export const vnpayApi = {
  // US-68-TC01: body CHỈ {version}; số tiền, returnUrl do server quyết định.
  createAttempt(
    transactionId: string,
    version: number,
    idempotencyKey: string,
  ) {
    return postWithKey<VnpayAttemptCreated>(
      `/me/transactions/${encodeURIComponent(transactionId)}/vnpay-attempts`,
      { version },
      idempotencyKey,
    );
  },
  // US-68-TC05: trạng thái lần thanh toán của chính mình.
  attempt(attemptId: string) {
    return apiClient.request<VnpayAttemptView>(
      `/me/payment-attempts/${encodeURIComponent(attemptId)}`,
    );
  },
  // US-68-TC18: hàng đợi đối soát của Staff/Admin.
  reconciliationQueue() {
    return apiClient.request<ReconciliationQueue>(
      "/payment-attempts?reconciliation=open",
    );
  },
  // US-68-TC16: Staff đối soát QUERYDR một attempt; body rỗng + Idempotency-Key.
  reconcile(attemptId: string, idempotencyKey: string) {
    return postWithKey<ReconciliationResult>(
      `/payment-attempts/${encodeURIComponent(attemptId)}/reconcile`,
      {},
      idempotencyKey,
    );
  },
};
