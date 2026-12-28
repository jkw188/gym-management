// Tầng giao diện – gọi API: khoản hoàn tiền và lệnh hoàn qua VNPay.
import { apiClient } from '../../api/client';
export interface RefundSummary {
  id: string;
  orderId: string | null;
  transactionId?: string | null;
  paymentId: string;
  returnId: string | null;
  source: string;
  reference: string;
  amount: string;
  status: string;
  createdAt: string;
  refundedAt: string | null;
}
export interface RefundDetail extends RefundSummary {
  version?: number;
  method?: string | null;
  refundAmount?: string;
  refundedAmount?: string;
  outstandingRefundAmount?: string;
  vnpay?: { open: number; failed: number } | null;
  payoutEvidence?: {
    evidenceNote: string;
    bankReference?: string;
    cashVoucherReference?: string;
  } | null;
  attempts?: {
    id: string;
    statusBefore: string;
    statusAfter: string;
    occurredAt: string;
    evidenceNote: string;
    failureReason: string | null;
  }[];
  createdBy: string | null;
  actorType: string;
  orderCode: string | null;
  cancellationReason: string | null;
  cancelledAt: string | null;
  payment: {
    id: string;
    transactionId: string;
    method: string;
    amount: string;
    status: string;
    reference: string;
    receiptPurpose: string;
    paidAt: string | null;
    verifiedAt: string | null;
    evidenceNote: string | null;
  } | null;
}
export interface VnpayRefundResult {
  refundId: string;
  attemptId: string;
  status:
    "CREATED" | "ACCEPTED" | "PENDING" | "UNKNOWN" | "SUCCEEDED" | "FAILED";
  refundStatus: string;
}
export interface RefundQuery {
  status: string;
  orderId: string;
  fromDate: string;
  toDate: string;
  page: number;
  limit: number;
}
export const refundsApi = {
  list(query: RefundQuery, signal?: AbortSignal) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query))
      if (value !== "") params.set(key, String(value));
    return apiClient.request<{
      items: RefundSummary[];
      total: number;
      totalPages: number;
    }>(`/refunds?${params}`, { signal });
  },
  detail(id: string, signal?: AbortSignal) {
    return apiClient.request<RefundDetail>(
      `/refunds/${encodeURIComponent(id)}`,
      { signal },
    );
  },
  refundViaVnpay(id: string, key: string) {
    return apiClient.request<VnpayRefundResult>(
      `/refunds/${encodeURIComponent(id)}/vnpay-refund`,
      {
        method: "POST",
        headers: { "Idempotency-Key": key },
      },
    );
  },
};
