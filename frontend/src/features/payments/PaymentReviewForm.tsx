// Tầng giao diện: form nhập khoản thu (tiền mặt/chuyển khoản) và xem kết quả đối chiếu.
import { useEffect, useRef, useState } from 'react';
import { paymentsApi, type PaymentReview, type PaymentReviewInput, type PaymentSettlementResult, type TransactionItem } from './payments.api';
import { money, paymentError } from './payments-format';
import { PaymentConfirmation } from './PaymentConfirmation';

const reasons: Record<string, string> = {
  AMOUNT_MISMATCH: "Số tiền đối chiếu phải bằng số tiền phải thu.",
  ZERO_PAYMENT_NOT_REQUIRED: "Gói 0 đồng không cần khoản thu.",
  TRANSACTION_ALREADY_SETTLED: "Giao dịch đã hoàn tất.",
  INVALID_TRANSACTION_STATE: "Giao dịch không còn chờ thu.",
  PAYMENT_REFERENCE_USED:
    "Tham chiếu đã được sử dụng. Đối chiếu khoản thu gốc; không đổi mã để vượt xung đột.",
  SALE_NOT_FOUND: "Không có lần bán dịch vụ.",
  INVALID_SALE_STATE: "Dữ liệu lần bán không đủ điều kiện cấp gói.",
  MEMBERSHIP_ALREADY_EXISTS: "Lần bán đã có gói hội viên.",
  PAYMENT_ALREADY_SUCCEEDED: "Giao dịch đã có khoản thu thành công.",
  CURRENT_SERVICE_EXISTS: "Hội viên đang có gói cùng loại.",
  PENDING_SALE_EXISTS: "Hội viên có giao dịch chờ khác cùng loại.",
};

