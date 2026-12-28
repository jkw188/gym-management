// Tầng giao diện – dùng chung: US-68 bước 9 + D27, tạo lần thanh toán VNPAY rồi chuyển trình duyệt sang cổng.
// Dùng ở nút "Thanh toán qua VNPAY" và khi Member chọn "Chuyển khoản qua VNPAY" ngay lúc tạo giao dịch.
import { useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { vnpayApi } from './vnpay.api';

export interface VnpayError {
  text: string;
  canRetry: boolean;
}

// Phần hướng dẫn thanh toán cần để mở VNPAY (lấy từ GET .../payment-instructions).
export interface VnpayInstructions {
  transactionId?: string;
  transactionVersion?: number;
  vnpayAvailable?: boolean;
  preferredPaymentMethod?: "CASH" | "TRANSFER";
}

// Nút VNPAY chỉ hiện khi server đã cấu hình VNPAY và khách không chọn tiền mặt.
export function showVnpayButton(guide: VnpayInstructions): boolean {
  return guide.vnpayAvailable === true && guide.preferredPaymentMethod !== "CASH";
}

// D27: ba lựa chọn trên giao diện. Server chỉ biết CASH/TRANSFER, nên VNPAY gửi lên là TRANSFER (không đổi field/enum của spec).
export type PaymentChoice = "CASH" | "TRANSFER" | "VNPAY";
// Đổi lựa chọn trên giao diện thành giá trị server hiểu.
export function toPreferredMethod(choice: PaymentChoice): "CASH" | "TRANSFER" {
  return choice === "VNPAY" ? "TRANSFER" : choice;
}

export const VNPAY_UNAVAILABLE = "VNPAY hiện không khả dụng. Hãy chọn cách thanh toán khác.";

// Đổi lỗi server thành câu cho Member (US-68-TC03, TC04).
function describeError(error: unknown): VnpayError {
  // Server có trả lời: biết chắc lý do, nên không cho thử lại với key cũ.
  if (error instanceof ApiError && error.status !== undefined) {
    if (error.code === "VNPAY_NOT_CONFIGURED") return { text: VNPAY_UNAVAILABLE, canRetry: false };
    if (error.code === "PAYMENT_IN_PROGRESS")
      return { text: "Bạn đang có một lần thanh toán VNPAY chờ kết quả. Hãy đợi kết quả trước khi thử lại.", canRetry: false };
    if (error.code === "QUOTE_EXPIRED" || error.code === "RESERVATION_EXPIRED")
      return { text: "Giao dịch đã hết hạn thanh toán. Hãy tạo lại yêu cầu.", canRetry: false };
    return { text: error.message || "Không tạo được lần thanh toán VNPAY.", canRetry: false };
  }
  // Không có status = lỗi mạng: chưa biết server đã tạo attempt chưa → thử lại với CÙNG key.
  return { text: "Không kết nối được máy chủ. Bạn có thể thử lại.", canRetry: true };
}

// Tạo lần thanh toán VNPAY rồi chuyển trang; giữ trạng thái đang gửi và lỗi.
export function useVnpayRedirect() {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<VnpayError | null>(null);
  // US-68-TC04: một key cho một lần bấm; lỗi mạng rồi "Thử lại" vẫn dùng key cũ để server trả đúng attempt đã tạo.
  const keyRef = useRef<string | null>(null);
  // Giao dịch đang trả, để "Thử lại" gửi đúng giao dịch và version cũ.
  const targetRef = useRef<{ transactionId: string; version: number } | null>(null);
  const sendingRef = useRef(false);

  // Tạo attempt cho một giao dịch rồi chuyển sang URL đã ký do server trả; không tự tính số tiền.
  async function pay(transactionId: string, version: number) {
    // Đang gửi thì bỏ qua lần bấm thêm.
    if (sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setError(null);
    targetRef.current = { transactionId, version };
    keyRef.current ??= crypto.randomUUID();
    try {
      const created = await vnpayApi.createAttempt(transactionId, version, keyRef.current);
      // Rời trang web, sang trang thanh toán của VNPAY.
      window.location.assign(created.paymentUrl);
    } catch (caught) {
      const described = describeError(caught);
      // Lỗi nghiệp vụ là kết quả cuối của key này → lần bấm sau dùng key mới.
      if (!described.canRetry) keyRef.current = null;
      setError(described);
      setSending(false);
    }
    sendingRef.current = false;
  }

  // D27: giao dịch vừa tạo với ý định VNPAY → đọc hướng dẫn thanh toán; có VNPAY thì mở cổng, không có thì báo.
  async function payFromInstructions(loadInstructions: () => Promise<VnpayInstructions>, fallbackTransactionId: string) {
    setError(null);
    let guide: VnpayInstructions;
    try {
      // Giao dịch đã tạo rồi, nên lỗi ở đây chỉ báo chứ không tạo lại.
      guide = await loadInstructions();
    } catch {
      setError({ text: "Chưa mở được VNPAY. Giao dịch đã được tạo, bạn có thể thanh toán từ hướng dẫn thanh toán.", canRetry: false });
      return;
    }
    if (!guide.vnpayAvailable) {
      setError({ text: VNPAY_UNAVAILABLE, canRetry: false });
      return;
    }
    await pay(guide.transactionId ?? fallbackTransactionId, guide.transactionVersion ?? 0);
  }

  // "Thử lại" sau lỗi mạng: cùng giao dịch, cùng key.
  function retry() {
    if (targetRef.current) void pay(targetRef.current.transactionId, targetRef.current.version);
  }

  return { sending, error, pay, payFromInstructions, retry };
}

// Thông báo lỗi + nút "Thử lại" (chỉ khi lỗi mạng) của một lần mở VNPAY.
export function VnpayRedirectStatus({ vnpay }: { vnpay: ReturnType<typeof useVnpayRedirect> }) {
  return (
    <>
      {vnpay.sending && <p role="status">Đang chuyển sang VNPAY…</p>}
      {vnpay.error && <p role="alert">{vnpay.error.text}</p>}
      {vnpay.error?.canRetry && (
        <button type="button" className="secondary" onClick={vnpay.retry} disabled={vnpay.sending}>
          Thử lại
        </button>
      )}
    </>
  );
}
