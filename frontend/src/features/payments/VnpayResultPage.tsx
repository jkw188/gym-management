// Tầng giao diện – trang: US-68 bước 9, trang kết quả /member/vnpay-result?attempt=<id> sau khi VNPAY chuyển về.
// Chỉ đọc tham số `attempt`, KHÔNG đọc vnp_* trên URL (F04: Return không quyết định đã thu); hỏi backend mỗi 3 giây, tối đa 20 lần.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { vnpayApi, type VnpayAttemptView } from './vnpay.api';

const POLL_MS = 3000;
const MAX_POLLS = 20;

// Đã có kết quả cuối thì thôi hỏi.
function isFinal(view: VnpayAttemptView): boolean {
  return (
    ["SUCCEEDED", "FAILED", "EXPIRED"].includes(view.status) ||
    ["SETTLED", "CANCELLED"].includes(view.transactionStatus)
  );
}

// Tiền cổng đã được áp dụng cho giao dịch (khoản UNAPPLIED không tính là thành công).
function isSuccess(view: VnpayAttemptView): boolean {
  return (
    view.status === "SUCCEEDED" &&
    view.applicationState !== "UNAPPLIED" &&
    (view.applicationState === "APPLIED" ||
      view.transactionStatus === "SETTLED")
  );
}

// US-68-TC05 (D28): sau khi trả thành công, nhắc việc tiếp theo theo loại giao dịch. Chưa thành công thì không nhắc.
function nextStep(view: VnpayAttemptView): string | null {
  if (!isSuccess(view)) return null;
  if (view.sourceType === "ORDER") {
    return `Vui lòng ra quầy ${view.pickupLocation ?? ""} nhận hàng, đưa mã đơn ${view.orderCode ?? ""} hoặc màn hình thông báo này cho nhân viên.`;
  }
  if (view.sourceType === "SERVICE")
    return "Gói tập đã được ghi nhận, xem trong Gói tập của tôi.";
  return null;
}

// Câu hiển thị theo trạng thái backend đã lưu (TC05, TC10, TC17).
function describe(view: VnpayAttemptView): string {
  if (view.applicationState === "UNAPPLIED") {
    return `Đã nhận tiền nhưng khoản này chưa được áp dụng cho giao dịch (giao dịch đã kết thúc hoặc đã thu bằng khoản khác).${
      view.refundState === "PENDING"
        ? " Chờ hoàn tiền: nhân viên sẽ liên hệ hoàn lại."
        : ""
    }`;
  }
  if (isSuccess(view))
    return "Thanh toán thành công. Giao dịch đã được ghi nhận.";
  if (view.status === "FAILED")
    return "Thanh toán không thành công. Bạn có thể thử lại từ hướng dẫn thanh toán.";
  if (view.status === "EXPIRED") return "Lần thanh toán đã hết hạn.";
  return "Đang xác minh kết quả thanh toán với VNPAY…";
}

// Trang kết quả sau khi từ VNPAY quay về; hỏi backend để biết kết quả.
export function VnpayResultPage() {
  const [params] = useSearchParams();
  const attemptId = params.get("attempt") ?? "";
  const [view, setView] = useState<VnpayAttemptView | null>(null);
  const [problem, setProblem] = useState<"NOT_FOUND" | "NETWORK" | null>(
    attemptId ? null : "NOT_FOUND",
  );
  const pollCount = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  // Hỏi backend một lần; trả true nếu nên hỏi tiếp.
  const load = useCallback(async (): Promise<boolean> => {
    pollCount.current++;
    try {
      const next = await vnpayApi.attempt(attemptId);
      if (!alive.current) return false;
      setView(next);
      setProblem(null);
      return !isFinal(next);
    } catch (error) {
      if (!alive.current) return false;
      // US-68-TC18: attempt của người khác/không tồn tại → 404, không hỏi nữa.
      if (error instanceof ApiError && error.status === 404) {
        setProblem("NOT_FOUND");
        return false;
      }
      // US-68-F11: lỗi mạng không phải thất bại thanh toán → "Chưa xác minh được", vẫn hỏi lại theo lịch.
      setProblem("NETWORK");
      return true;
    }
  }, [attemptId]);

  // Poll hữu hạn: lần đầu ngay, sau đó mỗi 3 giây, tối đa 20 lần (F04).
  useEffect(() => {
    alive.current = true;
    if (!attemptId)
      return () => {
        alive.current = false;
      };
    pollCount.current = 0;
    const tick = async () => {
      const again = await load();
      if (again && alive.current && pollCount.current < MAX_POLLS)
        timer.current = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [attemptId, load]);

  return (
    <section
      className="jk-glass-panel jk-vnpay-result"
      aria-labelledby="vnpay-result"
    >
      <h2 id="vnpay-result">Kết quả thanh toán VNPAY</h2>
      <p className="hint">
        Môi trường thử nghiệm VNPAY Sandbox – không phải giao dịch thật.
      </p>
      {problem === "NOT_FOUND" && (
        <p className="form-error" role="alert">
          Không tìm thấy lần thanh toán.
        </p>
      )}
      {problem === "NETWORK" && (
        <p className="form-error" role="alert">
          Chưa xác minh được kết quả do lỗi kết nối. Hãy bấm Làm mới sau ít
          phút.
        </p>
      )}
      {problem !== "NOT_FOUND" && view && (
        <p
          className={
            isSuccess(view) ? "jk-vnpay-status is-success" : "jk-vnpay-status"
          }
        >
          {describe(view)}
        </p>
      )}
      {problem !== "NOT_FOUND" && view && nextStep(view) && (
        <p role="status">
          <strong>{nextStep(view)}</strong>
        </p>
      )}
      {problem === null && !view && attemptId && (
        <p>Đang xác minh kết quả thanh toán với VNPAY…</p>
      )}
      <div className="jk-checkout-actions">
        {/* Luôn có "Làm mới" để hỏi lại một lần, kể cả khi đã hết 20 lần tự hỏi. */}
        {attemptId && problem !== "NOT_FOUND" && (
          <button
            type="button"
            className="jk-work-primary"
            onClick={() => void load()}
          >
            Làm mới
          </button>
        )}
        {/* Trả tiền gói thành công thì có lối sang thẳng trang gói tập. */}
        {view?.sourceType === "SERVICE" && isSuccess(view) && (
          <Link to="/member/memberships" className="jk-cart-continue">
            Gói tập của tôi
          </Link>
        )}
        <Link to="/member/orders" className="jk-cart-continue">
          Đơn hàng của tôi
        </Link>
        <Link to="/member/service-registrations" className="jk-cart-continue">
          Yêu cầu mua gói
        </Link>
      </div>
    </section>
  );
}