// Form nhập khoản thu; đối chiếu đạt thì mới cho bấm xác nhận.
export function PaymentReviewForm({
  transaction,
  onSettled,
  onRefresh,
  onLockedChange,
}: {
  transaction: TransactionItem;
  onSettled?: (result: PaymentSettlementResult) => void;
  onRefresh?: () => void;
  onLockedChange?: (locked: boolean) => void;
}) {
  const [method, setMethod] = useState<"CASH" | "TRANSFER">("CASH");
  const [amount, setAmount] = useState(
    transaction.kind === "RETAIL" ? transaction.amountDue : "",
  );
  const [note, setNote] = useState("");
  const [account, setAccount] = useState("");
  const [reference, setReference] = useState("");
  const [receivedAt, setReceivedAt] = useState("");
  const [verified, setVerified] = useState(false);
  const [result, setResult] = useState<PaymentReview | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [confirmLocked, setConfirmLocked] = useState(false);
  useEffect(() => {
    onLockedChange?.(pending || confirmLocked);
  }, [pending, confirmLocked, onLockedChange]);
  useEffect(
    () => () => {
      onLockedChange?.(false);
    },
    [onLockedChange],
  );
  const busy = useRef(false);
  function invalidate() {
    setResult(null);
    setError("");
  }
  const input: PaymentReviewInput = {
    method,
    amount,
    evidenceNote: note.trim(),
    ...(method === "TRANSFER"
      ? {
          receivingAccountCode: account,
          bankReference: reference.trim(),
          receivedAt,
        }
      : {}),
  };

  async function preview() {
    if (busy.current || !verified || confirmLocked) return;
    busy.current = true;
    setPending(true);
    setResult(null);
    setError("");
    try {
      setResult(await paymentsApi.preview(transaction.id, input));
    } catch (reason) {
      setError(paymentError(reason));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <form
      aria-label="Đối chiếu khoản thu"
      onSubmit={(event) => {
        event.preventDefault();
        void preview();
      }}
    >
      <p className="gm-form-note" style={{ marginBottom: 12 }}>
        Phải thu theo giao dịch: <strong>{money(transaction.amountDue)}</strong>
      </p>
      <fieldset disabled={pending || confirmLocked}>
        <div className="gm-form-grid">
          <div className="gm-form-field">
            <label>
              Phương thức
              <select
                value={method}
                onChange={(e) => {
                  setMethod(e.target.value as "CASH" | "TRANSFER");
                  setVerified(false);
                  invalidate();
                }}
              >
                <option value="CASH">Tiền mặt</option>
                <option value="TRANSFER">Chuyển khoản</option>
              </select>
            </label>
          </div>
          <div className="gm-form-field">
            <label>
              Số tiền đối chiếu (VND) *
              <input
                required
                readOnly={transaction.kind === "RETAIL"}
                inputMode="numeric"
                pattern="[0-9]{1,12}"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  invalidate();
                }}
              />
            </label>
          </div>
          {method === "TRANSFER" && (
            <>
              <div className="gm-form-field">
                <label>
                  Mã tài khoản nhận *
                  <input
                    required
                    pattern="[A-Z0-9_-]{1,40}"
                    placeholder="Ví dụ GM_VND"
                    value={account}
                    onChange={(e) => {
                      setAccount(e.target.value);
                      invalidate();
                    }}
                  />
                </label>
              </div>
              <div className="gm-form-field">
                <label>
                  Tham chiếu ngân hàng *
                  <input
                    required
                    maxLength={100}
                    value={reference}
                    onChange={(e) => {
                      setReference(e.target.value);
                      invalidate();
                    }}
                  />
                </label>
              </div>
              <div className="gm-form-field gm-form-wide">
                <label>
                  Thời điểm báo có (ISO8601) *
                  <input
                    required
                    placeholder="2026-11-14T10:00:00+07:00"
                    value={receivedAt}
                    onChange={(e) => {
                      setReceivedAt(e.target.value);
                      invalidate();
                    }}
                  />
                </label>
              </div>
            </>
          )}
          <div className="gm-form-field gm-form-wide">
            <label>
              Căn cứ kiểm tra thực tế *
              <textarea
                required
                minLength={10}
                maxLength={500}
                placeholder="Ghi căn cứ đã đếm tiền hoặc sổ phụ/báo có thực tế (10–500 ký tự)"
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                  invalidate();
                }}
              />
            </label>
          </div>
          <div className="gm-form-field gm-form-wide">
            <label>
              <input
                type="checkbox"
                checked={verified}
                onChange={(e) => {
                  setVerified(e.target.checked);
                  invalidate();
                }}
              />
              {method === "CASH"
                ? "Tôi đã thực đếm số tiền nhận."
                : "Tôi đã kiểm tra báo có thực tế của tài khoản nhận; không chỉ dựa vào ảnh người mua."}
            </label>
          </div>
        </div>
        <div
          className="jk-dialog-actions"
          style={{ marginTop: 10, paddingTop: 10 }}
        >
          <button type="submit" disabled={!verified || note.trim().length < 10}>
            {pending ? "Đang đối chiếu…" : "Kiểm tra đối chiếu"}
          </button>
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="gm-form-alert">
          {error} Thông tin nhập được giữ để kiểm tra và thử lại.
        </p>
      )}
      {result && (
        <div
          role="status"
          className="gm-form-meta"
          style={{ marginTop: 12, marginBottom: 0 }}
        >
          <dl className="gm-facts">
            <div>
              <dt>Trạng thái kiểm tra</dt>
              <dd>
                {result.reviewState === "READY"
                  ? "Đủ điều kiện"
                  : result.reviewState === "NEEDS_REVIEW"
                    ? "Cần đối chiếu lại"
                    : "Bị chặn"}
              </dd>
            </div>
            <div>
              <dt>Phải thu / Đối chiếu</dt>
              <dd>
                {money(result.amountDue)} / {money(amount)}
              </dd>
            </div>
            {result.normalizedReference && (
              <div className="gm-facts-wide">
                <dt>Tham chiếu chuẩn</dt>
                <dd>{result.normalizedReference}</dd>
              </div>
            )}
          </dl>
          {result.blockingCodes.length > 0 && (
            <ul
              style={{
                margin: "8px 0 0",
                paddingLeft: 18,
                fontSize: 12,
                color: "#9c2b3d",
              }}
            >
              {result.blockingCodes.map((code) => (
                <li key={code}>{reasons[code] ?? code}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      <PaymentConfirmation
        transactionId={transaction.id}
        input={result?.canConfirm ? input : null}
        onLockedChange={setConfirmLocked}
        onSettled={onSettled}
        onRejected={(code) => {
          setResult(null);
          if (
            code === "TRANSACTION_ALREADY_SETTLED" ||
            code === "INVALID_TRANSACTION_STATE"
          )
            onRefresh?.();
        }}
      />
    </form>
  );
}
