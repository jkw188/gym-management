// Tầng giao diện: hộp hủy đơn hàng, dùng chung cho hội viên và nhân viên.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiClient, ApiError } from '../../api/client';
import { cancellationApi, type CancelResult, type LateReceiptResult, type OrderCommand } from './order-cancellation.api';
import { formatVnd } from '../../utils/money';
import { orderMoney } from './orders.api';
import { Icon } from '../../components/Icon';

type Target = {
  id: string;
  status: string;
  version: number;
  total: string | null;
  transactionStatus: string | null;
  reservationState: string;
  refunds: { id: string; status: string; amount: string }[];
};
// Đọc lại lệnh chưa rõ kết quả đã lưu trong trình duyệt; dữ liệu sai khuôn thì bỏ qua.
function recover(storageKey: string, own: boolean): OrderCommand | null {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(storageKey) ?? "null",
    ) as OrderCommand | null;
    if (
      !value ||
      !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(
        value.key,
      ) ||
      !value.body
    )
      return null;
    if (
      own
        ? value.operation !== "ORDER_CANCEL_OWN"
        : !["ORDER_CANCEL_SUPPORT", "RETAIL_LATE_RECEIPT"].includes(
            value.operation,
          )
    )
      return null;
    return value;
  } catch {
    return null;
  }
}
// US-42-F04, US-45: lý do hủy sau trim dài 10–500 ký tự (server kiểm tra lại).
const REASON_MIN = 10;
const REASON_MAX = 500;
// Lý do chọn nhanh cho Member: bấm là điền vào ô, vẫn sửa được. Câu nào cũng đủ 10 ký tự trở lên.
const QUICK_REASONS = [
  "Tôi không còn nhu cầu mua",
  "Đặt nhầm sản phẩm",
  "Muốn đổi số lượng hoặc sản phẩm khác",
  "Không thể đến quầy nhận hàng kịp",
];
const messageOf = (cause: unknown) =>
  cause instanceof Error ? cause.message : "Không thực hiện được yêu cầu";
