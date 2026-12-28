// Tầng giao diện – trang: US-68 bước 9, nút "Thanh toán qua VNPAY" trong hướng dẫn thanh toán.
// Bấm → tạo attempt (Idempotency-Key) rồi chuyển trình duyệt tới URL đã ký do server trả; logic nằm ở useVnpayRedirect.
import { useVnpayRedirect, VnpayRedirectStatus } from './useVnpayRedirect';

// Nút chuyển sang trang VNPAY để trả một giao dịch.
export function VnpayPayButton({
  transactionId,
  transactionVersion,
}: {
  transactionId: string;
  transactionVersion: number;
}) {
  const vnpay = useVnpayRedirect();
  return (
    <div className="vnpay-pay">
      <button
        type="button"
        onClick={() => void vnpay.pay(transactionId, transactionVersion)}
        disabled={vnpay.sending}
      >
        Thanh toán qua VNPAY
      </button>
      <VnpayRedirectStatus vnpay={vnpay} />
    </div>
  );
}
