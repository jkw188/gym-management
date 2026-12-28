// Tầng giao diện: nhân viên đăng ký gói mới cho hội viên tại quầy.
import { formatDay } from '../../utils/day';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { apiClient, ApiError } from '../../api/client';
import { vietnamDate } from '../shifts/shift-time';
import { salesApi, type PendingSales, type SaleDetail, type SaleInput, type SalePlan, type SalePreview } from './sales.api';
import { Icon } from '../../components/Icon';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { formatVnd } from '../../utils/money';
import { OperationsRecordLink } from '../auth/OperationsRecordLink';

type Command =
  | { type: "create"; key: string; input: SaleInput }
  | {
      type: "cancel";
      key: string;
      saleId: string;
      input: { version: number; reason: string };
    };
const errorOf = (cause: unknown) =>
  cause instanceof ApiError
    ? cause
    : new ApiError("Không thể xử lý đăng ký gói.");
const blockingText: Record<string, string> = {
  CURRENT_SERVICE_EXISTS:
    "Hội viên đã có gói cùng loại còn hạn hoặc chờ hiệu lực.",
  PENDING_SALE_EXISTS:
    "Hội viên có giao dịch chờ cùng loại. Hãy mở và xử lý giao dịch chờ.",
};

// Đọc lại lệnh bán gói chưa rõ kết quả đã lưu trong trình duyệt, đúng hội viên này mới dùng.
function recoverCommand(storageKey: string, memberId: string): Command | null {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(storageKey) ?? "null",
    ) as Command | null;
    if (!value || typeof value.key !== "string" || !value.input) return null;
    if (
      value.type === "create" &&
      value.input.memberId === memberId &&
      typeof value.input.planId === "string" &&
      Number.isSafeInteger(value.input.planVersion) &&
      typeof value.input.startDate === "string"
    )
      return value;
    if (
      value.type === "cancel" &&
      typeof value.saleId === "string" &&
      Number.isSafeInteger(value.input.version) &&
      typeof value.input.reason === "string"
    )
      return value;
  } catch {
    /* Storage unavailable or corrupt: the in-memory key still protects this mounted flow. */
  }
  return null;
}

// Khu đăng ký gói trong trang hội viên, gồm nút mở và phần đăng ký.
export function ServiceSalePanel({
  memberId,
  heading,
  headerClassName = "gm-page-head",
  disabled,
  onUpdated,
}: {
  memberId: string;
  heading?: ReactNode;
  headerClassName?: string;
  disabled?: boolean;
  onUpdated?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <div className={headerClassName}>
        {heading ?? <h3>Đăng ký gói tại quầy</h3>}
        <button
          type="button"
          className="gm-primary"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          disabled={disabled}
        >
          <Icon name="plus" />
          Đăng ký gói
        </button>
      </div>
      {open && (
        <WorkspaceDialog title="Đăng ký gói" onClose={() => setOpen(false)}>
          <SaleWizard
            key={memberId}
            memberId={memberId}
            onUpdated={onUpdated}
            onClose={() => setOpen(false)}
          />
        </WorkspaceDialog>
      )}
    </section>
  );
}

