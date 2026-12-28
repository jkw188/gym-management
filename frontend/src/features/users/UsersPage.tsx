// Tầng giao diện – trang: danh sách tài khoản.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useViewportList } from '../../components/useViewportList';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { FilterBar } from '../../components/FilterBar';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, apiClient } from '../../api/client';
import { useAuth } from '../auth/AuthProvider';
import { roleNames } from '../auth/auth.routes';
import type { RoleCode } from '../auth/auth.types';
import { UserForm } from './UserForm';
import { AccountStatusDialog } from './AccountStatusDialog';
import { AccountRoleDialog } from './AccountRoleDialog';
import { usersApi, type UserAccount, type UserRole, type UsersPage as PageData, type UsersQuery } from './users.api';
import { Icon } from '../../components/Icon';
import { localPhone } from '../../utils/phone';

type Editor =
  | { mode: "create" }
  | { mode: "edit"; id: string; account?: UserAccount; error?: string };

// Trang danh sách tài khoản, có tìm kiếm, lọc và các hộp thao tác.
export function UsersPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  // Mở trang bằng link có ?q=… thì tìm sẵn theo chữ đó. Khi gõ tìm thì KHÔNG ghi lên URL vì có thể là số điện thoại, email.
  const [searchParams] = useSearchParams();
  const linkSearch = (searchParams.get("q") ?? "").trim().slice(0, 120);
  const [query, setQuery] = useState<UsersQuery>({
    page: 1,
    limit: 20,
    ...(linkSearch && { q: linkSearch }),
  });
  const { listRef, limit, ready } = useViewportList(
    () =>
      setQuery((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      ),
    { rowHeight: 42, headerHeight: 39 },
  );
  const [q, setQ] = useState(linkSearch);
  const [roleCode, setRoleCode] = useState("");
  const [status, setStatus] = useState("");
  const [draftLimit, setDraftLimit] = useState(query.limit);
  const [data, setData] = useState<PageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [rolesRevision, setRolesRevision] = useState(0);
  const [roles, setRoles] = useState<UserRole[]>([]);
  const [rolesError, setRolesError] = useState<string>();
  const [rolesLoading, setRolesLoading] = useState(true);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [statusTarget, setStatusTarget] = useState<string>();
  const [roleTarget, setRoleTarget] = useState<string>();
  const [notice, setNotice] = useState("");
  const detailRequest = useRef<AbortController | null>(null);

  const message = (failure: unknown) => {
    const text =
      failure instanceof Error ? failure.message : "Không thể tải dữ liệu.";
    return failure instanceof ApiError && failure.requestId
      ? `${text} Mã tra cứu: ${failure.requestId}`
      : text;
  };

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    setData(null);
    void usersApi
      .list(
        { ...query, limit: Math.min(query.limit, limit ?? query.limit) },
        controller.signal,
      )
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(message(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, revision, ready, limit]);

  useEffect(() => {
    const controller = new AbortController();
    setRolesLoading(true);
    setRolesError(undefined);
    void usersApi
      .roles(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setRoles(result.items);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setRolesError(message(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setRolesLoading(false);
      });
    return () => controller.abort();
  }, [rolesRevision]);

  useEffect(() => () => detailRequest.current?.abort(), []);

  async function edit(id: string) {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setEditor({ mode: "edit", id });
    try {
      const account = await usersApi.detail(id, controller.signal);
      if (!controller.signal.aborted) setEditor({ mode: "edit", id, account });
    } catch (failure) {
      if (!controller.signal.aborted)
        setEditor({ mode: "edit", id, error: message(failure) });
    }
  }

  function saved(
    account: UserAccount,
    created: boolean,
    identityChanged: boolean,
  ) {
    if (!created && account.id === user?.id) {
      if (identityChanged) {
        // Kèm lý do để trang đăng nhập vẫn hiện thông báo khi ProtectedRoute chuyển trang trước.
        apiClient.requireLogin("identity-changed");
        navigate("/login?reason=identity-changed", { replace: true });
        return;
      }
      apiClient.updateCurrentUser({
        id: account.id,
        fullName: account.fullName,
        phone: account.phone,
        ...(account.email ? { email: account.email } : {}),
        roleCode: account.roleCode,
      });
    }
    setEditor(null);
    setNotice(
      `${created ? "Đã tạo" : "Đã lưu"} tài khoản ${account.fullName}.`,
    );
    setRevision((value) => value + 1);
  }

  function filter(event: FormEvent, fromDialog: boolean) {
    event.preventDefault();
    setQuery((current) => ({
      ...current,
      page: 1,
      q: q.trim(),
      ...(fromDialog && { roleCode, status, limit: draftLimit }),
    }));
  }

  return (
    <section aria-labelledby="users-title">
      <Link className="sr-only gm-skip-link" to="/admin">
        Về trang quản trị
      </Link>
      <h2 id="users-title">Quản lý tài khoản</h2>
      {roleTarget && (
        <AccountRoleDialog
          key={roleTarget}
          id={roleTarget}
          ownAccount={roleTarget === user?.id}
          onClose={() => setRoleTarget(undefined)}
          onUnauthenticated={() => {
            apiClient.requireLogin();
            navigate("/login", { replace: true });
          }}
          onSaved={(result) => {
            if (result.reauthenticationRequired) {
              apiClient.requireLogin();
              navigate("/login", { replace: true });
              return;
            }
            setRoleTarget(undefined);
            setNotice(
              result.changed
                ? `Đã phân quyền ${result.user.roleName} cho tài khoản ${result.user.fullName}. Các phiên cũ đã mất hiệu lực.`
                : "Vai trò đã đúng, không có thay đổi.",
            );
            setData((current) =>
              current
                ? {
                    ...current,
                    items: current.items.map((item) =>
                      item.id === result.user.id ? result.user : item,
                    ),
                  }
                : null,
            );
            setRevision((value) => value + 1);
          }}
        />
      )}
      {statusTarget && (
        <AccountStatusDialog
          key={statusTarget}
          id={statusTarget}
          ownAccount={statusTarget === user?.id}
          onClose={() => setStatusTarget(undefined)}
          onUnauthenticated={() => {
            apiClient.requireLogin();
            navigate("/login", { replace: true });
          }}
          onSaved={(result) => {
            if (result.reauthenticationRequired) {
              apiClient.requireLogin();
              navigate("/login", { replace: true });
              return;
            }
            setStatusTarget(undefined);
            setNotice(
              result.changed
                ? `Đã ${result.user.status === "LOCKED" ? "khóa" : "mở khóa"} tài khoản ${result.user.fullName}.`
                : "Trạng thái tài khoản đã đúng, không có thay đổi.",
            );
            setData((current) =>
              current
                ? {
                    ...current,
                    items: current.items.map((item) =>
                      item.id === result.user.id ? result.user : item,
                    ),
                  }
                : null,
            );
            setRevision((value) => value + 1);
          }}
        />
      )}
      {notice && (
        <p role="status" className="user-notice">
          {notice}
        </p>
      )}
      {rolesLoading && (
        <p role="status" className="sr-only">
          Đang tải vai trò…
        </p>
      )}
      {rolesError && (
        <div role="alert" className="form-error">
          {rolesError}{" "}
          <button
            type="button"
            onClick={() => setRolesRevision((value) => value + 1)}
          >
            <Icon name="retry" label="Tải lại vai trò" showLabel />
          </button>
        </div>
      )}
      {!rolesLoading && !rolesError && !roles.length && (
        <p role="alert">
          Chưa có vai trò. Cần chạy seed trước khi tạo tài khoản.
        </p>
      )}
      {editor?.mode === "create" && (
        <WorkspaceDialog
          title="Tạo tài khoản mới"
          onClose={() => setEditor(null)}
        >
          <UserForm
            roles={roles}
            onClose={() => setEditor(null)}
            onSaved={saved}
            onReload={() => {}}
          />
        </WorkspaceDialog>
      )}
      {editor?.mode === "edit" && (
        <WorkspaceDialog
          title={
            editor.account
              ? `Chỉnh sửa tài khoản · ${editor.account.fullName}`
              : "Chỉnh sửa tài khoản"
          }
          onClose={() => {
            detailRequest.current?.abort();
            setEditor(null);
          }}
        >
          {editor.account ? (
            <UserForm
              key={`${editor.id}-${editor.account.version}`}
              account={editor.account}
              roles={roles}
              onClose={() => setEditor(null)}
              onSaved={saved}
              onReload={() => void edit(editor.id)}
            />
          ) : (
            <section className="status-card">
              {editor.error ? (
                <>
                  <p role="alert">{editor.error}</p>
                  <button type="button" onClick={() => void edit(editor.id)}>
                    <Icon name="retry" label="Tải lại chi tiết" showLabel />
                  </button>
                </>
              ) : (
                <p role="status">Đang tải thông tin tài khoản…</p>
              )}
              <div className="jk-dialog-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    detailRequest.current?.abort();
                    setEditor(null);
                  }}
                >
                  Đóng
                </button>
              </div>
            </section>
          )}
        </WorkspaceDialog>
      )}
      <div className="gm-desk-list">
        <FilterBar
          onSubmit={filter}
          onOpen={() => {
            setRoleCode(query.roleCode ?? "");
            setStatus(query.status ?? "");
            setDraftLimit(query.limit);
          }}
          search={
            <SearchField
              id="users-search"
              label="Tìm tên, email hoặc số điện thoại"
              placeholder="Nhập tên, email hoặc số điện thoại"
              value={q}
              maxLength={120}
              onChange={(event) => setQ(event.target.value)}
            />
          }
          actions={
            <>
              <button
                type="button"
                className="secondary"
                title="Tải lại danh sách"
                disabled={loading}
                onClick={() => setRevision((value) => value + 1)}
              >
                <Icon name="retry" label="Tải lại danh sách" />
              </button>
              <button
                type="button"
                className="gm-primary"
                disabled={
                  !!editor ||
                  !!statusTarget ||
                  !!roleTarget ||
                  rolesLoading ||
                  !!rolesError ||
                  !roles.length
                }
                onClick={() => setEditor({ mode: "create" })}
              >
                <Icon name="plus" />
                Tạo tài khoản mới
              </button>
            </>
          }
        >
          <div>
            <label htmlFor="users-role">Lọc vai trò</label>
            <select
              id="users-role"
              value={roleCode}
              onChange={(event) => setRoleCode(event.target.value)}
            >
              <option value="">Tất cả vai trò</option>
              {(Object.keys(roleNames) as RoleCode[]).map((code) => (
                <option key={code} value={code}>
                  {roleNames[code]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="users-status">Lọc trạng thái</label>
            <select
              id="users-status"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="">Tất cả trạng thái</option>
              <option value="ACTIVE">Hoạt động</option>
              <option value="LOCKED">Đã khóa</option>
            </select>
          </div>
          <div>
            <label htmlFor="users-limit">Tối đa mỗi trang</label>
            <select
              id="users-limit"
              value={draftLimit}
              onChange={(event) => setDraftLimit(Number(event.target.value))}
            >
              {[20, 50, 100].map((pageSize) => (
                <option key={pageSize} value={pageSize}>
                  {pageSize} / trang
                </option>
              ))}
            </select>
          </div>
        </FilterBar>
        <div
          className="gm-viewport-list"
          ref={listRef}
          aria-busy={loading || undefined}
        >
          {loading && (
            <p role="status" className="sr-only">
              Đang tải danh sách…
            </p>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error} Hãy dùng nút tải lại danh sách.
            </p>
          )}
          {!error && (
            <>
              {data && <p className="sr-only">{data.total} tài khoản</p>}
              <div className="puzzler-scroll">
                {!loading && data?.items.length === 0 && (
                  <PuzzlerEmpty>
                    <p>Không có tài khoản phù hợp.</p>
                  </PuzzlerEmpty>
                )}
                <table className="puzzler-table">
                  <caption className="sr-only">Danh sách tài khoản</caption>
                  <PuzzlerColGroup
                    widths={["18%", "12%", "20%", "13%", "12%", "25%"]}
                  />
                  <thead>
                    <tr>
                      <th scope="col">Họ tên</th>
                      <th scope="col">Điện thoại</th>
                      <th scope="col">Email</th>
                      <th scope="col">Vai trò</th>
                      <th scope="col">Trạng thái</th>
                      <th scope="col">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data?.items.map((account) => (
                      <tr key={account.id}>
                        <td>{account.fullName}</td>
                        <td>{localPhone(account.phone)}</td>
                        <td>{account.email || "—"}</td>
                        <td>{account.roleName}</td>
                        <td>
                          <StatusChip
                            tone={account.status === "ACTIVE" ? "good" : "bad"}
                          >
                            {account.status === "ACTIVE"
                              ? "Hoạt động"
                              : "Đã khóa"}
                          </StatusChip>
                        </td>
                        <td>
                          <div className="gm-row-actions">
                            <button
                              type="button"
                              className="gm-row-link"
                              disabled={
                                !!editor || !!statusTarget || !!roleTarget
                              }
                              aria-label={`Xem và sửa ${account.fullName}`}
                              onClick={() => void edit(account.id)}
                            >
                              Xem <Icon name="next" />
                            </button>
                            <button
                              type="button"
                              className="gm-row-link"
                              disabled={
                                !!editor || !!statusTarget || !!roleTarget
                              }
                              aria-label={`${account.status === "ACTIVE" ? "Khóa" : "Mở khóa"} ${account.fullName}`}
                              onClick={() => setStatusTarget(account.id)}
                            >
                              {account.status === "ACTIVE" ? "Khóa" : "Mở khóa"}{" "}
                              <Icon name="next" />
                            </button>
                            <button
                              type="button"
                              className="gm-row-link"
                              disabled={
                                !!editor || !!statusTarget || !!roleTarget
                              }
                              aria-label={`Phân quyền ${account.fullName}`}
                              onClick={() => setRoleTarget(account.id)}
                            >
                              Phân quyền <Icon name="next" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    <PuzzlerBlanks
                      columns={6}
                      count={
                        (limit !== undefined
                          ? Math.min(query.limit, limit)
                          : data && data.totalPages > 1
                            ? Math.min(query.limit, data.limit)
                            : 5) - (data?.items.length ?? 0)
                      }
                      loading={loading && !data}
                    />
                  </tbody>
                </table>
              </div>
              <PuzzlerPagination
                page={data?.page ?? query.page}
                totalPages={data?.totalPages ?? 1}
                busy={loading}
                label="Phân trang tài khoản"
                onPage={(page) => setQuery((current) => ({ ...current, page }))}
              />
            </>
          )}
        </div>
      </div>
    </section>
  );
}
