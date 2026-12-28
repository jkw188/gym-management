// Tầng giao diện – trang: US-68 bước 9, /staff/payment-attempts – hàng đợi đối soát VNPay Sandbox của Staff/Admin.
// Hiện attempt chưa rõ quá hạn/cần xử lý tay và case OPEN; nút "Đối soát" nhờ backend hỏi QUERYDR (TC16, TC18).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../../api/client';
import { attemptStatusLabel, shortId } from '../../utils/labels';
import { formatVnd } from '../../utils/money';
import { vnpayApi, type ReconciliationItem, type ReconciliationResult } from './vnpay.api';
import { LocalPuzzlerTable } from '../../components/LocalPuzzlerTable';
import { Icon } from '../../components/Icon';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';

// Nhãn tiếng Việt cho lý do mở case (spec mục 4).
const CASE_LABELS: Record<string, string> = {
  LATE_PAYMENT: "Tiền đến muộn",
  EXCESS_PAYMENT: "Tiền thừa",
  AMOUNT_MISMATCH: "Lệch số tiền",
  MISSING_PAY_DATE: "Thiếu giờ thanh toán",
  UNKNOWN_OUTCOME: "Chưa rõ kết quả",
  CONFLICT: "Mâu thuẫn",
};
const STATE_LABELS: Record<string, string> = {
  NONE: "Chưa lên lịch",
  SCHEDULED: "Đã lên lịch hỏi cổng",
  MANUAL: "Cần xử lý tay",
  RESOLVED: "Đã xử lý",
};
const RESULT_LABELS: Record<ReconciliationResult["result"], string> = {
  NO_ANSWER: "Chưa nhận được kết quả xác thực từ VNPay.",
  CONFIRMED: "Đã xác nhận thanh toán.",
  ALREADY_CONFIRMED: "Kết quả thanh toán đã được ghi nhận trước đó.",
  INVALID_AMOUNT: "Số tiền từ VNPay không khớp với lần thanh toán.",
  NOT_FOUND: "Không tìm thấy lần thanh toán khớp với kết quả từ VNPay.",
  RECORDED: "Đã ghi nhận phản hồi từ VNPay.",
};

// Trang các lần trả VNPAY chưa rõ kết quả, để nhân viên đối soát.
export function ReconciliationQueuePage() {
  const [items, setItems] = useState<ReconciliationItem[] | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [reconcileError, setReconcileError] = useState("");
  const [result, setResult] = useState<ReconciliationResult | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const visibleItems = useMemo(() => {
    const list = items ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return list;
    return list.filter((item) =>
      `${item.attemptId} ${item.transactionId} ${attemptStatusLabel(item.status)} ${STATE_LABELS[item.reconciliationState] ?? item.reconciliationState} ${item.openCases.map((found) => CASE_LABELS[found.cause] ?? found.cause).join(" ")}`
        .toLowerCase()
        .includes(term),
    );
  }, [items, search]);

  const load = useCallback(async () => {
    try {
      setItems((await vnpayApi.reconciliationQueue()).items);
      setError("");
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Không tải được hàng đợi đối soát.",
      );
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // US-68-TC16: mỗi lần bấm một Idempotency-Key mới; xong thì tải lại hàng đợi để thấy trạng thái mới.
  async function reconcile(attemptId: string) {
    setBusyId(attemptId);
    setReconcileError("");
    setResult(null);
    try {
      setResult(await vnpayApi.reconcile(attemptId, crypto.randomUUID()));
    } catch (caught) {
      setReconcileError(
        caught instanceof ApiError ? caught.message : "Không đối soát được.",
      );
    } finally {
      await load();
      setBusyId(null);
    }
  }

  return (
    <section aria-labelledby="reconciliation-queue">
      <h2 id="reconciliation-queue">Hàng đợi đối soát VNPay</h2>
      {/* US-68 bước 9: nhãn "Sandbox" để Staff biết đây là môi trường thử nghiệm. */}
      <p className="gm-form-note">
        Môi trường thử nghiệm VNPAY Sandbox. Chỉ backend xác nhận đã thu; nút
        Đối soát hỏi lại VNPay kết quả.
      </p>
      {error && <p role="alert">{error}</p>}
      {reconcileError && <p role="alert">{reconcileError}</p>}
      {result && (
        <p role="status">
          {result.attemptId} · {RESULT_LABELS[result.result]} Trạng thái{" "}
          {attemptStatusLabel(result.status)} ·{" "}
          {STATE_LABELS[result.reconciliationState] ??
            result.reconciliationState}
          .
        </p>
      )}
      <div className="gm-desk-list">
        <div className="jk-filter-bar">
          <div className="jk-filter-search">
            <SearchField
              label="Tìm lần thanh toán"
              placeholder="Mã lần thanh toán, giao dịch hoặc lý do"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>
        <LocalPuzzlerTable
          resetKey={search}
          items={visibleItems}
          label="Hàng đợi đối soát VNPay"
          loading={items === null && !error}
          emptyText={
            items !== null && visibleItems.length === 0
              ? items.length === 0
                ? "Không có lần thanh toán cần đối soát."
                : "Không có lần thanh toán phù hợp."
              : undefined
          }
          columnWidths={["15%", "15%", "13%", "12%", "16%", "18%", "11%"]}
          headers={[
            "Lần thanh toán",
            "Giao dịch",
            "Số tiền",
            "Trạng thái",
            "Đối soát",
            "Lý do",
            "Thao tác",
          ]}
          row={(item) => (
            <tr key={item.attemptId} aria-label={item.attemptId}>
              <td title={item.attemptId}>{shortId(item.attemptId)}</td>
              <td title={item.transactionId}>{shortId(item.transactionId)}</td>
              <td>{formatVnd(item.expectedAmount)}</td>
              <td>
                <StatusChip
                  tone={
                    item.status === "SUCCEEDED"
                      ? "good"
                      : item.status === "FAILED"
                        ? "bad"
                        : "warn"
                  }
                >
                  {attemptStatusLabel(item.status)}
                </StatusChip>
              </td>
              <td>
                <StatusChip
                  tone={
                    item.reconciliationState === "RESOLVED"
                      ? "good"
                      : item.reconciliationState === "MANUAL"
                        ? "bad"
                        : "info"
                  }
                >
                  {STATE_LABELS[item.reconciliationState] ??
                    item.reconciliationState}
                </StatusChip>
              </td>
              <td>
                {item.openCases
                  .map((found) => CASE_LABELS[found.cause] ?? found.cause)
                  .join(" · ") || "—"}
              </td>
              <td>
                <button
                  type="button"
                  className="gm-row-link"
                  aria-label={`Đối soát ${item.attemptId}`}
                  disabled={busyId !== null}
                  onClick={() => void reconcile(item.attemptId)}
                >
                  {busyId === item.attemptId ? "Đang đối soát…" : "Đối soát"}{" "}
                  <Icon name="next" />
                </button>
              </td>
            </tr>
          )}
        />
      </div>
    </section>
  );
}
