// Tầng giao diện: form tạo/sửa hồ sơ PT.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { usersApi, type UsersPage } from '../users/users.api';
import { blockerNames, TrainerBlockers } from './TrainerBlockers';
import { trainersApi, type CreateTrainerInput, type Trainer, type TrainerStatus, type UpdateTrainerInput } from './trainers.api';
import { localPhone } from '../../utils/phone';

interface Props {
  initial?: Trainer;
  onClose: () => void;
  onSaved: () => void;
}
interface PendingCommand {
  key: string;
  input: CreateTrainerInput | UpdateTrainerInput;
}
const failureError = (failure: unknown) =>
  failure instanceof ApiError
    ? failure
    : new ApiError(
        failure instanceof Error ? failure.message : "Không thể lưu hồ sơ PT.",
      );
// Form tạo hoặc sửa hồ sơ PT. Có initial là đang sửa.
export function TrainerForm({ initial, onClose, onSaved }: Props) {
  const [trainer, setTrainer] = useState(initial);
  const [accountId, setAccountId] = useState("");
  const [specialty, setSpecialty] = useState(initial?.specialty ?? "");
  const [status, setStatus] = useState<TrainerStatus>(
    initial?.status ?? "ACTIVE",
  );
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [accountPage, setAccountPage] = useState(1);
  const [accounts, setAccounts] = useState<UsersPage>();
  const [accountLoading, setAccountLoading] = useState(!initial);
  const [accountError, setAccountError] = useState("");
  const [accountRevision, setAccountRevision] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [unknown, setUnknown] = useState(false);
  const [showBlockers, setShowBlockers] = useState(false);
  // Tài khoản đã có hồ sơ PT: vẫn hiện trong danh sách nhưng không chọn được, kèm lý do.
  const [usedAccounts, setUsedAccounts] = useState<string[]>([]);
  const command = useRef<PendingCommand | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    if (trainer) return;
    const controller = new AbortController();
    setAccountLoading(true);
    setAccountError("");
    usersApi
      .list(
        {
          page: accountPage,
          limit: 20,
          roleCode: "TRAINER",
          status: "ACTIVE",
          q: search,
        },
        controller.signal,
      )
      .then((result) => {
        if (!controller.signal.aborted) setAccounts(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setAccountError(failureError(failure).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setAccountLoading(false);
      });
    return () => controller.abort();
  }, [trainer, search, accountPage, accountRevision]);

  useEffect(() => {
    if (trainer) return;
    const controller = new AbortController();
    async function loadUsedAccounts() {
      const used: string[] = [];
      let page = 1;
      let totalPages = 1;
      while (page <= totalPages) {
        const result = await trainersApi.list(
          { page, limit: 100 },
          controller.signal,
        );
        used.push(...result.items.map((item) => item.accountId));
        totalPages = result.totalPages;
        page++;
      }
      if (!controller.signal.aborted) setUsedAccounts(used);
    }
    loadUsedAccounts().catch(() => {
      /* Không tải được thì vẫn chọn được; backend báo nếu tài khoản đã có hồ sơ. */
    });
    return () => controller.abort();
  }, [trainer]);

  async function send(savedCommand: PendingCommand) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      if (trainer)
        await trainersApi.update(
          trainer.id,
          savedCommand.input as UpdateTrainerInput,
          savedCommand.key,
        );
      else
        await trainersApi.create(
          savedCommand.input as CreateTrainerInput,
          savedCommand.key,
        );
      command.current = null;
      setUnknown(false);
      onSaved();
    } catch (failure) {
      const issue = failureError(failure);
      setError(issue);
      const uncertain = issue.status === undefined || issue.status >= 500;
      setUnknown(uncertain);
      if (!uncertain) command.current = null;
      if (issue.code === "TRAINER_HAS_ACTIVE_SCHEDULE") setShowBlockers(true);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || unknown || error?.code === "VERSION_CONFLICT") return;
    if (!specialty.trim() || specialty.trim().length > 255) {
      setError(new ApiError("Chuyên môn phải có 1–255 ký tự."));
      return;
    }
    let input: CreateTrainerInput | UpdateTrainerInput;
    if (trainer) {
      input = {
        version: trainer.version,
        ...(specialty.trim() !== trainer.specialty
          ? { specialty: specialty.trim() }
          : {}),
        ...(status !== trainer.status ? { status } : {}),
      };
      if (Object.keys(input).length === 1) {
        setError(new ApiError("Cần ít nhất một thay đổi."));
        return;
      }
    } else {
      if (!accountId) {
        setError(new ApiError("Chọn tài khoản PT."));
        return;
      }
      input = { accountId, specialty: specialty.trim(), status };
    }
    const next = { key: crypto.randomUUID(), input };
    command.current = next;
    void send(next);
  }
  async function reload() {
    if (!trainer || busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      const fresh = await trainersApi.detail(trainer.id);
      setTrainer(fresh);
      setSpecialty(fresh.specialty);
      setStatus(fresh.status);
      setError(null);
      command.current = null;
    } catch (failure) {
      setError(failureError(failure));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function lookup() {
    if (busy.current || !command.current) return;
    busy.current = true;
    setPending(true);
    try {
      await trainersApi.lookup(
        trainer ? "TRAINER_UPDATE" : "TRAINER_CREATE",
        command.current.key,
      );
      command.current = null;
      onSaved();
    } catch (failure) {
      setError(failureError(failure));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <section aria-label={trainer ? "Sửa hồ sơ PT" : "Tạo hồ sơ PT"}>
      <h3>{trainer ? `Hồ sơ ${trainer.fullName}` : "Tạo hồ sơ PT"}</h3>
      {trainer && (
        <div className="gm-form-meta">
          <dl className="gm-facts">
            <div>
              <dt>Điện thoại</dt>
              <dd>{localPhone(trainer.phone)}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{trainer.email || "—"}</dd>
            </div>
            <div>
              <dt>Tài khoản</dt>
              <dd>
                {trainer.accountStatus === "ACTIVE"
                  ? "Hoạt động"
                  : trainer.accountStatus === "LOCKED"
                    ? "Đã khóa"
                    : "Không tìm thấy tài khoản"}
              </dd>
            </div>
          </dl>
        </div>
      )}
      <form onSubmit={submit}>
        <fieldset disabled={pending || unknown}>
          <div className="gm-form-grid">
            {!trainer && (
              <>
                <div className="gm-form-field gm-form-wide">
                  <label htmlFor="trainer-account-search">
                    Tìm tài khoản PT
                  </label>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      id="trainer-account-search"
                      maxLength={120}
                      placeholder="Nhập tên hoặc số điện thoại"
                      value={q}
                      onChange={(e) => setQ(e.target.value)}
                    />
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setSearch(q);
                        setAccountId("");
                        setAccountPage(1);
                        setAccountRevision((value) => value + 1);
                      }}
                    >
                      Tìm
                    </button>
                  </div>
                </div>
                {accountLoading && (
                  <p
                    role="status"
                    className="gm-form-wide"
                    style={{ margin: 0, fontSize: 12 }}
                  >
                    Đang tải tài khoản…
                  </p>
                )}
                {accountError && (
                  <div
                    role="alert"
                    className="gm-form-wide gm-form-alert"
                    style={{ margin: 0 }}
                  >
                    {accountError}{" "}
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setAccountRevision((value) => value + 1)}
                    >
                      Tải lại
                    </button>
                  </div>
                )}
                {!accountLoading && !accountError && (
                  <>
                    <div className="gm-form-field gm-form-wide">
                      <label htmlFor="trainer-account">Tài khoản PT *</label>
                      <select
                        id="trainer-account"
                        value={accountId}
                        required
                        onChange={(e) => setAccountId(e.target.value)}
                      >
                        <option value="">Chọn tài khoản</option>
                        {accounts?.items.map((account) => (
                          <option
                            key={account.id}
                            value={account.id}
                            disabled={usedAccounts.includes(account.id)}
                          >
                            {account.fullName} — {localPhone(account.phone)}
                            {usedAccounts.includes(account.id)
                              ? " (đã có hồ sơ)"
                              : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                    {/* Trạng thái rỗng phải nói rõ, không để ô chọn trống không giải thích. */}
                    {accounts?.items.length === 0 && (
                      <p
                        className="gm-form-wide gm-form-note"
                        style={{ margin: 0 }}
                      >
                        Không có tài khoản PT đang hoạt động phù hợp.
                      </p>
                    )}
                    {(accounts?.totalPages ?? 0) > 1 && (
                      <div className="gm-form-wide gm-form-inline-pager">
                        <span>
                          Trang {accountPage} / {accounts?.totalPages ?? 0}
                        </span>
                        <div className="gm-row-actions">
                          <button
                            type="button"
                            className="secondary"
                            disabled={accountPage <= 1}
                            onClick={() => {
                              setAccountId("");
                              setAccountPage((value) => value - 1);
                            }}
                          >
                            Trước
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            disabled={
                              !accounts || accountPage >= accounts.totalPages
                            }
                            onClick={() => {
                              setAccountId("");
                              setAccountPage((value) => value + 1);
                            }}
                          >
                            Sau
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
            <div className="gm-form-field gm-form-wide">
              <label htmlFor="trainer-status">Trạng thái PT</label>
              <select
                id="trainer-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as TrainerStatus)}
              >
                <option value="ACTIVE">Hoạt động</option>
                <option value="INACTIVE">Ngừng hoạt động</option>
              </select>
            </div>
            <div className="gm-form-field gm-form-wide">
              <label htmlFor="trainer-specialty">Chuyên môn *</label>
              <textarea
                id="trainer-specialty"
                required
                maxLength={255}
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
              />
            </div>
          </div>
          {status === "INACTIVE" && (
            <p className="gm-form-note" style={{ margin: 0 }}>
              PT ngừng hoạt động sẽ không nhận lịch mới; chỉ lưu khi không còn
              lịch đang chặn.
            </p>
          )}
        </fieldset>
        {error && (
          <div className="gm-form-alert" role="alert">
            <p>{error.message}</p>
            {error.requestId && <small>Mã tra cứu: {error.requestId}</small>}
            {error.details
              ?.filter(
                (detail) =>
                  !["blockersUrl", "managementUrl"].includes(detail.field),
              )
              .map((detail) => (
                <p key={detail.field}>
                  {detail.field === "counts.BOOKING"
                    ? `${blockerNames.BOOKING}: `
                    : detail.field === "counts.SHIFT"
                      ? `${blockerNames.SHIFT}: `
                      : detail.field === "counts.PUBLIC_SESSION"
                        ? `${blockerNames.PUBLIC_SESSION}: `
                        : ""}
                  {detail.message}
                </p>
              ))}
          </div>
        )}
        {error?.code === "VERSION_CONFLICT" && (
          <p className="gm-form-note" style={{ marginTop: 12 }}>
            Bản nhập được giữ lại. Tải lại hồ sơ sẽ thay bản nhập bằng dữ liệu
            mới.
          </p>
        )}
        {unknown && (
          <p className="gm-form-alert">
            Chưa xác định kết quả. Giữ nguyên yêu cầu để tra cứu hoặc gửi lại
            cùng khóa.
          </p>
        )}
        <div className="jk-dialog-actions">
          <button
            type="button"
            className="secondary"
            disabled={pending || unknown}
            onClick={onClose}
          >
            Quay lại
          </button>
          {trainer && (
            <button
              type="button"
              className="secondary"
              onClick={() => setShowBlockers((value) => !value)}
            >
              {showBlockers ? "Ẩn trở ngại" : "Xem trở ngại"}
            </button>
          )}
          {trainer && !unknown && (
            <button
              type="button"
              className="secondary"
              disabled={pending}
              onClick={() => void reload()}
            >
              Tải lại
            </button>
          )}
          {unknown && (
            <>
              <button
                type="button"
                className="secondary"
                disabled={pending}
                onClick={() => void lookup()}
              >
                Tra cứu
              </button>
              <button
                type="button"
                className="gm-primary"
                disabled={pending}
                onClick={() => command.current && void send(command.current)}
              >
                Gửi lại
              </button>
            </>
          )}
          <button
            disabled={
              pending ||
              unknown ||
              error?.code === "VERSION_CONFLICT" ||
              (!trainer && accountLoading)
            }
            type="submit"
          >
            {pending ? "Đang xử lý…" : "Lưu hồ sơ PT"}
          </button>
        </div>
      </form>
      {trainer && showBlockers && <TrainerBlockers trainerId={trainer.id} />}
    </section>
  );
}