// Các bước đăng ký gói: chọn gói, xem trước, tạo giao dịch, thu tiền.
function SaleWizard({
  memberId,
  onUpdated,
  onClose,
}: {
  memberId: string;
  onUpdated?: () => void;
  onClose?: () => void;
}) {
  const storageKey = `service-sale:${apiClient.getSnapshot().user?.id ?? "session"}:${memberId}`;
  const [plans, setPlans] = useState<SalePlan[]>([]);
  const [pendingSales, setPendingSales] = useState<PendingSales | null>(null);
  const [planId, setPlanId] = useState("");
  const [startDate, setStartDate] = useState(() => vietnamDate(new Date()));
  const [preview, setPreview] = useState<SalePreview | null>(null);
  const [result, setResult] = useState<SaleDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [command, setCommand] = useState<Command | null>(() =>
    recoverCommand(storageKey, memberId),
  );
  const [reason, setReason] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const sending = useRef(false);
  const mounted = useRef(true);
  const selection = useRef(0);
  const plan = plans.find((item) => item.id === planId);

  function keepCommand(value: Command | null) {
    setCommand(value);
    try {
      if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
      else sessionStorage.removeItem(storageKey);
    } catch {
      /* Browsers may disable storage; retain the command in memory. */
    }
  }

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [memberId]);

  async function run(work: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      if (mounted.current) setError(errorOf(cause));
    } finally {
      sending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function load() {
    await run(async () => {
      const results = await Promise.all([
        salesApi.catalog(),
        salesApi.pending(memberId, pendingSales?.page ?? 1),
      ]);
      if (mounted.current) {
        setPlans(results[0].items);
        setPendingSales(results[1]);
        setPreview(null);
      }
    });
  }
  function changeSelection() {
    selection.current++;
    setPreview(null);
    setError(null);
  }
  async function previewSale() {
    if (!plan || command) return;
    const round = selection.current;
    await run(async () => {
      const response = await salesApi.preview({
        memberId,
        planId: plan.id,
        planVersion: plan.planVersion,
        startDate,
      });
      if (mounted.current && round === selection.current) {
        setPreview(response);
        setResult(null);
      }
    });
  }
  async function send(next: Command) {
    // Keep the immutable input AND key until the server returns a definitive outcome.
    keepCommand(next);
    await run(async () => {
      try {
        if (next.type === "create") {
          const response = await salesApi.create(next.input, next.key);
          if (mounted.current) {
            setResult(response);
            setPreview(null);
          }
        } else {
          await salesApi.cancel(next.saleId, next.input, next.key);
          // The command is committed even if the following read fails.
          if (mounted.current) {
            setResult((current) =>
              current && current.saleId === next.saleId
                ? {
                    ...current,
                    transactionStatus: "CANCELLED",
                    cancelReason: next.input.reason,
                  }
                : current,
            );
            setConfirmCancel(false);
            setReason("");
          }
        }
        keepCommand(null);
      } catch (cause) {
        const problem = errorOf(cause);
        if (problem.status !== undefined && problem.status < 500) {
          keepCommand(null);
          if (mounted.current) {
            setPreview(null);
            setConfirmCancel(false);
          }
        }
        throw problem;
      }
      if (mounted.current) onUpdated?.();
      const list = await salesApi.pending(memberId, pendingSales?.page ?? 1);
      if (mounted.current) setPendingSales(list);
    });
  }
  async function openSale(id: string) {
    if (command) return;
    await run(async () => {
      const response = await salesApi.detail(id);
      if (mounted.current) {
        setResult(response);
        setPreview(null);
        setConfirmCancel(false);
        setReason("");
      }
    });
  }
  async function changePendingPage(page: number) {
    await run(async () => {
      const list = await salesApi.pending(memberId, page);
      if (mounted.current) setPendingSales(list);
    });
  }

  return (
    <div aria-busy={busy}>
      {busy && <p role="status">Đang xử lý đăng ký gói…</p>}
      {error && (
        <div role="alert">
          <p>{blockingText[error.code ?? ""] ?? error.message}</p>
          {error.requestId && <small>Mã tra cứu: {error.requestId}</small>}
          {error.code === "PLAN_CHANGED" && (
            <p>Điều khoản đã đổi. Tải lại danh mục và xem trước lần nữa.</p>
          )}
          {error.code === "VERSION_CONFLICT" && (
            <p>Giao dịch đã đổi. Tải lại giao dịch trước khi thao tác tiếp.</p>
          )}
        </div>
      )}
      {command && !busy && (
        <div className="gm-form-alert">
          <p>
            Chưa xác định kết quả. Giữ nguyên yêu cầu để tránh tạo giao dịch
            trùng.
          </p>
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="gm-primary"
              onClick={() => void send(command)}
            >
              Kiểm tra / gửi lại cùng yêu cầu
            </button>
          </div>
        </div>
      )}
      <fieldset
        disabled={busy || !!command}
        style={{ margin: 0, padding: 0, border: 0 }}
      >
        <div className="gm-form-grid">
          <div className="gm-form-field gm-form-wide">
            <label htmlFor="sale-plan">Gói đang bán *</label>
            <select
              id="sale-plan"
              value={planId}
              onChange={(event) => {
                changeSelection();
                setPlanId(event.target.value);
              }}
            >
              <option value="">Chọn gói</option>
              {plans.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({item.kind}) · {formatVnd(item.price)}
                </option>
              ))}
            </select>
          </div>
          <div className="gm-form-field gm-form-wide">
            <label htmlFor="sale-start">Ngày bắt đầu (VN) *</label>
            <input
              id="sale-start"
              type="date"
              min={vietnamDate(new Date())}
              value={startDate}
              onChange={(event) => {
                changeSelection();
                setStartDate(event.target.value);
              }}
            />
          </div>
        </div>
        {!plans.length && !busy && (
          <p
            className="gm-form-note"
            style={{ marginTop: 10, marginBottom: 0 }}
          >
            Chưa có gói đang bán.
          </p>
        )}
        {plan && !preview && (
          <div
            className="gm-form-meta"
            style={{ marginTop: 12, marginBottom: 0 }}
          >
            <dl className="gm-facts">
              <div>
                <dt>Giá gói</dt>
                <dd>{formatVnd(plan.price)}</dd>
              </div>
              <div>
                <dt>Thời hạn / Quota</dt>
                <dd>
                  {plan.durationDays} ngày
                  {plan.sessions ? ` · ${plan.sessions} buổi` : ""}
                </dd>
              </div>
              <div className="gm-facts-wide">
                <dt>Quyền lợi</dt>
                <dd>{plan.benefits}</dd>
              </div>
            </dl>
          </div>
        )}
      </fieldset>
      {preview && (
        <div
          className="gm-form-meta"
          style={{ marginTop: 12, marginBottom: 0 }}
        >
          <dl className="gm-facts">
            <div>
              <dt>Kỳ dự kiến</dt>
              <dd>
                {formatDay(preview.requestedStartDate)} →{" "}
                {formatDay(preview.expectedEndDate)}
              </dd>
            </div>
            <div>
              <dt>Số tiền phải thu</dt>
              <dd>{formatVnd(preview.amountDue)}</dd>
            </div>
          </dl>
          {!preview.canProceed && (
            <p role="alert" className="gm-form-alert">
              {blockingText[preview.blockingCode ?? ""] ??
                "Không thể đăng ký gói này."}
            </p>
          )}
          {preview.amountDue === "0" && (
            <p
              className="gm-form-note"
              style={{ marginTop: 8, marginBottom: 0 }}
            >
              Miễn phí 0 đồng: cấp gói và chứng từ ngay.
            </p>
          )}
        </div>
      )}
      <div className="jk-dialog-actions">
        {onClose && (
          <button
            type="button"
            className="secondary"
            disabled={busy || !!command}
            onClick={onClose}
          >
            Quay lại
          </button>
        )}
        <button
          type="button"
          className="secondary"
          title="Tải lại danh mục"
          disabled={busy || !!command}
          onClick={() => void load()}
        >
          <Icon name="retry" label="Tải lại danh mục và giao dịch chờ" />
        </button>
        {!preview && (
          <button
            type="button"
            className="gm-primary"
            disabled={!plan || !startDate || busy || !!command}
            onClick={() => void previewSale()}
          >
            Xem báo giá
          </button>
        )}
        {preview && (
          <button
            type="button"
            className="gm-primary"
            disabled={!preview.canProceed || busy || !!command || !plan}
            onClick={() => {
              if (!plan || sending.current) return;
              void send({
                type: "create",
                key: crypto.randomUUID(),
                input: {
                  memberId,
                  planId: plan.id,
                  planVersion: preview.planVersion,
                  startDate,
                },
              });
            }}
          >
            Lập giao dịch chờ
          </button>
        )}
      </div>
      {result && (
        <section
          aria-label="Kết quả đăng ký"
          className="gm-form-meta"
          style={{ marginTop: 14, marginBottom: 0 }}
        >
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
              <dt>Gói tập</dt>
              <dd>{result.planName}</dd>
            </div>
            <div>
              <dt>Kỳ tập</dt>
              <dd>
                {formatDay(result.startDate)} → {formatDay(result.endDate)}
              </dd>
            </div>
          </dl>
          {result.transactionStatus === "PENDING" && (
            <p
              className="gm-form-note"
              style={{ marginTop: 10, marginBottom: 0 }}
            >
              Chờ thu tiền — chưa cấp gói.
            </p>
          )}
          {result.transactionStatus === "SETTLED" && (
            <p
              className="gm-form-note"
              style={{ marginTop: 10, marginBottom: 0 }}
            >
              Đã hoàn tất. Chứng từ: {result.invoiceNumber ?? result.invoiceId}.
            </p>
          )}
          {result.transactionStatus === "CANCELLED" && (
            <p className="gm-form-alert">
              Đã hủy đăng ký chờ. Lý do: {result.cancelReason}
            </p>
          )}
          <div
            style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}
          >
            {result.transactionStatus === "PENDING" && (
              <>
                <OperationsRecordLink
                  record="transaction"
                  id={result.transactionId}
                >
                  Đối chiếu thanh toán
                </OperationsRecordLink>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || !!command}
                  onClick={() => setConfirmCancel(true)}
                >
                  Hủy đăng ký chờ
                </button>
              </>
            )}
            {result.transactionStatus === "SETTLED" && (
              <OperationsRecordLink record="invoice" id={result.invoiceId}>
                Xem chứng từ
              </OperationsRecordLink>
            )}
            <button
              type="button"
              className="secondary"
              title="Tải lại giao dịch"
              disabled={busy || !!command}
              onClick={() => void openSale(result.saleId)}
            >
              <Icon name="retry" label="Tải lại giao dịch" />
            </button>
          </div>
          {confirmCancel && result.transactionStatus === "PENDING" && (
            <div style={{ marginTop: 12 }}>
              <label htmlFor="sale-cancel-reason">
                Lý do hủy (10–500 ký tự)
              </label>
              <textarea
                id="sale-cancel-reason"
                style={{ width: "100%", marginTop: 4 }}
                disabled={busy || !!command}
                maxLength={500}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
              <div className="jk-dialog-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || !!command}
                  onClick={() => setConfirmCancel(false)}
                >
                  Giữ đăng ký
                </button>
                <button
                  type="button"
                  className="danger"
                  disabled={busy || !!command || reason.trim().length < 10}
                  onClick={() => {
                    if (sending.current) return;
                    void send({
                      type: "cancel",
                      key: crypto.randomUUID(),
                      saleId: result.saleId,
                      input: {
                        version: result.transactionVersion,
                        reason: reason.trim(),
                      },
                    });
                  }}
                >
                  Xác nhận hủy
                </button>
              </div>
            </div>
          )}
        </section>
      )}
      {pendingSales && pendingSales.items.length > 0 && (
        <section style={{ marginTop: 14 }}>
          <strong style={{ fontSize: 13 }}>
            Đăng ký chờ xử lý ({pendingSales.total})
          </strong>
          <ul
            style={{
              listStyle: "none",
              padding: 0,
              margin: "8px 0 0",
              display: "grid",
              gap: 6,
            }}
          >
            {pendingSales.items.map((item) => (
              <li
                key={item.saleId}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: 13,
                }}
              >
                <span>
                  <strong>{item.transactionCode}</strong> ({item.kind})
                </span>
                <button
                  type="button"
                  className="gm-row-link"
                  disabled={busy || !!command}
                  onClick={() => void openSale(item.saleId)}
                >
                  Mở <Icon name="next" />
                </button>
              </li>
            ))}
          </ul>
          {(pendingSales.total > 20 || pendingSales.page > 1) && (
            <div className="gm-pagination" style={{ marginTop: 8 }}>
              <button
                type="button"
                disabled={busy || !!command || pendingSales.page <= 1}
                onClick={() => void changePendingPage(pendingSales.page - 1)}
              >
                <Icon name="prev" label="Trang giao dịch chờ trước" />
              </button>
              <span>
                Trang {pendingSales.page}/
                {Math.max(1, Math.ceil(pendingSales.total / 20))}
              </span>
              <button
                type="button"
                disabled={
                  busy ||
                  !!command ||
                  pendingSales.page * 20 >= pendingSales.total
                }
                onClick={() => void changePendingPage(pendingSales.page + 1)}
              >
                <Icon name="next" label="Trang giao dịch chờ sau" />
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
