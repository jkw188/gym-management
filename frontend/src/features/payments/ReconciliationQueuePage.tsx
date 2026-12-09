// Tầng giao diện – trang: US-68 bước 9, /staff/payment-attempts – hàng đợi đối soát VNPay Sandbox của Staff/Admin.
// Hiện attempt chưa rõ quá hạn/cần xử lý tay và case OPEN; nút "Đối soát" nhờ backend hỏi QUERYDR (TC16, TC18).
import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../../api/client';
import { formatVnd } from '../../utils/money';
import { vnpayApi, type ReconciliationItem } from './vnpay.api';

// Nhãn tiếng Việt cho lý do mở case (spec mục 4).
const CASE_LABELS: Record<string, string> = {
  LATE_PAYMENT: 'Tiền đến muộn', EXCESS_PAYMENT: 'Tiền thừa', AMOUNT_MISMATCH: 'Lệch số tiền',
  MISSING_PAY_DATE: 'Thiếu giờ thanh toán', UNKNOWN_OUTCOME: 'Chưa rõ kết quả', CONFLICT: 'Mâu thuẫn',
};
const STATE_LABELS: Record<string, string> = { NONE: 'Chưa lên lịch', SCHEDULED: 'Đã lên lịch hỏi cổng', MANUAL: 'Cần xử lý tay', RESOLVED: 'Đã xử lý' };

export function ReconciliationQueuePage() {
  const [items, setItems] = useState<ReconciliationItem[] | null>(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems((await vnpayApi.reconciliationQueue()).items);
      setError('');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Không tải được hàng đợi đối soát.');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // US-68-TC16: mỗi lần bấm một Idempotency-Key mới; xong thì tải lại hàng đợi để thấy trạng thái mới.
  async function reconcile(attemptId: string) {
    setBusyId(attemptId);
    try {
      await vnpayApi.reconcile(attemptId, crypto.randomUUID());
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Không đối soát được.');
    } finally {
      setBusyId(null);
      await load();
    }
  }

  return <section aria-labelledby="reconciliation-queue">
    <h2 id="reconciliation-queue">Hàng đợi đối soát VNPay</h2>
    <p className="hint">Môi trường thử nghiệm VNPAY Sandbox. Chỉ backend xác nhận đã thu; nút Đối soát hỏi lại cổng (QUERYDR).</p>
    {error && <p role="alert">{error}</p>}
    {items?.length === 0 && <p>Không có lần thanh toán cần đối soát.</p>}
    {items?.map(item => <article key={item.attemptId} aria-label={item.attemptId} className="card">
      <p>Lần thanh toán {item.attemptId} · Giao dịch {item.transactionId}</p>
      <p>Số tiền: {formatVnd(item.expectedAmount)} · Trạng thái: {item.status} · {STATE_LABELS[item.reconciliationState] ?? item.reconciliationState}</p>
      {item.openCases.length > 0 && <ul>
        {item.openCases.map(found => <li key={found.caseId}>{CASE_LABELS[found.cause] ?? found.cause}</li>)}
      </ul>}
      <button type="button" disabled={busyId !== null} onClick={() => void reconcile(item.attemptId)}>Đối soát</button>
    </article>)}
  </section>;
}
