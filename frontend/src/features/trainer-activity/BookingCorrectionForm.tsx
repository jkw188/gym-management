// Tầng giao diện: form Admin sửa lại kết quả một buổi PT.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { OperationsRecordLink } from '../auth/OperationsRecordLink';
import { isValidCancelReason } from '../pt-bookings/pt-bookings.api';
import { trainerActivityApi, type BookingCorrection, type BookingCorrectionAction, type BookingSource } from './trainer-activity.api';

// Form sửa kết quả buổi PT: mở lại buổi đã hoàn tất hoặc xác nhận buổi còn thiếu, có ghi lý do.
export function BookingCorrectionForm({
  id,
  booking,
  onRefresh,
  onLock,
}: {
  id: string;
  booking?: BookingSource;
  onRefresh: () => void;
  onLock: (locked: boolean) => void;
}) {
  const [action, setAction] = useState<BookingCorrectionAction>();
  const [reason, setReason] = useState("");
  const [command, setCommand] = useState<BookingCorrection>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const submitting = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const quotaKnown =
    booking?.quotaSource.sessionsUsed != null &&
    booking.quotaSource.sessionsQuota != null;
  const eligible =
    quotaKnown && Number.isSafeInteger(booking.version) && booking.version >= 0;
  const availableAction: BookingCorrectionAction | undefined =
    eligible && booking.status === "COMPLETED"
      ? "REOPEN"
      : eligible &&
          booking.status === "BOOKED" &&
          Date.parse(booking.endAt) <= Date.now()
        ? "COMPLETE"
        : undefined;

  async function execute(next: BookingCorrection, lookup = false) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    setSuccess("");
    setCommand(next);
    onLock(true);
    try {
      if (lookup) await trainerActivityApi.lookupCorrection(next.key);
      else await trainerActivityApi.correct(id, next);
      if (!active.current) return;
      setCommand(undefined);
      onLock(false);
      setAction(undefined);
      setReason("");
      setSuccess(
        next.body.action === "COMPLETE"
          ? "Đã xác nhận hỗ trợ buổi PT."
          : "Đã rút xác nhận buổi PT.",
      );
      onRefresh();
    } catch (cause) {
      if (!active.current) return;
      const message =
        cause instanceof Error
          ? cause.message
          : "Chưa thể xử lý xác nhận buổi PT.";
      const uncertain =
        lookup ||
        !(cause instanceof ApiError) ||
        !cause.status ||
        cause.status >= 500;
      setError(message);
      if (!uncertain) {
        setCommand(undefined);
        onLock(false);
        setAction(undefined);
        if (cause.status === 409) onRefresh();
      }
    } finally {
      submitting.current = false;
      if (active.current) setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (
      !booking ||
      !action ||
      action !== availableAction ||
      command ||
      !isValidCancelReason(reason)
    )
      return;
    void execute({
      key: crypto.randomUUID(),
      body: { action, version: booking.version, reason: reason.trim() },
    });
  }

  return (
    <div aria-busy={busy}>
      {error && <p role="alert">{error}</p>}
      {success && <p role="status">{success}</p>}
      {booking && !command && (
        <p>
          <OperationsRecordLink record="member" id={booking.memberId}>
            Đối chiếu hồ sơ hội viên
          </OperationsRecordLink>
        </p>
      )}
      {command ? (
        <div>
          <p role="status">
            {busy
              ? "Đang xử lý yêu cầu…"
              : "Chưa xác định kết quả. Tra cứu hoặc gửi lại cùng yêu cầu và khóa."}
          </p>
          {!busy && (
            <>
              <button type="button" onClick={() => void execute(command, true)}>
                Tra cứu kết quả
              </button>
              <button type="button" onClick={() => void execute(command)}>
                Gửi lại cùng yêu cầu
              </button>
            </>
          )}
        </div>
      ) : (
        availableAction &&
        (action === availableAction ? (
          <form onSubmit={submit}>
            <p>
              {action === "COMPLETE"
                ? "Buổi chuyển sang đã hoàn tất và số buổi đã dùng tăng một."
                : "Buổi trở về đã đặt, số buổi đã dùng giảm một và hệ thống tiếp tục giữ chỗ cho buổi này."}
            </p>
            <label>
              Lý do hiệu chỉnh
              <textarea
                required
                minLength={10}
                maxLength={500}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <button type="submit" disabled={!isValidCancelReason(reason)}>
              {action === "COMPLETE"
                ? "Lưu xác nhận hỗ trợ"
                : "Lưu rút xác nhận"}
            </button>
            <button type="button" onClick={() => setAction(undefined)}>
              Đóng hiệu chỉnh
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => {
              setAction(availableAction);
              setReason("");
              setError("");
              setSuccess("");
            }}
          >
            {availableAction === "COMPLETE"
              ? "Xác nhận hỗ trợ buổi PT"
              : "Rút xác nhận buổi PT"}
          </button>
        ))
      )}
    </div>
  );
}
