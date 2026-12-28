// Tầng giao diện: nhân viên gia hạn gói cho hội viên tại quầy.
import { formatDay } from '../../utils/day';
import { kindLabel } from '../../utils/labels';
import { useEffect, useRef, useState } from 'react';
import { OperationsRecordLink } from '../auth/OperationsRecordLink';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { Icon } from '../../components/Icon';
import { formatVnd } from '../../utils/money';
import { apiClient, ApiError } from '../../api/client';
import type { MemberMembership } from '../members/members.api';
import { renewalsApi, type RenewalInput, type RenewalPreview } from './renewals.api';
import { salesApi, type SaleDetail, type SalePlan } from './sales.api';

interface Command {
  key: string;
  input: RenewalInput;
}
const problemOf = (failure: unknown) =>
  failure instanceof ApiError
    ? failure
    : new ApiError("Không thể xử lý gia hạn.");
const messages: Record<string, string> = {
  SOURCE_NOT_LATEST:
    "Kỳ nguồn không còn mới nhất. Tải lại lịch sử và tự chọn lại kỳ, sau đó xem trước và xác nhận.",
  SOURCE_NOT_ELIGIBLE:
    "Kỳ nguồn không đủ điều kiện gia hạn. Tải lại lịch sử và xác nhận lại lựa chọn.",
  PLAN_CHANGED:
    "Điều khoản gói đã đổi. Tải lại điều khoản và xem trước lần nữa.",
  PLAN_NOT_AVAILABLE: "Gói nguồn ngừng bán hoặc không còn phù hợp để gia hạn.",
  PENDING_SALE_EXISTS:
    "Đã có giao dịch chờ cùng loại. Mở giao dịch chờ ở mục đăng ký gói để xử lý.",
};
// Đọc lại lệnh gia hạn chưa rõ kết quả đã lưu trong trình duyệt, đúng hội viên này mới dùng.
function recover(key: string, memberId: string): Command | null {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(key) ?? "null",
    ) as Command | null;
    if (
      value &&
      /^[0-9a-f-]{36}$/i.test(value.key) &&
      value.input?.memberId === memberId &&
      /^[0-9a-f]{24}$/i.test(value.input.previousSaleId) &&
      Number.isSafeInteger(value.input.planVersion) &&
      value.input.planVersion >= 0
    )
      return value;
  } catch {
    /* Retain the in-memory command when storage is unavailable. */
  }
  return null;
}

