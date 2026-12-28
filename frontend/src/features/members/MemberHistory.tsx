// Tầng giao diện: lịch sử gói và giao dịch của hội viên.
import { formatDay } from '../../utils/day';
import { useEffect, useState } from 'react';
import { useViewportList } from '../../components/useViewportList';
import { ApiError } from '../../api/client';
import { membersApi, type MemberMembership, type MemberPage, type MemberTransaction } from './members.api';
import { membershipStateNames, membershipStateTone } from './MemberEntitlements';
import { Icon } from '../../components/Icon';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { StatusChip } from '../../components/StatusChip';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { ServiceRenewalPanel } from '../sales/ServiceRenewalPanel';
import { ServiceUpgradePanel } from '../sales/ServiceUpgradePanel';
import { paymentsApi, type PaymentSettlementResult, type TransactionDetail } from '../payments/payments.api';
import { PaymentReviewForm } from '../payments/PaymentReviewForm';
import { InvoiceDetails, SettlementSummary } from '../payments/InvoiceDetails';
import { buyerLabel, money, paymentError, timestamp } from '../payments/payments-format';
import { formatVnd } from '../../utils/money';

const transactionStatusNames = {
  PENDING: "Chờ thanh toán",
  SETTLED: "Đã thanh toán",
  CANCELLED: "Đã hủy",
};
const transactionStatusTone = {
  PENDING: "warn",
  SETTLED: "good",
  CANCELLED: "bad",
} as const;
const kindLabels: Record<string, string> = {
  GYM: "Gói Gym",
  PT: "Gói PT",
  RETAIL: "Bán lẻ",
};
const methodLabels: Record<string, string> = {
  CASH: "Tiền mặt",
  TRANSFER: "Chuyển khoản",
  VNPAY: "VNPay",
};

type HistoryTab = "memberships" | "transactions";

// Khu lịch sử của hội viên: tab gói và tab giao dịch, kèm gia hạn, nâng cấp.
export function MemberHistory({
  id,
  tab,
  revision = 0,
  onUpdated,
}: {
  id: string;
  tab: HistoryTab | null;
  revision?: number;
  onUpdated?: () => void;
}) {
  const [source, setSource] = useState<MemberMembership | null>(null);
  const [renewalLocked, setRenewalLocked] = useState(false);
  const [upgradeSource, setUpgradeSource] = useState<MemberMembership | null>(
    null,
  );
  const [upgradeLocked, setUpgradeLocked] = useState(false);
  const [selectedTxId, setSelectedTxId] = useState<string | null>(null);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(
    null,
  );
  const [refreshes, setRefreshes] = useState(0);
  function refresh() {
    setRefreshes((value) => value + 1);
    onUpdated?.();
  }
  return (
    <>
      <section
        className="gm-desk-list gm-member-history-panel"
        id="gm-member-panel-memberships"
        role="tabpanel"
        hidden={tab !== "memberships"}
        aria-labelledby="gm-member-tab-memberships"
        tabIndex={0}
      >
        <HistoryPage
          id={id}
          tab="memberships"
          active={tab === "memberships"}
          revision={revision + refreshes}
          onRenew={(value) => {
            setUpgradeSource(null);
            setSource(value);
          }}
          onUpgrade={(value) => {
            setSource(null);
            setUpgradeSource(value);
          }}
          renewalLocked={renewalLocked || upgradeLocked}
        />
        <ServiceRenewalPanel
          key={id}
          memberId={id}
          source={source}
          onLockedChange={setRenewalLocked}
          onRefresh={refresh}
          onClose={() => setSource(null)}
        />
        <ServiceUpgradePanel
          key={id}
          memberId={id}
          source={upgradeSource}
          onLockedChange={setUpgradeLocked}
          onRefresh={refresh}
          onClose={() => setUpgradeSource(null)}
        />
      </section>
      <section
        className="gm-desk-list gm-member-history-panel"
        id="gm-member-panel-transactions"
        role="tabpanel"
        hidden={tab !== "transactions"}
        aria-labelledby="gm-member-tab-transactions"
        tabIndex={0}
      >
        <HistoryPage
          id={id}
          tab="transactions"
          active={tab === "transactions"}
          revision={revision + refreshes}
          onOpenTransaction={(txId) => setSelectedTxId(txId)}
          onOpenInvoice={(invId) => setSelectedInvoiceId(invId)}
        />
        {selectedTxId && (
          <MemberTransactionDialog
            id={selectedTxId}
            onClose={() => setSelectedTxId(null)}
            onSettled={refresh}
            onOpenInvoice={(invId) => {
              setSelectedTxId(null);
              setSelectedInvoiceId(invId);
            }}
          />
        )}
        {selectedInvoiceId && (
          <WorkspaceDialog
            title="Chi tiết chứng từ"
            onClose={() => setSelectedInvoiceId(null)}
          >
            <InvoiceDetails id={selectedInvoiceId} initiallyOpen headless />
            <div className="jk-dialog-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setSelectedInvoiceId(null)}
              >
                Đóng
              </button>
            </div>
          </WorkspaceDialog>
        )}
      </section>
    </>
  );
}