// allowed (US-42): cờ cancelAllowed của server; không truyền thì giữ điều kiện cũ (PENDING/CONFIRMED và còn giữ hàng).
// dialog: true thì chỉ hiện nút "Hủy đơn", bấm mới mở form hủy trong cửa sổ nổi (trang Đơn hàng của Member, Đơn hàng nhân viên và POS dùng).
export function OrderCancellation({
  order,
  own = false,
  disabled = false,
  allowed,
  dialog = false,
  onLockedChange,
  onChanged,
}: {
  order: Target;
  own?: boolean;
  disabled?: boolean;
  allowed?: boolean;
  dialog?: boolean;
  onLockedChange: (locked: boolean) => void;
  onChanged: () => Promise<void>;
}) {
  const showCancelForm =
    allowed ??
    (["PENDING", "CONFIRMED"].includes(order.status) &&
      order.reservationState === "HELD");
  // Khóa của lệnh chưa rõ kết quả lưu theo id tài khoản: tài khoản khác không đọc được. Cố ý KHÔNG xóa khi đăng xuất –
  // spec US-42 "mất response mutation giữ key" để cùng tài khoản tra/gửi lại cùng key; "logout xóa cache" là dữ liệu đơn đã tải
  // (nằm trong state React, mất khi đăng xuất). sessionStorage tự mất khi đóng tab.
  const storageKey = `order-cancel:${apiClient.getSnapshot().user?.id ?? "session"}:${order.id}:${own ? "own" : "support"}`;
  const [command, setCommand] = useState<OrderCommand | null>(() =>
    recover(storageKey, own),
  );
  const [reason, setReason] = useState(""),
    [checked, setChecked] = useState(false),
    [pending, setPending] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [denied, setDenied] = useState(false);
  const [receipt, setReceipt] = useState({
    amount: order.total ?? "",
    evidenceNote: "",
    receivingAccountCode: "",
    bankReference: "",
    receivedAt: "",
  });
  const busy = useRef(false);
  // Cửa sổ hủy đang mở hay không (chỉ dùng khi dialog = true).
  const [open, setOpen] = useState(false);
  const [lateOpen, setLateOpen] = useState(false);
  // Cửa sổ đang mở thì nhấn Esc để đóng (trừ lúc đang gửi); đóng rồi thì gỡ bộ nghe phím.
  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy.current) setOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open]);
  useEffect(() => {
    onLockedChange(Boolean(command) || pending);
  }, [command, pending, onLockedChange]);
  function keep(value: OrderCommand | null) {
    setCommand(value);
    try {
      if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
      else sessionStorage.removeItem(storageKey);
    } catch {
      setNotice(
        "Không lưu được khóa trên trình duyệt. Giữ trang mở để đối soát cùng yêu cầu.",
      );
    }
  }
  // Hội viên đọc câu đơn giản; nhân viên giữ câu có đủ thông tin đối soát.
  function cancelledText(result: CancelResult) {
    if (!own)
      return `Đã hủy đơn. Khoản hoàn ${orderMoney(result.refundAmount)} · ${refundLabel(result.refundState)}.`;
    if (result.refundState === "NONE") return "Đã hủy đơn.";
    return `Đã hủy đơn. Số tiền hoàn: ${formatVnd(result.refundAmount)} · ${refundLabel(result.refundState)}.`;
  }
  async function complete(result: CancelResult | LateReceiptResult) {
    if (("id" in result ? result.id : result.orderId) !== order.id)
      throw new ApiError("Kết quả chưa khớp đơn; giữ khóa để đối soát");
    keep(null);
    onLockedChange(false);
    setChecked(false);
    setOpen(false);
    setNotice(
      "refundAmount" in result
        ? cancelledText(result)
        : "Đã ghi khoản thu muộn và nghĩa vụ chờ hoàn. Đơn vẫn hủy; chưa thực chi hoàn tiền.",
    );
    try {
      await onChanged();
    } catch (cause) {
      setError(
        `Đã ghi nhận kết quả; chưa tải lại được đơn. ${messageOf(cause)}`,
      );
    }
  }
  async function send(next: OrderCommand) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    keep(next);
    try {
      await complete(await cancellationApi.send(order.id, next));
    } catch (cause) {
      setError(messageOf(cause));
      const unknown =
        !(cause instanceof ApiError) ||
        !cause.status ||
        cause.status >= 500 ||
        [401, 403].includes(cause.status) ||
        cause.code === "IDEMPOTENCY_CONFLICT";
      if (!unknown) {
        keep(null);
        onLockedChange(false);
        try {
          await onChanged();
        } catch {
          /* Keep the original business error visible. */
        }
      }
      if (cause instanceof ApiError && [401, 403].includes(cause.status ?? 0))
        setDenied(true);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function lookup() {
    if (!command || busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      await complete((await cancellationApi.lookup(command)).responseBody);
    } catch (cause) {
      setError(messageOf(cause));
      if (cause instanceof ApiError && [401, 403].includes(cause.status ?? 0))
        setDenied(true);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  function cancel(event: FormEvent) {
    event.preventDefault();
    // Hội viên đã mở cửa sổ và nhập lý do nên không phải tích thêm ô xác nhận; nhân viên hủy hộ thì vẫn phải tích.
    if (
      (!own && !checked) ||
      disabled ||
      denied ||
      reason.trim().length < REASON_MIN ||
      command
    )
      return;
    void send({
      key: crypto.randomUUID(),
      operation: own ? "ORDER_CANCEL_OWN" : "ORDER_CANCEL_SUPPORT",
      body: { version: order.version, reason: reason.trim() },
    });
  }
  function late(event: FormEvent) {
    event.preventDefault();
    if (!checked || disabled || denied || command) return;
    void send({
      key: crypto.randomUUID(),
      operation: "RETAIL_LATE_RECEIPT",
      body: {
        ...receipt,
        method: "TRANSFER",
        evidenceNote: receipt.evidenceNote.trim(),
        bankReference: receipt.bankReference.trim(),
        receivingAccountCode: receipt.receivingAccountCode.trim(),
        receivedAt: new Date(`${receipt.receivedAt}+07:00`).toISOString(),
      },
    });
  }
  // Form hủy đơn: hiện thẳng trên trang, hoặc nằm trong cửa sổ nổi khi dialog = true.
  const cancelForm = (
    <form onSubmit={cancel}>
      {dialog ? (
        <div className="modal-head">
          <h4 id={`cancel-title-${order.id}`}>Hủy đơn hàng</h4>
          <button
            type="button"
            className="close-x"
            disabled={pending}
            onClick={() => setOpen(false)}
          >
            <Icon name="close" label="Đóng" />
          </button>
        </div>
      ) : (
        <h4>Hủy đơn hàng</h4>
      )}
      {/* Trong cửa sổ nổi thì lỗi hiện ngay trong cửa sổ để người dùng thấy. */}
      {dialog && error && <p role="alert">{error}</p>}
      <p>Sau khi hủy, phòng tập không giữ hàng cho đơn này nữa.</p>
      {/* US-42-TC09: đơn đã thu – nói rõ hủy chỉ ghi khoản chờ hoàn, chưa phải tiền đã về. Member và nhân viên nhận câu khác nhau theo người đọc. */}
      {order.transactionStatus === "SETTLED" &&
        (own ? (
          <p>
            Đơn đã thanh toán: sau khi hủy, số tiền được ghi là khoản chờ hoàn,
            chưa phải tiền đã về tài khoản của bạn.
          </p>
        ) : (
          <p>
            Đơn đã thanh toán: sau khi hủy, số tiền được ghi là khoản chờ hoàn
            cho khách, chưa thực chi hoàn tiền.
          </p>
        ))}
      {/* Member có sẵn vài lý do để bấm chọn thay vì tự gõ. */}
      {own && (
        <div className="reason-chips" aria-label="Lý do chọn nhanh">
          {QUICK_REASONS.map((text) => (
            <button
              key={text}
              type="button"
              className="secondary"
              disabled={pending || disabled || denied}
              onClick={() => setReason(text)}
            >
              {text}
            </button>
          ))}
        </div>
      )}
      <label>
        Lý do hủy
        <textarea
          required
          minLength={REASON_MIN}
          maxLength={REASON_MAX}
          value={reason}
          disabled={pending || disabled || denied}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      {/* Nói rõ vì sao nút xác nhận còn khóa: lý do chưa đủ 10 ký tự (không tính khoảng trắng hai đầu). */}
      {reason.trim().length < REASON_MIN && (
        <p className="field-hint">
          Cần ít nhất {REASON_MIN} ký tự (hiện có {reason.trim().length}).
        </p>
      )}
      {!own && (
        <label>
          <input
            type="checkbox"
            checked={checked}
            disabled={pending || disabled || denied}
            onChange={(event) => setChecked(event.target.checked)}
          />
          Tôi xác nhận hủy toàn bộ đơn chưa bàn giao
        </label>
      )}
      <button
        type="submit"
        disabled={
          (!own && !checked) ||
          reason.trim().length < REASON_MIN ||
          pending ||
          disabled ||
          denied
        }
      >
        Xác nhận hủy đơn
      </button>
    </form>
  );

  const canRecordLate =
    !own &&
    order.status === "CANCELLED" &&
    order.reservationState === "RELEASED" &&
    order.transactionStatus === "CANCELLED" &&
    order.refunds.length === 0;
  const lateForm = (
    <form onSubmit={late}>
      <div className="modal-head">
        <h3>Ghi chuyển khoản đến muộn</h3>
        <button
          type="button"
          className="secondary"
          disabled={pending}
          onClick={() => setLateOpen(false)}
        >
          Đóng
        </button>
      </div>
      <p className="gm-form-note">
        Chỉ ghi một khoản chuyển đủ tiền có chứng từ ngân hàng thật. Đơn vẫn giữ
        trạng thái hủy và tạo nghĩa vụ chờ hoàn.
      </p>
      <div className="gm-form-grid">
        <div className="gm-form-field">
          <label>
            Số tiền chuyển *
            <input
              required
              pattern="[0-9]{1,12}"
              value={receipt.amount}
              onChange={(event) =>
                setReceipt({ ...receipt, amount: event.target.value })
              }
            />
          </label>
        </div>
        <div className="gm-form-field">
          <label>
            Mã tài khoản nhận *
            <input
              required
              maxLength={40}
              pattern="[A-Z0-9_-]+"
              value={receipt.receivingAccountCode}
              onChange={(event) =>
                setReceipt({
                  ...receipt,
                  receivingAccountCode: event.target.value,
                })
              }
            />
          </label>
        </div>
        <div className="gm-form-field">
          <label>
            Tham chiếu ngân hàng *
            <input
              required
              maxLength={100}
              value={receipt.bankReference}
              onChange={(event) =>
                setReceipt({ ...receipt, bankReference: event.target.value })
              }
            />
          </label>
        </div>
        <div className="gm-form-field">
          <label>
            Thời điểm báo có (VN) *
            <input
              type="datetime-local"
              required
              value={receipt.receivedAt}
              onChange={(event) =>
                setReceipt({ ...receipt, receivedAt: event.target.value })
              }
            />
          </label>
        </div>
        <div className="gm-form-field gm-form-wide">
          <label>
            Căn cứ đối soát *
            <textarea
              required
              minLength={10}
              maxLength={500}
              value={receipt.evidenceNote}
              onChange={(event) =>
                setReceipt({ ...receipt, evidenceNote: event.target.value })
              }
            />
          </label>
        </div>
        <div className="gm-form-field gm-form-wide">
          <label>
            <input
              type="checkbox"
              checked={checked}
              onChange={(event) => setChecked(event.target.checked)}
            />
            Tôi đã đối chiếu chứng từ khoản chuyển thực tế
          </label>
        </div>
      </div>
      <div className="jk-dialog-actions">
        <button
          type="button"
          className="secondary"
          disabled={pending}
          onClick={() => setLateOpen(false)}
        >
          Quay lại
        </button>
        <button
          type="submit"
          disabled={!checked || pending || disabled || denied}
        >
          Ghi khoản muộn
        </button>
      </div>
    </form>
  );

  if (
    dialog &&
    !command &&
    !showCancelForm &&
    !canRecordLate &&
    !error &&
    !notice
  )
    return null;

  return (
    <section
      aria-label="Hủy và đối soát đơn"
      aria-busy={pending}
      style={dialog ? { display: "contents" } : undefined}
    >
      {/* Khi form nằm trong cửa sổ đang mở thì lỗi hiện trong cửa sổ, không hiện ở đây (bị nền tối che). */}
      {error && !(dialog && open && showCancelForm && !command) && (
        <p role="alert" className="gm-form-alert" style={{ flexBasis: "100%" }}>
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="gm-form-note" style={{ flexBasis: "100%" }}>
          {notice}
        </p>
      )}
      {command ? (
        <div className="gm-form-alert" style={{ flexBasis: "100%" }}>
          <p>
            Chưa xác định kết quả. Giữ nguyên khóa{" "}
            <strong>{command.key}</strong>.
          </p>
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              disabled={pending}
              onClick={() => void lookup()}
            >
              Tra cứu kết quả
            </button>
            <button
              type="button"
              className="gm-primary"
              disabled={pending || denied || disabled}
              onClick={() => void send(command)}
            >
              Gửi lại
            </button>
          </div>
        </div>
      ) : (
        <>
          {showCancelForm && !dialog && cancelForm}
          {showCancelForm && dialog && (
            <button
              type="button"
              className="danger"
              disabled={disabled || denied}
              onClick={() => {
                setError("");
                setOpen(true);
              }}
            >
              Hủy đơn
            </button>
          )}
          {showCancelForm && dialog && open && (
            <div className="modal-backdrop">
              <div
                className="modal-card"
                role="dialog"
                aria-modal="true"
                aria-labelledby={`cancel-title-${order.id}`}
              >
                {cancelForm}
              </div>
            </div>
          )}
          {canRecordLate && dialog && (
            <button
              type="button"
              className="secondary"
              disabled={disabled || denied}
              onClick={() => {
                setError("");
                setLateOpen(true);
              }}
            >
              Ghi chuyển khoản muộn
            </button>
          )}
          {canRecordLate && dialog && lateOpen && (
            <div className="modal-backdrop">
              <div
                className="modal-card"
                role="dialog"
                aria-modal="true"
                aria-label="Ghi chuyển khoản đến muộn"
              >
                {lateForm}
              </div>
            </div>
          )}
          {canRecordLate && !dialog && lateForm}
        </>
      )}
      {pending && (
        <p role="status" className="sr-only">
          Đang xử lý hủy / đối soát…
        </p>
      )}
    </section>
  );
}
export const refundLabel = (status: string) =>
  ({
    PENDING: "Chờ hoàn",
    FAILED: "Thực chi thất bại, cần đối soát",
    SUCCEEDED: "Đã hoàn",
    NONE: "Không có nghĩa vụ hoàn",
  })[status] ?? status;