// Khung gia hạn gói tại quầy: xem trước, xác nhận rồi thu tiền.
export function ServiceRenewalPanel({
  memberId,
  source,
  onLockedChange,
  onRefresh,
  onClose,
}: {
  memberId: string;
  source: MemberMembership | null;
  onLockedChange: (locked: boolean) => void;
  onRefresh: () => void;
  onClose?: () => void;
}) {
  const storageKey = `service-renewal:${apiClient.getSnapshot().user?.id ?? "session"}:${memberId}`;
  const [command, setCommand] = useState<Command | null>(() =>
    recover(storageKey, memberId),
  );
  const [plan, setPlan] = useState<SalePlan | null>(null);
  const [preview, setPreview] = useState<RenewalPreview | null>(null);
  const [result, setResult] = useState<SaleDetail | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [stale, setStale] = useState(false);
  const [storageWarning, setStorageWarning] = useState(false);
  const sending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    onLockedChange(busy || !!command);
  }, [busy, command, onLockedChange]);
  useEffect(() => {
    if (!source || command) return;
    let active = true;
    setPlan(null);
    setPreview(null);
    setResult(null);
    setError(null);
    setStale(false);
    setBusy(true);
    void Promise.all([salesApi.detail(source.saleId), salesApi.catalog()])
      .then(([sale, catalog]) => {
        if (!active) return;
        const current = catalog.items.find(
          (item) => item.id === sale.planId && item.kind === source.kind,
        );
        if (!current)
          throw new ApiError(
            messages.PLAN_NOT_AVAILABLE,
            409,
            undefined,
            undefined,
            undefined,
            "PLAN_NOT_AVAILABLE",
          );
        setPlan(current);
      })
      .catch((failure) => {
        if (active) setError(problemOf(failure));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
    // Clearing an uncertain command must not erase its committed result or start another request.
  }, [source?.saleId, reload]);

  function keep(value: Command | null) {
    setCommand(value);
    try {
      if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
      else sessionStorage.removeItem(storageKey);
    } catch {
      setStorageWarning(true);
    }
  }
  async function run(work: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (failure) {
      if (alive.current) setError(problemOf(failure));
    } finally {
      sending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function review() {
    if (!source || !plan || command || stale) return;
    await run(async () => {
      setPreview(null);
      try {
        const next = await renewalsApi.preview({
          memberId,
          previousSaleId: source.saleId,
          planVersion: plan.planVersion,
        });
        if (alive.current) setPreview(next);
      } catch (failure) {
        if (alive.current && problemOf(failure).status === 409) setStale(true);
        throw failure;
      }
    });
  }
  function accepted(value: SaleDetail) {
    keep(null);
    if (alive.current) {
      setResult(value);
      setPreview(null);
      onRefresh();
    }
  }
  async function send(next: Command) {
    if (sending.current) return;
    keep(next);
    await run(async () => {
      try {
        accepted(await renewalsApi.create(next.input, next.key));
      } catch (failure) {
        const problem = problemOf(failure);
        // 401/403/conflict or transport/server failures may obscure a committed command: preserve its key.
        if (
          problem.status === 400 ||
          problem.status === 404 ||
          (problem.status === 409 && problem.code !== "IDEMPOTENCY_CONFLICT")
        ) {
          keep(null);
          if (alive.current) {
            setPreview(null);
            setStale(true);
          }
        }
        throw failure;
      }
    });
  }
  async function lookup() {
    if (!command) return;
    await run(async () => {
      try {
        accepted((await renewalsApi.operation(command.key)).responseBody);
      } catch (failure) {
        if (problemOf(failure).status === 404)
          throw new ApiError(
            "Chưa thấy kết quả; yêu cầu có thể vẫn đang xử lý. Giữ nguyên khóa, chỉ gửi lại cùng yêu cầu.",
          );
        throw failure;
      }
    });
  }
  async function refreshResult() {
    if (!result || command) return;
    await run(async () => {
      const next = await salesApi.detail(result.saleId);
      if (alive.current) {
        setResult(next);
        onRefresh();
      }
    });
  }

  if (!source && !command && !result) return null;
  function handleClose() {
    if (busy || command) return;
    setResult(null);
    setPreview(null);
    setError(null);
    onClose?.();
  }
  return (
    <WorkspaceDialog
      title="Gia hạn gói"
      busy={busy || !!command}
      onClose={handleClose}
    >
      <section aria-label="Gia hạn kỳ gói" aria-busy={busy}>
        {source && (
          <div className="gm-form-meta">
            <dl className="gm-facts">
              <div>
                <dt>Gói nguồn</dt>
                <dd>
                  {source.planName} ({kindLabel(source.kind)})
                </dd>
              </div>
              <div>
                <dt>Hết hạn</dt>
                <dd>{formatDay(source.endDate)}</dd>
              </div>
              {plan && (
                <>
                  <div>
                    <dt>Giá kỳ mới</dt>
                    <dd>{formatVnd(plan.price)}</dd>
                  </div>
                  <div>
                    <dt>Thời hạn / Số buổi</dt>
                    <dd>
                      {plan.durationDays} ngày
                      {plan.sessions ? ` · ${plan.sessions} buổi` : ""}
                    </dd>
                  </div>
                </>
              )}
            </dl>
          </div>
        )}
        {busy && (
          <p role="status" className="gm-form-note">
            Đang xử lý gia hạn…
          </p>
        )}
        {error && (
          <div role="alert" className="gm-form-alert">
            <p>{messages[error.code ?? ""] ?? error.message}</p>
            {error.requestId && <small>Mã tra cứu: {error.requestId}</small>}
          </div>
        )}
        {storageWarning && (
          <p role="alert" className="gm-form-alert">
            Trình duyệt không lưu được khóa khôi phục. Giữ cửa sổ này mở đến khi
            xác định kết quả.
          </p>
        )}
        {command && (
          <div className="gm-form-alert">
            <p>
              Chưa xác định kết quả gia hạn. Không tạo yêu cầu hoặc khóa mới.
            </p>
            <div className="jk-dialog-actions">
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => void lookup()}
              >
                Tra cứu kết quả
              </button>
              <button
                type="button"
                className="gm-primary"
                disabled={busy}
                onClick={() => void send(command)}
              >
                Gửi lại cùng yêu cầu
              </button>
            </div>
          </div>
        )}
        {!command && !result && (
          <>
            {preview && (
              <div className="gm-form-meta" style={{ marginBottom: 0 }}>
                <dl className="gm-facts">
                  <div>
                    <dt>Ngày hết nguồn</dt>
                    <dd>{formatDay(preview.sourceEndDate)}</dd>
                  </div>
                  <div>
                    <dt>Cần thu</dt>
                    <dd>{formatVnd(preview.amountDue)}</dd>
                  </div>
                  <div className="gm-facts-wide">
                    <dt>Kỳ dự kiến</dt>
                    <dd>
                      {formatDay(preview.expectedStartDate)} →{" "}
                      {formatDay(preview.expectedEndDate)}
                    </dd>
                  </div>
                </dl>
                <p
                  className="gm-form-note"
                  style={{ marginTop: 10, marginBottom: 0 }}
                >
                  Ngày thực tế được tính lại khi hoàn tất thu; chờ thu không kéo
                  dài quyền kỳ cũ.
                </p>
                {preview.blockingCode && (
                  <p role="alert" className="gm-form-alert">
                    {messages[preview.blockingCode] ?? "Chưa thể gia hạn."}
                  </p>
                )}
                {preview.amountDue === "0" && (
                  <p
                    className="gm-form-note"
                    style={{ marginTop: 8, marginBottom: 0 }}
                  >
                    Nghĩa vụ miễn phí: cấp kỳ mới và chứng từ 0 đồng.
                  </p>
                )}
              </div>
            )}
            <div className="jk-dialog-actions">
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={handleClose}
              >
                Quay lại
              </button>
              <button
                type="button"
                className="secondary"
                title="Tải lại điều khoản"
                disabled={busy}
                onClick={() => {
                  setPreview(null);
                  setReload((value) => value + 1);
                  onRefresh();
                }}
              >
                <Icon name="retry" label="Tải lại điều khoản và lịch sử" />
              </button>
              {!preview && plan && (
                <button
                  type="button"
                  className="gm-primary"
                  disabled={busy || stale}
                  onClick={() => void review()}
                >
                  Xem báo giá
                </button>
              )}
              {preview && (
                <button
                  type="button"
                  className="gm-primary"
                  disabled={busy || !preview.canProceed || stale}
                  onClick={() => {
                    if (!sending.current)
                      void send({
                        key: crypto.randomUUID(),
                        input: {
                          memberId,
                          previousSaleId: preview.previousSaleId,
                          planVersion: preview.planVersion,
                        },
                      });
                  }}
                >
                  Lập giao dịch gia hạn
                </button>
              )}
            </div>
          </>
        )}
        {result && (
          <>
            <div className="gm-form-meta" style={{ marginBottom: 0 }}>
              <dl className="gm-facts">
                <div>
                  <dt>Mã giao dịch</dt>
                  <dd>{result.transactionCode}</dd>
                </div>
                <div>
                  <dt>Số tiền</dt>
                  <dd>{formatVnd(result.amountDue)}</dd>
                </div>
                <div>
                  <dt>Gói gia hạn</dt>
                  <dd>{result.planName}</dd>
                </div>
                <div>
                  <dt>Kỳ dự kiến / thực tế</dt>
                  <dd>
                    {formatDay(result.startDate)} → {formatDay(result.endDate)}
                  </dd>
                </div>
                {result.invoiceNumber && (
                  <div>
                    <dt>Chứng từ</dt>
                    <dd>{result.invoiceNumber}</dd>
                  </div>
                )}
              </dl>
            </div>
            {result.transactionStatus === "PENDING" && (
              <p
                className="gm-form-note"
                style={{ marginTop: 12, marginBottom: 0 }}
              >
                Gia hạn đang chờ thu — chưa cấp kỳ mới, kỳ cũ giữ nguyên.
              </p>
            )}
            {result.transactionStatus === "SETTLED" && (
              <p
                className="gm-form-note"
                style={{ marginTop: 12, marginBottom: 0 }}
              >
                Đã cấp kỳ gia hạn mới ({result.membershipId}). Kỳ nguồn giữ
                nguyên lịch sử.
              </p>
            )}
            {result.transactionStatus === "CANCELLED" && (
              <p className="gm-form-alert">
                Gia hạn đã hủy; kỳ nguồn giữ nguyên.
              </p>
            )}
            <div className="jk-dialog-actions">
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={handleClose}
              >
                Đóng
              </button>
              <button
                type="button"
                className="secondary"
                title="Tải kết quả sau thanh toán"
                disabled={busy || !!command}
                onClick={() => void refreshResult()}
              >
                <Icon name="retry" label="Tải kết quả sau thanh toán" />
              </button>
              {result.transactionStatus === "PENDING" && (
                <OperationsRecordLink
                  record="transaction"
                  id={result.transactionId}
                  backParams={{ tab: "memberships" }}
                >
                  Đối chiếu thanh toán
                </OperationsRecordLink>
              )}
              {result.transactionStatus === "SETTLED" && (
                <OperationsRecordLink
                  record="invoice"
                  id={result.invoiceId}
                  backParams={{ tab: "memberships" }}
                >
                  Xem chứng từ
                </OperationsRecordLink>
              )}
            </div>
          </>
        )}
      </section>
    </WorkspaceDialog>
  );
}