// Hộp chi tiết giao dịch, thu tiền được nếu giao dịch còn chờ.
function MemberTransactionDialog({
  id,
  onClose,
  onSettled,
  onOpenInvoice,
}: {
  id: string;
  onClose: () => void;
  onSettled: () => void;
  onOpenInvoice: (invoiceId: string) => void;
}) {
  const [detail, setDetail] = useState<TransactionDetail | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [settlement, setSettlement] = useState<PaymentSettlementResult | null>(
    null,
  );

  useEffect(() => {
    let active = true;
    setDetail(null);
    setError("");
    paymentsApi.detail(id).then(
      (result) => {
        if (active) setDetail(result);
      },
      (reason) => {
        if (active) setError(paymentError(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [id, retry]);

  const tx = detail?.transaction;
  const latestPayment = detail?.payments[0];
  const canSettle = Boolean(
    tx && tx.status === "PENDING" && tx.amountDue !== "0",
  );

  return (
    <WorkspaceDialog
      wide={reviewOpen || Boolean(settlement)}
      title={tx ? `Chi tiết · ${tx.code}` : "Chi tiết giao dịch"}
      onClose={onClose}
    >
      {error ? (
        <div role="alert" className="gm-form-alert">
          <p>{error}</p>
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => setRetry((value) => value + 1)}
            >
              Tải lại
            </button>
          </div>
        </div>
      ) : !detail || !tx ? (
        <p role="status">Đang tải chi tiết giao dịch…</p>
      ) : (
        <>
          <div className="gm-dialog-split">
            <div className="gm-dialog-col">
              <dl className="gm-facts">
                <div>
                  <dt>Mã giao dịch</dt>
                  <dd>{tx.code}</dd>
                </div>
                <div>
                  <dt>Trạng thái</dt>
                  <dd>
                    <StatusChip tone={transactionStatusTone[tx.status]}>
                      {transactionStatusNames[tx.status]}
                    </StatusChip>
                  </dd>
                </div>
                <div>
                  <dt>Nghiệp vụ</dt>
                  <dd>{kindLabels[tx.kind] ?? tx.kind}</dd>
                </div>
                <div>
                  <dt>Phải thu</dt>
                  <dd>{money(tx.amountDue)}</dd>
                </div>
                <div>
                  <dt>Mã chứng từ</dt>
                  <dd>{detail.invoice?.invoiceNo ?? "Chưa phát hành"}</dd>
                </div>
                <div>
                  <dt>Phương thức</dt>
                  <dd>
                    {latestPayment
                      ? (methodLabels[latestPayment.method] ??
                        latestPayment.method)
                      : "—"}
                  </dd>
                </div>
                {detail.sale && (
                  <div className="gm-facts-wide">
                    <dt>Gói dịch vụ</dt>
                    <dd>
                      {detail.sale.planName} ·{" "}
                      {formatDay(detail.sale.startDate)} –{" "}
                      {formatDay(detail.sale.endDate)}
                      {detail.sale.sessions
                        ? ` (${detail.sale.sessions} buổi)`
                        : ""}
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Tham chiếu</dt>
                  <dd>{latestPayment?.reference || "—"}</dd>
                </div>
                <div>
                  <dt>Giờ đối chiếu</dt>
                  <dd>
                    {latestPayment?.paidAt
                      ? timestamp(latestPayment.paidAt)
                      : "—"}
                  </dd>
                </div>
                {latestPayment?.evidenceNote && (
                  <div className="gm-facts-wide">
                    <dt>Căn cứ</dt>
                    <dd>{latestPayment.evidenceNote}</dd>
                  </div>
                )}
                {detail.invoice && (
                  <div className="gm-facts-wide">
                    <dt>Người mua lúc lập</dt>
                    <dd>{buyerLabel(detail.invoice.buyerSnapshot)}</dd>
                  </div>
                )}
              </dl>
              {!canSettle && tx.amountDue === "0" && (
                <p className="gm-form-note" style={{ marginBottom: 0 }}>
                  Gói 0 đồng không cần thanh toán.
                </p>
              )}
            </div>
            {((reviewOpen && canSettle) || settlement) && (
              <div className="gm-dialog-col">
                {reviewOpen && canSettle && (
                  <div className="gm-form-meta" style={{ marginBottom: 0 }}>
                    <PaymentReviewForm
                      key={`${id}:${retry}`}
                      transaction={tx}
                      onRefresh={() => {
                        setRetry((current) => current + 1);
                        onSettled();
                      }}
                      onSettled={(value) => {
                        setSettlement(value);
                        setReviewOpen(false);
                        setRetry((current) => current + 1);
                        onSettled();
                      }}
                    />
                  </div>
                )}
                {settlement && <SettlementSummary result={settlement} />}
              </div>
            )}
          </div>

          <div className="jk-dialog-actions">
            <button type="button" className="secondary" onClick={onClose}>
              Đóng
            </button>
            {detail.invoice && !settlement && (
              <button
                type="button"
                className="secondary"
                onClick={() => onOpenInvoice(detail.invoice!.id)}
              >
                Xem chứng từ
              </button>
            )}
            {canSettle && !reviewOpen && (
              <button
                type="button"
                className="gm-primary"
                onClick={() => setReviewOpen(true)}
              >
                Đối chiếu khoản thu
              </button>
            )}
          </div>
        </>
      )}
    </WorkspaceDialog>
  );
}

// Một trang danh sách trong lịch sử, theo tab đang chọn.
function HistoryPage({
  id,
  tab,
  active,
  revision,
  onRenew,
  onUpgrade,
  renewalLocked,
  onOpenTransaction,
  onOpenInvoice,
}: {
  id: string;
  tab: HistoryTab;
  active: boolean;
  revision: number;
  onRenew?: (source: MemberMembership) => void;
  onUpgrade?: (source: MemberMembership) => void;
  renewalLocked?: boolean;
  onOpenTransaction?: (transactionId: string) => void;
  onOpenInvoice?: (invoiceId: string) => void;
}) {
  const [page, setPage] = useState(1);
  const { listRef, limit, ready } = useViewportList(() => setPage(1), {
    rowHeight: 56,
    headerHeight: 39,
  });
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<MemberPage<
    MemberMembership | MemberTransaction
  > | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!active || !ready) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const request =
      tab === "memberships" ? membersApi.memberships : membersApi.transactions;
    const call =
      limit === undefined
        ? request(id, page, controller.signal)
        : request(id, page, controller.signal, limit);
    call
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(
            cause instanceof ApiError
              ? cause.message
              : "Không tải được lịch sử.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, tab, page, reload, active, revision, ready, limit]);

  const isMemberships = tab === "memberships";
  const columns = isMemberships ? 5 : 6;

  return (
    <div
      className="gm-viewport-list"
      ref={listRef}
      aria-busy={loading || undefined}
    >
      <div className="gm-member-history-bar">
        <strong>
          {isMemberships ? "Lịch sử gói tập" : "Lịch sử giao dịch"}
        </strong>
        <button
          type="button"
          className="secondary"
          title="Tải lại lịch sử"
          disabled={loading}
          onClick={() => setReload((value) => value + 1)}
        >
          <Icon name="retry" label="Tải lại lịch sử" />
        </button>
      </div>
      {loading && (
        <p className="sr-only" role="status">
          Đang tải lịch sử…
        </p>
      )}
      {error && (
        <div role="alert" className="gm-movement-empty">
          <p>{error}</p>
          <button
            type="button"
            className="secondary"
            onClick={() => setReload((value) => value + 1)}
          >
            Thử lại
          </button>
        </div>
      )}
      {!error && (
        <>
          <div className="puzzler-scroll">
            {!loading && data?.items.length === 0 && (
              <PuzzlerEmpty>
                <p>
                  {isMemberships
                    ? "Chưa có lịch sử gói tập."
                    : "Chưa có giao dịch."}
                </p>
              </PuzzlerEmpty>
            )}
            <table className="puzzler-table puzzler-rows-56">
              <PuzzlerColGroup
                widths={
                  isMemberships
                    ? ["26%", "22%", "17%", "15%", "20%"]
                    : ["19%", "12%", "17%", "15%", "14%", "23%"]
                }
              />
              <thead>
                {isMemberships ? (
                  <tr>
                    <th>Gói tập</th>
                    <th>Kỳ hiệu lực</th>
                    <th>Trạng thái</th>
                    <th>Buổi sử dụng</th>
                    <th>Thao tác</th>
                  </tr>
                ) : (
                  <tr>
                    <th>Mã giao dịch</th>
                    <th>Loại</th>
                    <th>Trạng thái</th>
                    <th>Phải thu</th>
                    <th>Ngày lập</th>
                    <th>Thao tác</th>
                  </tr>
                )}
              </thead>
              <tbody>
                {data?.items.map((item) =>
                  "membershipId" in item ? (
                    <tr key={item.membershipId}>
                      <td>
                        <strong>{item.planName}</strong>
                        <small className="jk-table-date">
                          {kindLabels[item.kind] ?? item.kind}
                        </small>
                      </td>
                      <td>
                        {formatDay(item.startDate)} – {formatDay(item.endDate)}
                      </td>
                      <td>
                        <StatusChip
                          tone={
                            item.storedStatus === "CANCELLED"
                              ? "bad"
                              : item.storedStatus === "SUPERSEDED"
                                ? "neutral"
                                : membershipStateTone[item.timeState]
                          }
                        >
                          {item.storedStatus === "CANCELLED"
                            ? "Đã hủy"
                            : item.storedStatus === "SUPERSEDED"
                              ? "Đã thay thế"
                              : membershipStateNames[item.timeState]}
                        </StatusChip>
                      </td>
                      <td>
                        {item.kind === "PT"
                          ? `${item.sessionsUsed} / ${item.sessionsQuota} buổi`
                          : "—"}
                      </td>
                      <td>
                        {item.storedStatus === "ACTIVE" &&
                        item.transactionStatus === "SETTLED" ? (
                          <div className="gm-row-actions">
                            <button
                              type="button"
                              className="gm-row-link"
                              aria-label={`Gia hạn ${item.planName}`}
                              disabled={renewalLocked}
                              onClick={() => onRenew?.(item)}
                            >
                              Gia hạn <Icon name="next" />
                            </button>
                            {item.timeState === "CURRENT" && (
                              <button
                                type="button"
                                className="gm-row-link"
                                aria-label={`Nâng cấp ${item.planName}`}
                                disabled={renewalLocked}
                                onClick={() => onUpgrade?.(item)}
                              >
                                Nâng cấp <Icon name="next" />
                              </button>
                            )}
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ) : (
                    <tr key={item.id}>
                      <td>
                        <strong>{item.code}</strong>
                      </td>
                      <td>{kindLabels[item.kind] ?? item.kind}</td>
                      <td>
                        <StatusChip tone={transactionStatusTone[item.status]}>
                          {transactionStatusNames[item.status]}
                        </StatusChip>
                      </td>
                      <td>
                        <strong>{formatVnd(item.amountDue)}</strong>
                      </td>
                      <td>
                        {new Date(item.createdAt).toLocaleDateString("vi-VN", {
                          timeZone: "Asia/Ho_Chi_Minh",
                        })}
                      </td>
                      <td>
                        <div className="gm-row-actions">
                          <button
                            type="button"
                            className="gm-row-link"
                            aria-label={`Mở giao dịch ${item.code}`}
                            onClick={() => onOpenTransaction?.(item.id)}
                          >
                            Giao dịch <Icon name="next" />
                          </button>
                          {item.invoiceId && (
                            <button
                              type="button"
                              className="gm-row-link"
                              aria-label={`Xem chứng từ ${item.code}`}
                              onClick={() => onOpenInvoice?.(item.invoiceId!)}
                            >
                              Chứng từ <Icon name="next" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ),
                )}
                <PuzzlerBlanks
                  columns={columns}
                  count={(limit ?? 5) - (data?.items.length ?? 0)}
                  loading={loading && !data}
                />
              </tbody>
            </table>
          </div>
          <PuzzlerPagination
            page={page}
            totalPages={data?.totalPages ?? 1}
            busy={loading || !data}
            label={
              isMemberships ? "Phân trang lịch sử gói" : "Phân trang giao dịch"
            }
            onPage={setPage}
          />
        </>
      )}
    </div>
  );
}
