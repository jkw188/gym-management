// Tầng giao diện: hộp thoại đổi vai trò tài khoản.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import type { RoleCode } from '../auth/auth.types';
import { usersApi, type AccessRole, type ChangeStatusResult, type UserAccount } from './users.api';
import { LAST_ADMIN_MESSAGE, useIsLastAdmin } from './last-admin';
import { Icon } from '../../components/Icon';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerPagination } from '../../components/Puzzler';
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

// Hộp đổi vai trò: chọn vai trò mới, nhập lý do và xác nhận.
export function AccountRoleDialog({
  id,
  ownAccount,
  onClose,
  onSaved,
  onUnauthenticated,
}: Props) {
  const [account, setAccount] = useState<UserAccount>();
  const [roles, setRoles] = useState<AccessRole[]>([]);
  const [roleCode, setRoleCode] = useState<RoleCode | "">("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [blocked, setBlocked] = useState(true);
  const [error, setError] = useState("");
  const [permPage, setPermPage] = useState(1);
  const busy = useRef(false);

  function message(failure: unknown) {
    const text =
      failure instanceof Error
        ? failure.message
        : "Không thể tải dữ liệu phân quyền.";
    return `${text}${failure instanceof ApiError && failure.requestId ? ` Mã tra cứu: ${failure.requestId}` : ""}`;
  }

  async function reload(signal?: AbortSignal) {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setBlocked(true);
    setConfirmed(false);
    setError("");
    try {
      // A possible self-demotion must never trigger automatic refresh or PATCH replay.
      const [current, catalog] = await Promise.all([
        usersApi.statusDetail(id, signal),
        usersApi.accessRoles(signal),
      ]);
      if (signal?.aborted) return;
      if (catalog.items.length !== 4)
        throw new Error(
          "Danh mục quyền chưa đủ bốn vai trò. Cần kiểm tra cấu hình trước khi phân quyền.",
        );
      setAccount(current);
      setRoles(catalog.items);
      setRoleCode((previous) => previous || current.roleCode);
      setBlocked(false);
    } catch (failure) {
      if (signal?.aborted) return;
      if (failure instanceof ApiError && failure.status === 401) {
        onUnauthenticated();
        return;
      }
      setError(message(failure));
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
    if (busy.current || !account || !roleCode || blocked || !confirmed) return;
    if (reason.trim().length < 10 || reason.trim().length > 500) {
      setError("Lý do phải có 10–500 ký tự sau khi bỏ khoảng trắng hai đầu.");
      return;
    }
    busy.current = true;
    setPending(true);
    setError("");
    try {
      onSaved(
        await usersApi.changeRole(id, {
          roleCode,
          version: account.version,
          reason: reason.trim(),
        }),
      );
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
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
      const explanations: Record<string, string> = {
        LAST_ACTIVE_ADMIN: "Cần giữ ít nhất một Admin đang hoạt động.",
        ROLE_NOT_CONFIGURED:
          "Vai trò đích chưa được seed. Cần kiểm tra cấu hình.",
      };
      if (failure instanceof ApiError && failure.code === "ROLE_IN_USE") {
        setError(
          "Tài khoản này đang gắn với hồ sơ hội viên hoặc hồ sơ PT nên không đổi vai trò được.",
        );
        return;
      }
      setError(
        `${uncertain ? "Chưa xác định được kết quả thao tác. Hãy tải lại tài khoản hoặc đăng nhập lại trước khi quyết định gửi lại. " : ""}${message(failure)} ${failure instanceof ApiError ? (explanations[failure.code ?? ""] ?? "") : ""}${failure instanceof ApiError && failure.status === 409 ? " Hãy tải lại để kiểm tra phiên bản và xác nhận lại." : ""}`,
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  // Admin cuối cùng: vẫn mở được để xem quyền, nhưng không đổi sang vai trò khác được.
  const isLastAdmin = useIsLastAdmin(account);
  const permissions = [
    ...new Map(
      roles
        .flatMap((role) => role.permissions)
        .map((permission) => [permission.code, permission]),
    ).values(),
  ].sort((a, b) => a.code.localeCompare(b.code));
  const permPageSize = 6;
  const permTotalPages = Math.max(
    1,
    Math.ceil(permissions.length / permPageSize),
  );
  const safePermPage = Math.min(permPage, permTotalPages);
  const visiblePermissions = permissions.slice(
    (safePermPage - 1) * permPageSize,
    safePermPage * permPageSize,
  );

  return (
    <WorkspaceDialog
      wide
      title="Phân quyền tài khoản"
      busy={pending}
      onClose={onClose}
    >
      {loading && (
        <p role="status" className="gm-form-note">
          Đang tải tài khoản và danh mục quyền…
        </p>
      )}
      {error && (
        <p role="alert" className="gm-form-alert" style={{ marginBottom: 10 }}>
          {error}
        </p>
      )}
      {account && (
        <form onSubmit={submit}>
          <div className="gm-dialog-split">
            <div className="gm-dialog-col">
              <div className="gm-form-meta" style={{ marginBottom: 0 }}>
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
                    <dt>Vai trò hiện tại</dt>
                    <dd>{account.roleName}</dd>
                  </div>
                  <div>
                    <dt>Trạng thái</dt>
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
              <p className="gm-form-note" style={{ marginBottom: 0 }}>
                Đổi vai trò sẽ thu hồi mọi phiên đăng nhập cũ. Tài khoản đã khóa
                vẫn giữ trạng thái khóa.
              </p>
              {isLastAdmin && (
                <p role="alert" className="gm-form-alert" style={{ margin: 0 }}>
                  {LAST_ADMIN_MESSAGE}
                </p>
              )}
              {ownAccount && roleCode !== "ADMIN" && !isLastAdmin && (
                <p role="alert" className="gm-form-alert" style={{ margin: 0 }}>
                  Bạn đang tự hạ quyền Admin. Sau khi lưu, bạn sẽ cần đăng nhập
                  lại bằng vai trò mới.
                </p>
              )}
              <fieldset disabled={loading || pending || isLastAdmin}>
                <div className="gm-form-grid">
                  <div className="gm-form-field gm-form-wide">
                    <label htmlFor="account-role-code">Vai trò đích *</label>
                    <select
                      id="account-role-code"
                      value={roleCode}
                      onChange={(event) => {
                        setRoleCode(event.target.value as RoleCode);
                        setConfirmed(false);
                      }}
                    >
                      {roles.map((role) => (
                        <option value={role.code} key={role.code}>
                          {role.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="gm-form-field gm-form-wide">
                    <label htmlFor="account-role-reason">
                      Lý do đổi vai trò (10–500 ký tự) *
                    </label>
                    <textarea
                      id="account-role-reason"
                      placeholder="Nhập lý do thay đổi vai trò..."
                      value={reason}
                      maxLength={500}
                      onChange={(event) => {
                        setReason(event.target.value);
                        setConfirmed(false);
                      }}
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
                      Tôi xác nhận vai trò đích và tác động thu hồi phiên đăng
                      nhập.
                    </label>
                  </div>
                </div>
              </fieldset>
            </div>

            <div className="gm-dialog-col">
              <div className="gm-dialog-table-wrap" style={{ marginTop: 0 }}>
                <div className="puzzler-scroll">
                  <table
                    className="puzzler-table"
                    aria-label="Ma trận quyền cố định"
                  >
                    <PuzzlerColGroup
                      widths={[
                        "44%",
                        ...roles.map(
                          () =>
                            `${(56 / Math.max(1, roles.length)).toFixed(2)}%`,
                        ),
                      ]}
                    />
                    <thead>
                      <tr>
                        <th scope="col">Quyền</th>
                        {roles.map((role) => (
                          <th scope="col" key={role.code}>
                            {role.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody key={safePermPage}>
                      {visiblePermissions.map((permission) => (
                        <tr key={permission.code}>
                          <td>
                            <strong title={permission.code}>
                              {permission.name}
                            </strong>
                          </td>
                          {roles.map((role) => {
                            const has = role.permissions.some(
                              (item) => item.code === permission.code,
                            );
                            return (
                              <td
                                key={role.code}
                                style={{
                                  textAlign: "center",
                                  fontWeight: 700,
                                  color: has ? "#126040" : "#94a3b8",
                                }}
                              >
                                {has ? "✓" : "—"}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                      {permTotalPages > 1 && (
                        <PuzzlerBlanks
                          columns={1 + roles.length}
                          count={permPageSize - visiblePermissions.length}
                        />
                      )}
                    </tbody>
                  </table>
                </div>
                {permTotalPages > 1 && (
                  <PuzzlerPagination
                    page={safePermPage}
                    totalPages={permTotalPages}
                    label="Phân trang ma trận quyền"
                    onPage={setPermPage}
                  />
                )}
              </div>
            </div>
          </div>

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
              title="Tải lại tài khoản và quyền"
              disabled={loading || pending}
              onClick={() => void reload()}
            >
              <Icon name="retry" label="Tải lại tài khoản và quyền" />
            </button>
            <button
              type="submit"
              disabled={
                loading || pending || blocked || !confirmed || isLastAdmin
              }
            >
              {pending ? "Đang xử lý…" : "Xác nhận phân quyền"}
            </button>
          </div>
        </form>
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
            title="Tải lại"
            disabled={pending}
            onClick={() => void reload()}
          >
            <Icon name="retry" label="Tải lại tài khoản và quyền" />
          </button>
        </div>
      )}
    </WorkspaceDialog>
  );
}
