// Tầng giao diện – gọi API: kiểm tra đơn được trả không và xem phiếu trả.
import { apiClient } from '../../api/client';
export interface ReturnInput {
  version: number;
  reason: string;
  items: {
    orderItemId: string;
    quantity: number;
    restockable: boolean;
    conditionNote: string;
  }[];
}
export interface ReturnResult {
  returnId: string;
  refundId?: string;
  refundState: string;
  amount: string;
  movementIds: string[];
  orderVersion: number;
}
export interface ReturnSummary {
  id: string;
  orderId: string;
  channel: string;
  reason: string;
  receivedAt: string;
  createdBy: string;
  amount: string;
  refundAmount: string;
  refundedAmount: string;
  outstandingRefundAmount: string;
  refunds: { id: string; status: string; amount: string }[];
}
export interface ReturnDetail extends ReturnSummary {
  items: {
    id: string;
    orderItemId: string;
    name: string;
    sku: string;
    quantity: number;
    restockable: boolean;
    conditionNote: string;
    unitPrice: string;
    amount: string;
  }[];
}
export interface Eligibility {
  id: string;
  code: string;
  channel: string;
  status: string;
  version: number;
  fulfilledAt: string | null;
  returnDeadline: string | null;
  eligible: boolean;
  items: {
    id: string;
    name: string;
    sku: string;
    quantity: number;
    remaining: number;
    unitPrice: string;
  }[];
}
export const returnsApi = {
  eligibility(id: string, signal?: AbortSignal) {
    return apiClient.request<Eligibility>(
      `/orders/${encodeURIComponent(id)}/return-eligibility`,
      { signal },
    );
  },
  list(
    query: {
      orderId: string;
      fromDate: string;
      toDate: string;
      page: number;
      limit?: number;
    },
    signal?: AbortSignal,
  ) {
    const { limit = 20, ...filters } = query;
    const params = new URLSearchParams({ limit: String(limit) });
    for (const [key, value] of Object.entries(filters))
      if (value !== "") params.set(key, String(value));
    return apiClient.request<{
      items: ReturnSummary[];
      total: number;
      totalPages: number;
    }>(`/returns?${params}`, { signal });
  },
  detail(id: string, signal?: AbortSignal) {
    return apiClient.request<ReturnDetail>(
      `/returns/${encodeURIComponent(id)}`,
      { signal },
    );
  },
};
