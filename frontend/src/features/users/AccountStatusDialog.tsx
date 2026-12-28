// Tầng giao diện: hộp thoại khóa/mở tài khoản.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, apiClient } from '../../api/client';
import { usersApi, type ChangeStatusResult, type UserAccount } from './users.api';
import { LAST_ADMIN_MESSAGE, useIsLastAdmin } from './last-admin';
import { Icon } from '../../components/Icon';
import { StatusChip } from '../../components/StatusChip';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { localPhone } from '../../utils/phone';

interface Props {
  id: string;
  ownAccount: boolean;
  onClose: () => void;
  onSaved: (result: ChangeStatusResult) => void;
  onUnauthenticated: () => void;
}

// Hộp khóa hoặc mở tài khoản: nhập lý do và xác nhận.
export function AccountStatusDialog({
  id,
  ownAccount,
  onClose,
  onSaved,
  onUnauthenticated,
}: Props) {
  const [account, setAccount] = useState<UserAccount>();
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);

  function failureMessage(failure: unknown) {
    return failure instanceof Error
      ? `${failure.message}${failure instanceof ApiError && failure.requestId ? ` Mã tra cứu: ${failure.requestId}` : ""}`
      : "Không thể tải trạng thái.";
  }

  async function reload(signal?: AbortSignal) {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setError("");
    try {
      // Do not refresh/replay after a possible self-lock.
      const current = await usersApi.statusDetail(id, signal);
      if (signal?.aborted) return;
      setAccount(current);
      setBlocked(false);
      setConfirmed(false);
    } catch (failure) {
      if (signal?.aborted) return;
      if (failure instanceof ApiError && failure.status === 401) {
        onUnauthenticated();
        return;
      }
      setError(failureMessage(failure));
    } finally {
      if (!signal?.aborted) {
        busy.current = false;
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal);
    return () => {
      controller.abort();
      busy.current = false;
    };
  }, [id]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || !account || blocked || !confirmed) return;
    if (reason.trim().length < 10 || reason.trim().length > 500) {
      setError("Lý do phải có 10–500 ký tự sau khi bỏ khoảng trắng hai đầu.");
      return;
    }
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const result = await usersApi.changeStatus(id, {
        status: account.status === "ACTIVE" ? "LOCKED" : "ACTIVE",
        version: account.version,
        reason: reason.trim(),
      });
      onSaved(result);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        apiClient.requireLogin();
        onUnauthenticated();
        return;
      }
      const uncertain =
        !(failure instanceof ApiError) ||
        failure.status === undefined ||
        failure.status >= 500;
      setBlocked(
        uncertain || (failure instanceof ApiError && failure.status === 409),
      );
      setError(
        uncertain
          ? `Chưa xác định được kết quả thao tác. Hãy tải lại trạng thái trước khi quyết định gửi lại. ${failureMessage(failure)}`
          : `${failureMessage(failure)}${failure instanceof ApiError && failure.status === 409 ? " Hãy tải lại trạng thái để kiểm tra." : ""}`,
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const isLastAdmin = useIsLastAdmin(account);
  const locking = account?.status === "ACTIVE";
  const lastAdminBlocked = locking && isLastAdmin;
  const title = !account
    ? "Khóa / Mở khóa tài khoản"
    : locking
      ? "Khóa tài khoản"
      : "Mở khóa tài khoản";

  return (
    <WorkspaceDialog title={title} busy={pending} onClose={onClose}>
      {loading && (
        <p role="status" className="gm-form-note">
          Đang tải trạng thái hiện tại…
        </p>
      )}
      {error && (
        <p role="alert" className="gm-form-alert" style={{ marginBottom: 10 }}>
          {error}
        </p>
      )}
      {account && (
        <>
          <div className="gm-form-meta">
            <dl className="gm-facts">
              <div>
                <dt>Tài khoản</dt>
                <dd>{account.fullName}</dd>
              </div>
              <div>
                <dt>Số điện thoại</dt>
                <dd>{localPhone(account.phone)}</dd>
              </div>
              <div>
                <dt>Trạng thái hiện tại</dt>
                <dd>
                  <StatusChip
                    tone={account.status === "ACTIVE" ? "good" : "bad"}
                  >
                    {account.status === "ACTIVE" ? "Hoạt động" : "Đã khóa"}
                  </StatusChip>
                </dd>
              </div>
            </dl>
          </div>
          <p className="gm-form-note">
            Thao tác chỉ thay đổi quyền truy cập. Hồ sơ, gói tập, lịch hẹn và
            đơn hàng vẫn được giữ nguyên.
          </p>
          {lastAdminBlocked && (
            <p
              role="alert"
              className="gm-form-alert"
              style={{ marginBottom: 10 }}
            >
              {LAST_ADMIN_MESSAGE}
            </p>
          )}
          {ownAccount && locking && !lastAdminBlocked && (
            <p
              role="alert"
              className="gm-form-alert"
              style={{ marginBottom: 10 }}
            >
              Bạn đang tự khóa tài khoản của mình. Sau khi xác nhận, bạn sẽ mất
              quyền truy cập và cần Admin khác mở khóa.
            </p>
          )}
          <form onSubmit={submit}>
            <fieldset disabled={pending || loading || lastAdminBlocked}>
              <div className="gm-form-grid">
                <div className="gm-form-field gm-form-wide">
                  <label htmlFor="account-status-reason">
                    Lý do {locking ? "khóa" : "mở khóa"} (10–500 ký tự) *
                  </label>
                  <textarea
                    id="account-status-reason"
                    placeholder="Nhập lý do rõ ràng..."
                    value={reason}
                    maxLength={500}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </div>
                <div className="gm-form-field gm-form-wide">
                  <label className="account-status-confirm">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      disabled={blocked}
                      onChange={(event) => setConfirmed(event.target.checked)}
                    />
                    Tôi xác nhận {locking ? "khóa" : "mở khóa"} tài khoản{" "}
                    {ownAccount && locking
                      ? "của mình và mất quyền truy cập"
                      : account.fullName}
                    .
                  </label>
                </div>
              </div>
            </fieldset>
            <div className="jk-dialog-actions">
              <button
                type="button"
                className="secondary"
                disabled={pending}
                onClick={onClose}
              >
                Quay lại
              </button>
              <button
                type="button"
                className="secondary"
                title="Tải lại trạng thái"
                disabled={pending || loading}
                onClick={() => void reload()}
              >
                <Icon name="retry" label="Tải lại trạng thái" />
              </button>
              <button
                type="submit"
                className={locking ? "danger" : "gm-primary"}
                disabled={
                  pending ||
                  loading ||
                  blocked ||
                  !confirmed ||
                  lastAdminBlocked
                }
              >
                {pending
                  ? "Đang xử lý…"
                  : locking
                    ? "Xác nhận khóa"
                    : "Xác nhận mở khóa"}
              </button>
            </div>
          </form>
        </>
      )}
      {!account && !loading && (
        <div className="jk-dialog-actions">
          <button
            type="button"
            className="secondary"
            disabled={pending}
            onClick={onClose}
          >
            Đóng
          </button>
          <button
            type="button"
            className="secondary"
            title="Tải lại trạng thái"
            disabled={pending}
            onClick={() => void reload()}
          >
            <Icon name="retry" label="Tải lại trạng thái" />
          </button>
        </div>
      )}
    </WorkspaceDialog>
  );
}
