// Tầng giao diện – trang: US-68 bước 9, nút "Thanh toán qua VNPAY (Sandbox)" trong hướng dẫn thanh toán.
// Bấm → tạo attempt (Idempotency-Key) rồi chuyển trình duyệt tới URL đã ký do server trả; không tự tính số tiền.
import { useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { vnpayApi } from './vnpay.api';

// Đổi lỗi server thành câu cho Member (US-68-TC03, TC04).
function describeError(error: unknown): { text: string; canRetry: boolean } {
  if (error instanceof ApiError && error.status !== undefined) {
    if (error.code === 'VNPAY_NOT_CONFIGURED') return { text: 'VNPAY hiện không khả dụng. Hãy chọn cách thanh toán khác.', canRetry: false };
    if (error.code === 'PAYMENT_IN_PROGRESS') return { text: 'Bạn đang có một lần thanh toán VNPAY chờ kết quả. Hãy đợi kết quả trước khi thử lại.', canRetry: false };
    if (error.code === 'QUOTE_EXPIRED' || error.code === 'RESERVATION_EXPIRED') return { text: 'Giao dịch đã hết hạn thanh toán. Hãy tạo lại yêu cầu.', canRetry: false };
    return { text: error.message || 'Không tạo được lần thanh toán VNPAY.', canRetry: false };
  }
  // Không có status = lỗi mạng: chưa biết server đã tạo attempt chưa → thử lại với CÙNG key.
  return { text: 'Không kết nối được máy chủ. Bạn có thể thử lại.', canRetry: true };
}

export function VnpayPayButton({ transactionId, transactionVersion }: { transactionId: string; transactionVersion: number }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ text: string; canRetry: boolean } | null>(null);
  // US-68-TC04: một key cho một lần bấm; lỗi mạng rồi "Thử lại" vẫn dùng key cũ để server trả đúng attempt đã tạo.
  const keyRef = useRef<string | null>(null);

  async function pay() {
    if (sending) return;
    setSending(true);
    setError(null);
    keyRef.current ??= crypto.randomUUID();
    try {
      const created = await vnpayApi.createAttempt(transactionId, transactionVersion, keyRef.current);
      window.location.assign(created.paymentUrl);
    } catch (caught) {
      const described = describeError(caught);
      // Lỗi nghiệp vụ là kết quả cuối của key này → lần bấm sau dùng key mới.
      if (!described.canRetry) keyRef.current = null;
      setError(described);
      setSending(false);
    }
  }

  return <div className="vnpay-pay">
    <button type="button" onClick={() => void pay()} disabled={sending}>Thanh toán qua VNPAY (Sandbox)</button>
    {error && <p role="alert">{error.text}</p>}
    {error?.canRetry && <button type="button" className="secondary" onClick={() => void pay()} disabled={sending}>Thử lại</button>}
  </div>;
}
