// Tầng giao diện: nhân viên nâng cấp gói cho hội viên tại quầy.
import { formatDay } from '../../utils/day';
import { useEffect, useRef, useState } from 'react';
import { OperationsRecordLink } from '../auth/OperationsRecordLink';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { Icon } from '../../components/Icon';
import { formatVnd } from '../../utils/money';
import { ApiError, apiClient } from '../../api/client';
import type { MemberMembership } from '../members/members.api';
import { salesApi, type SaleDetail } from './sales.api';
import { upgradesApi, type UpgradeInput, type UpgradePreview, type UpgradeQuote, type UpgradeTargets } from './upgrades.api';

interface Command {
  key: string;
  input: UpgradeInput;
}
const failureOf = (error: unknown) =>
  error instanceof ApiError ? error : new ApiError("Không thể xử lý nâng cấp.");
const guidance: Record<string, string> = {
  SOURCE_CHANGED: "Kỳ nguồn đã thay đổi. Tải lại và xem trước để xác nhận mới.",
  SOURCE_NOT_CURRENT:
    "Kỳ nguồn không còn hiện hành. Tải lại lịch sử và tự chọn lại kỳ.",
  FUTURE_PERIOD_EXISTS:
    "Đã có kỳ tương lai cùng loại. Không thể nâng cấp làm đứt chuỗi kỳ đã mua.",
  PLAN_CHANGED:
    "Gói đích đã thay đổi. Tải lại và xem trước giá mới trước khi xác nhận.",
  POLICY_CHANGED:
    "Chính sách đã thay đổi. Tải lại và xem trước trước khi xác nhận.",
  QUOTE_EXPIRED:
    "Đề nghị đã hết hạn. Hủy giao dịch PENDING với lý do rồi báo giá mới; không sửa hoặc thu thêm vào đề nghị cũ.",
  QUOTA_INSUFFICIENT: "Quota đích không đủ số buổi đã dùng và đang đặt.",
  BOOKING_CONFLICT:
    "Có buổi BOOKED đang bắt đầu hoặc không nằm trong kỳ đích. Không tự chuyển giờ hoặc hủy buổi.",
  PENDING_SALE_EXISTS:
    "Đã có giao dịch chờ cùng loại. Xử lý giao dịch chờ trước khi tạo đề nghị mới.",
};
// Đọc lại lệnh nâng cấp chưa rõ kết quả đã lưu trong trình duyệt, đúng hội viên này mới dùng.
function restore(storageKey: string, memberId: string): Command | null {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(storageKey) ?? "null",
    ) as Command | null;
    if (
      value &&
      /^[0-9a-f-]{36}$/i.test(value.key) &&
      value.input?.memberId === memberId &&
      /^[0-9a-f]{24}$/i.test(value.input.sourceMembershipId) &&
      /^[0-9a-f]{24}$/i.test(value.input.targetPlanId) &&
      [
        value.input.sourceVersion,
        value.input.targetPlanVersion,
        value.input.policyVersion,
      ].every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      return value;
  } catch {
    /* Keep the in-memory command if browser storage is unavailable. */
  }
  return null;
}
// Bảng cách tính tiền nâng cấp để giải thích cho khách.
function QuoteDetails({ quote }: { quote: UpgradeQuote }) {
  return (
    <dl className="gm-facts">
      <div>
        <dt>Giá niêm yết đích</dt>
        <dd>{formatVnd(quote.targetListPrice)}</dd>
      </div>
      {/* US-16 mục UI: hiện đủ khấu trừ tính được, khấu trừ áp dụng và phần dư không hoàn (không thành số dư/ví). */}
      <div>
        <dt>Khấu trừ tính được</dt>
        <dd>{formatVnd(quote.rawCredit)}</dd>
      </div>
      <div>
        <dt>Giá trị khấu trừ</dt>
        <dd>{formatVnd(quote.appliedCredit)}</dd>
      </div>
      {quote.excessCredit !== "0" && (
        <div>
          <dt>Phần dư không hoàn</dt>
          <dd>{formatVnd(quote.excessCredit)}</dd>
        </div>
      )}
      <div>
        <dt>Số tiền phải thu</dt>
        <dd>{formatVnd(quote.amountDue)}</dd>
      </div>
      <div>
        <dt>Ngày còn lại</dt>
        <dd>
          {quote.remainingDays} / {quote.totalDays} ngày
        </dd>
      </div>
      <div>
        <dt>Buổi đã dùng / giữ</dt>
        <dd>
          {quote.quotaSummary.used} / {quote.quotaSummary.reserved} (quota đích{" "}
          {quote.quotaSummary.targetSessions})
        </dd>
      </div>
      <div>
        <dt>Hạn báo giá (VN)</dt>
        <dd>
          {new Date(quote.quoteExpiresAt).toLocaleString("vi-VN", {
            timeZone: "Asia/Ho_Chi_Minh",
          })}
        </dd>
      </div>
    </dl>
  );
}
// Khung nâng cấp gói tại quầy: chọn gói đích, xem báo giá, xác nhận rồi thu tiền.
export function ServiceUpgradePanel({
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
  const storageKey = `service-upgrade:${apiClient.getSnapshot().user?.id ?? "session"}:${memberId}`;
  const [command, setCommand] = useState<Command | null>(() =>
    restore(storageKey, memberId),
  );
  const [targets, setTargets] = useState<UpgradeTargets | null>(null);
  const [targetId, setTargetId] = useState("");
  const [preview, setPreview] = useState<UpgradePreview | null>(null);
  const [result, setResult] = useState<SaleDetail | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false),
    [stale, setStale] = useState(false),
    [reload, setReload] = useState(0);
  const [storageWarning, setStorageWarning] = useState(false),
    [now, setNow] = useState(Date.now);
  const alive = useRef(true),
    sending = useRef(false);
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
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!source || command) return;
    let active = true;
    setBusy(true);
    setTargets(null);
    setTargetId("");
    setPreview(null);
    setResult(null);
    setError(null);
    setStale(false);
    void upgradesApi
      .targets(memberId, source.membershipId)
      .then((value) => {
        if (active) setTargets(value);
      })
      .catch((cause) => {
        if (active) setError(failureOf(cause));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
    // Resolving an uncertain command does not auto-reload or erase its committed result.
  }, [source?.membershipId, reload]);
  const target = targets?.items.find((item) => item.planId === targetId);
  const expired = !!preview && now >= Date.parse(preview.quoteExpiresAt);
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
    } catch (cause) {
      if (alive.current) setError(failureOf(cause));
    } finally {
      sending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function accepted(value: SaleDetail) {
    keep(null);
    if (alive.current) {
      setResult(value);
      setPreview(null);
      onRefresh();
    }
  }
  async function review() {
    if (!targets || !target || !source || command || stale) return;
    await run(async () => {
      setPreview(null);
      try {
        const value = await upgradesApi.preview({
          memberId,
          sourceMembershipId: targets.source.membershipId,
          sourceVersion: targets.source.version,
          targetPlanId: target.planId,
          targetPlanVersion: target.planVersion,
          policyVersion: target.policyVersion,
        });
        if (alive.current) {
          setNow(Date.now());
          setPreview(value);
        }
      } catch (cause) {
        if (alive.current && failureOf(cause).status === 409) setStale(true);
        throw cause;
      }
    });
  }
  async function send(next: Command) {
    if (sending.current) return;
    keep(next);
    await run(async () => {
      try {
        accepted(await upgradesApi.create(next.input, next.key));
      } catch (cause) {
        const issue = failureOf(cause);
        if (
          [400, 404].includes(issue.status ?? 0) ||
          (issue.status === 409 && issue.code !== "IDEMPOTENCY_CONFLICT")
        ) {
          keep(null);
          if (alive.current) {
            setPreview(null);
            setStale(true);
          }
        }
        throw cause;
      }
    });
  }
  async function lookup() {
    if (!command) return;
    await run(async () => {
      try {
        accepted((await upgradesApi.operation(command.key)).responseBody);
      } catch (cause) {
        if (failureOf(cause).status === 404)
          throw new ApiError(
            "Chưa thấy kết quả; yêu cầu có thể vẫn đang xử lý. Giữ nguyên khóa, không chuyển gói lần nữa.",
          );
        throw cause;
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
      title="Nâng cấp gói"
      busy={busy || !!command}
      onClose={handleClose}
    >
      <section aria-label="Nâng cấp kỳ gói" aria-busy={busy}>
        {busy && (
          <p role="status" className="gm-form-note">
            Đang xử lý nâng cấp…
          </p>
        )}
        {error && (
          <div role="alert" className="gm-form-alert">
            <p>{guidance[error.code ?? ""] ?? error.message}</p>
            {error.requestId && <small>Mã tra cứu: {error.requestId}</small>}
          </div>
        )}
        {storageWarning && (
          <p role="alert" className="gm-form-alert">
            Không lưu được khóa khôi phục. Giữ cửa sổ này mở đến khi xác định
            kết quả.
          </p>
        )}
        {command && (
          <div className="gm-form-alert">
            <p>Chưa xác định kết quả. Giữ nguyên yêu cầu và khóa nâng cấp.</p>
            <div className="jk-dialog-actions">
              <button
                className="secondary"
                disabled={busy}
                type="button"
                onClick={() => void lookup()}
              >
                Tra cứu kết quả
              </button>
              <button
                className="gm-primary"
                disabled={busy}
                type="button"
                onClick={() => void send(command)}
              >
                Gửi lại cùng yêu cầu
              </button>
            </div>
          </div>
        )}
        {!command && !result && (
          <>
            {targets && (
              <>
                <div className="gm-form-meta">
                  <dl className="gm-facts">
                    <div>
                      <dt>Gói hiện tại</dt>
                      <dd>{targets.source.planName}</dd>
                    </div>
                    <div>
                      <dt>Kỳ hiện tại</dt>
                      <dd>
                        {formatDay(targets.source.startDate)} →{" "}
                        {formatDay(targets.source.endDate)}
                      </dd>
                    </div>
                    <div className="gm-facts-wide">
                      <dt>Buổi sử dụng</dt>
                      <dd>
                        {targets.source.sessionsUsed} /{" "}
                        {targets.source.sessionsQuota} buổi
                      </dd>
                    </div>
                    {/* US-16 mục UI: so sánh quyền lợi gói cũ với gói đích. */}
                    <div className="gm-facts-wide">
                      <dt>Quyền lợi hiện tại</dt>
                      <dd>{targets.source.benefits}</dd>
                    </div>
                  </dl>
                </div>
                {!targets.items.length ? (
                  <p className="gm-form-note">
                    Không có chính sách nâng cấp phù hợp cho gói này.
                  </p>
                ) : (
                  <div className="gm-form-field">
                    <label htmlFor="upgrade-target">
                      Gói nâng cấp theo chính sách *
                    </label>
                    <select
                      id="upgrade-target"
                      disabled={busy || stale}
                      value={targetId}
                      onChange={(event) => {
                        setTargetId(event.target.value);
                        setPreview(null);
                      }}
                    >
                      <option value="">Chọn gói đích</option>
                      {targets.items.map((item) => (
                        <option key={item.planId} value={item.planId}>
                          {item.name} · {formatVnd(item.price)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {target && !preview && (
                  <p
                    className="gm-form-note"
                    style={{ marginTop: 10, marginBottom: 0 }}
                  >
                    Gói đích: <strong>{formatVnd(target.price)}</strong> ·{" "}
                    {target.durationDays} ngày
                    {target.sessions ? ` · ${target.sessions} buổi` : ""}
                  </p>
                )}
              </>
            )}
            {preview && (
              <div
                className="gm-form-meta"
                style={{ marginTop: 12, marginBottom: 0 }}
              >
                <QuoteDetails quote={preview} />
                <p
                  className="gm-form-note"
                  style={{ marginTop: 10, marginBottom: 0 }}
                >
                  Chờ thu không đổi gói cũ. Khi hoàn tất thu, gói cũ được thay
                  thế và giữ lịch sử.
                </p>
                {preview.blockingCode && (
                  <p role="alert" className="gm-form-alert">
                    {guidance[preview.blockingCode] ?? preview.blockingCode}
                  </p>
                )}
                {expired && (
                  <p role="alert" className="gm-form-alert">
                    Báo giá đã hết hạn. Tải lại và xem báo giá mới.
                  </p>
                )}
                {preview.amountDue === "0" && (
                  <p
                    className="gm-form-note"
                    style={{ marginTop: 8, marginBottom: 0 }}
                  >
                    Không phải thu thêm: phát hành chứng từ 0 đồng và chuyển gói
                    ngay.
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
                title="Tải lại nguồn và chính sách"
                disabled={busy}
                onClick={() => {
                  setPreview(null);
                  setReload((n) => n + 1);
                  onRefresh();
                }}
              >
                <Icon name="retry" label="Tải lại nguồn và chính sách" />
              </button>
              {!preview && (
                <button
                  type="button"
                  className="gm-primary"
                  disabled={busy || stale || !target}
                  onClick={() => void review()}
                >
                  Xem báo giá
                </button>
              )}
              {preview && (
                <button
                  type="button"
                  className="gm-primary"
                  disabled={busy || stale || !preview.canProceed || expired}
                  onClick={() => {
                    if (
                      !sending.current &&
                      Date.now() < Date.parse(preview.quoteExpiresAt)
                    )
                      void send({
                        key: crypto.randomUUID(),
                        input: {
                          memberId,
                          sourceMembershipId: preview.sourceMembershipId,
                          sourceVersion: preview.sourceVersion,
                          targetPlanId: preview.targetPlanId,
                          targetPlanVersion: preview.targetPlanVersion,
                          policyVersion: preview.policyVersion,
                        },
                      });
                  }}
                >
                  Lập giao dịch nâng cấp
                </button>
              )}
            </div>
          </>
        )}
        {result && (
          <>
            <div className="gm-form-meta" style={{ marginBottom: 0 }}>
              <dl
                className="gm-facts"
                style={{ marginBottom: result.quote ? 12 : 0 }}
              >
                <div>
                  <dt>Mã giao dịch</dt>
                  <dd>{result.transactionCode}</dd>
                </div>
                <div>
                  <dt>Kỳ mới</dt>
                  <dd>
                    {formatDay(result.startDate)} → {formatDay(result.endDate)}
                  </dd>
                </div>
              </dl>
              {result.quote && <QuoteDetails quote={result.quote} />}
            </div>
            {result.transactionStatus === "PENDING" && (
              <>
                <p
                  className="gm-form-note"
                  style={{ marginTop: 12, marginBottom: 0 }}
                >
                  Đề nghị chờ thu — gói nguồn và lịch PT chưa chuyển.
                </p>
                {result.quote &&
                  now >= Date.parse(result.quote.quoteExpiresAt) && (
                    <p role="alert" className="gm-form-alert">
                      {guidance.QUOTE_EXPIRED}
                    </p>
                  )}
              </>
            )}
            {result.transactionStatus === "SETTLED" && (
              <p
                className="gm-form-note"
                style={{ marginTop: 12, marginBottom: 0 }}
              >
                Đã chuyển sang gói mới ({result.membershipId}). Buổi đã dùng
                mang sang: {result.carriedSessionsUsed ?? 0}.
              </p>
            )}
            {result.transactionStatus === "CANCELLED" && (
              <p className="gm-form-alert">
                Đề nghị đã hủy; gói nguồn giữ nguyên.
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
                title="Tải kết quả chuyển gói"
                disabled={busy || !!command}
                onClick={() =>
                  void run(async () =>
                    accepted(await salesApi.detail(result.saleId)),
                  )
                }
              >
                <Icon name="retry" label="Tải kết quả chuyển gói" />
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
