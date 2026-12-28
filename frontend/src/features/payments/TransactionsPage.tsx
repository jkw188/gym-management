// Tầng giao diện – trang: danh sách giao dịch và thu tiền.
import { formatDay } from '../../utils/day';
import { FilterBar } from '../../components/FilterBar';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { Icon } from '../../components/Icon';
import { kindLabel } from '../../utils/labels';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useViewportList, withListLimit } from '../../components/useViewportList';
import { apiClient } from '../../api/client';
import { paymentsApi, type PaymentSettlementResult, type TransactionDetail, type TransactionFilters, type TransactionPage } from './payments.api';
import { PaymentReviewForm } from './PaymentReviewForm';
import { money, paymentError, timestamp } from './payments-format';
import { useRecordId } from '../auth/OperationsRecordLink';
import { InvoiceDetails, SettlementSummary } from './InvoiceDetails';

const initialFilters: TransactionFilters = {
  kind: "",
  status: "",
  memberId: "",
  q: "",
  createdFrom: "",
  createdTo: "",
  page: 1,
};
const statusLabels = {
  PENDING: "Chờ thu",
  SETTLED: "Đã hoàn tất",
  CANCELLED: "Đã hủy",
};
const methodLabels: Record<string, string> = {
  CASH: "Tiền mặt",
  TRANSFER: "Chuyển khoản",
  VNPAY: "VNPay",
};

// Vỏ ngoài: đọc mã giao dịch/hóa đơn trên địa chỉ rồi dựng nội dung theo tài khoản.
export function TransactionsPage() {
  const transactionId = useRecordId("transactionId");
  const invoiceId = useRecordId("invoiceId");
  const auth = useSyncExternalStore(apiClient.subscribe, apiClient.getSnapshot);
  const accountId = auth.status === "authenticated" ? auth.user?.id : undefined;
  return accountId ? (
    <TransactionsContent
      key={`${accountId}:${transactionId}:${invoiceId}`}
      transactionId={transactionId}
      invoiceId={invoiceId}
    />
  ) : (
    <p>Vui lòng đăng nhập để tra cứu thanh toán.</p>
  );
}

// Nội dung trang giao dịch: danh sách, bộ lọc, chi tiết và thu tiền.
function TransactionsContent({
  transactionId,
  invoiceId,
}: {
  transactionId: string;
  invoiceId: string;
}) {
  const [focused, setFocused] = useState(Boolean(transactionId || invoiceId));
  const [form, setForm] = useState(initialFilters);
  const [filters, setFilters] = useState(initialFilters);
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState<TransactionPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(transactionId);
  const [detail, setDetail] = useState<TransactionDetail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [detailRetry, setDetailRetry] = useState(0);
  const [settlement, setSettlement] = useState<PaymentSettlementResult | null>(
    null,
  );
  const [reviewOpen, setReviewOpen] = useState(false);
  const { listRef, limit, ready } = useViewportList(
    () =>
      setFilters((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      ),
    { rowHeight: 42 },
  );
  const sequence = useRef(0);

  useEffect(() => {
    if (focused || !ready) return;
    let active = true;
    setLoading(true);
    setError("");
    paymentsApi
      .list(withListLimit(filters, limit))
      .then(
        (result) => {
          if (active) setPage(result);
        },
        (reason) => {
          if (active) setError(paymentError(reason));
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters, retry, focused, ready, limit]);

  useEffect(() => {
    const current = ++sequence.current;
    setDetail(null);
    setDetailError("");
    if (selected)
      paymentsApi.detail(selected).then(
        (result) => {
          if (current === sequence.current) setDetail(result);
        },
        (reason) => {
          if (current === sequence.current)
            setDetailError(paymentError(reason));
        },
      );
    return () => {
      sequence.current++;
    };
  }, [selected, detailRetry]);

  function closeDetail() {
    setSelected("");
    setSettlement(null);
    setReviewOpen(false);
  }

  function renderDetailBody() {
    if (detailError) {
      return (
        <div role="alert" className="gm-form-alert">
          <p>{detailError}</p>
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => setDetailRetry((value) => value + 1)}
            >
              Tải lại chi tiết
            </button>
          </div>
        </div>
      );
    }
    if (!detail) return <p role="status">Đang tải chi tiết…</p>;
    const tx = detail.transaction;
    const latestPayment = detail.payments[0];
    const canSettle = tx.status === "PENDING" && tx.amountDue !== "0";

    return (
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
                  <StatusChip
                    tone={
                      tx.status === "SETTLED"
                        ? "good"
                        : tx.status === "CANCELLED"
                          ? "bad"
                          : "warn"
                    }
                  >
                    {statusLabels[tx.status]}
                  </StatusChip>
                </dd>
              </div>
              <div>
                <dt>Khách hàng</dt>
                <dd>
                  {tx.member
                    ? `${tx.member.fullName} (${tx.member.memberCode})`
                    : tx.kind === "RETAIL"
                      ? "Khách lẻ"
                      : "Thiếu hồ sơ"}
                </dd>
              </div>
              <div>
                <dt>Nghiệp vụ</dt>
                <dd>{kindLabel(tx.kind)}</dd>
              </div>
              <div>
                <dt>Phải thu</dt>
                <dd>{money(tx.amountDue)}</dd>
              </div>
              <div>
                <dt>Mã chứng từ</dt>
                <dd>{detail.invoice?.invoiceNo ?? "Chưa phát hành"}</dd>
              </div>
              {detail.sale && (
                <>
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
                </>
              )}
              <div>
                <dt>Phương thức</dt>
                <dd>
                  {latestPayment
                    ? (methodLabels[latestPayment.method] ??
                      latestPayment.method)
                    : "—"}
                </dd>
              </div>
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
              <div>
                <dt>Căn cứ</dt>
                <dd>{latestPayment?.evidenceNote || "—"}</dd>
              </div>
            </dl>
            {detail.invoice && !settlement && (
              <div>
                <InvoiceDetails id={detail.invoice.id} linkToOrder />
              </div>
            )}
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
                    key={`${selected}:${detailRetry}`}
                    transaction={tx}
                    onRefresh={() => {
                      setDetailRetry((current) => current + 1);
                      setRetry((current) => current + 1);
                    }}
                    onSettled={(value) => {
                      setSettlement(value);
                      setReviewOpen(false);
                      setDetailRetry((current) => current + 1);
                      setRetry((current) => current + 1);
                    }}
                  />
                </div>
              )}
              {settlement && <SettlementSummary result={settlement} />}
            </div>
          )}
        </div>

        {!focused && (
          <div className="jk-dialog-actions">
            <button type="button" className="secondary" onClick={closeDetail}>
              Đóng
            </button>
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
        )}
      </>
    );
  }

  return (
    <section className="auth-card">
      <h2>Tra cứu và đối chiếu thanh toán</h2>
      {focused && (
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setSelected("");
            setFocused(false);
            setSettlement(null);
            setReviewOpen(false);
          }}
        >
          Về danh sách giao dịch
        </button>
      )}
      {focused && invoiceId && (
        <InvoiceDetails id={invoiceId} initiallyOpen linkToOrder />
      )}
      {!focused && (
        <div className="gm-desk-list">
          <FilterBar
            onSubmit={(event) => {
              event.preventDefault();
              setFilters({ ...form, page: 1 });
            }}
            search={
              <SearchField
                label="Mã giao dịch"
                placeholder="Mã giao dịch, chứng từ hoặc khách"
                value={form.q}
                maxLength={40}
                onChange={(e) => setForm({ ...form, q: e.target.value })}
              />
            }
            actions={
              <button
                type="button"
                className="secondary"
                title="Tải lại danh sách"
                onClick={() => setRetry((value) => value + 1)}
              >
                <Icon name="retry" label="Tải lại danh sách" />
              </button>
            }
            onCancel={() =>
              setForm((current) => ({ ...filters, q: current.q }))
            }
          >
            <label>
              ID hội viên{" "}
              <input
                value={form.memberId}
                onChange={(e) => setForm({ ...form, memberId: e.target.value })}
              />
            </label>
            <label>
              Loại dịch vụ{" "}
              <select
                value={form.kind}
                onChange={(e) => setForm({ ...form, kind: e.target.value })}
              >
                <option value="">Tất cả</option>
                <option value="GYM">Gói Gym</option>
                <option value="PT">Gói PT</option>
                <option value="RETAIL">Bán lẻ</option>
              </select>
            </label>
            <label>
              Trạng thái{" "}
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
              >
                <option value="">Tất cả</option>
                <option value="PENDING">Chờ thu</option>
                <option value="SETTLED">Đã hoàn tất</option>
                <option value="CANCELLED">Đã hủy</option>
              </select>
            </label>
            <label>
              Tạo từ ngày{" "}
              <input
                type="date"
                value={form.createdFrom}
                onChange={(e) =>
                  setForm({ ...form, createdFrom: e.target.value })
                }
              />
            </label>
            <label>
              Tạo đến ngày{" "}
              <input
                type="date"
                value={form.createdTo}
                onChange={(e) =>
                  setForm({ ...form, createdTo: e.target.value })
                }
              />
            </label>
          </FilterBar>
          <section aria-label="Danh sách giao dịch">
            <div
              className="gm-viewport-list"
              ref={listRef}
              aria-busy={loading || undefined}
            >
              {loading && (
                <p className="sr-only" role="status">
                  Đang tải danh sách…
                </p>
              )}
              {error ? (
                <div role="alert">
                  {error}{" "}
                  <button onClick={() => setRetry((value) => value + 1)}>
                    Thử lại
                  </button>
                </div>
              ) : (
                <>
                  <div className="puzzler-scroll">
                    {!loading && page?.items.length === 0 && (
                      <PuzzlerEmpty>
                        <p>Không có giao dịch phù hợp.</p>
                      </PuzzlerEmpty>
                    )}
                    <table className="puzzler-table">
                      <PuzzlerColGroup
                        widths={[
                          "16%",
                          "20%",
                          "10%",
                          "14%",
                          "14%",
                          "17%",
                          "9%",
                        ]}
                      />
                      <thead>
                        <tr>
                          <th>Mã giao dịch</th>
                          <th>Khách hàng</th>
                          <th>Nghiệp vụ</th>
                          <th>Phải thu</th>
                          <th>Trạng thái</th>
                          <th>Ngày lập</th>
                          <th>Thao tác</th>
                        </tr>
                      </thead>
                      <tbody>
                        {page?.items.map((item) => (
                          <tr key={item.id}>
                            <td>{item.code}</td>
                            <td>
                              {item.member?.fullName ??
                                (item.kind === "RETAIL"
                                  ? "Khách lẻ"
                                  : "Thiếu hồ sơ")}
                            </td>
                            <td>{kindLabel(item.kind)}</td>
                            <td>{money(item.amountDue)}</td>
                            <td>
                              <StatusChip
                                tone={
                                  item.status === "SETTLED"
                                    ? "good"
                                    : item.status === "CANCELLED"
                                      ? "bad"
                                      : "warn"
                                }
                              >
                                {statusLabels[item.status]}
                              </StatusChip>
                            </td>
                            <td>{timestamp(item.createdAt)}</td>
                            <td>
                              <button
                                type="button"
                                className="gm-row-link"
                                aria-label={`Chi tiết ${item.code}`}
                                onClick={() => {
                                  setDetail(null);
                                  setSettlement(null);
                                  setReviewOpen(false);
                                  setSelected(item.id);
                                  setDetailRetry((value) => value + 1);
                                }}
                              >
                                Xem <Icon name="next" />
                              </button>
                            </td>
                          </tr>
                        ))}
                        <PuzzlerBlanks
                          columns={7}
                          count={(limit ?? 5) - (page?.items.length ?? 0)}
                          loading={loading && !page}
                        />
                      </tbody>
                    </table>
                  </div>
                  <PuzzlerPagination
                    page={page?.page ?? filters.page}
                    totalPages={page?.totalPages ?? 1}
                    busy={loading || !page}
                    label="Phân trang giao dịch"
                    onPage={(nextPage) =>
                      setFilters((current) => ({ ...current, page: nextPage }))
                    }
                  />
                </>
              )}
            </div>
          </section>
        </div>
      )}
      {selected && !focused && (
        <WorkspaceDialog
          wide={reviewOpen}
          title={
            detail
              ? `Chi tiết · ${detail.transaction.code}`
              : "Chi tiết giao dịch"
          }
          onClose={closeDetail}
        >
          {renderDetailBody()}
        </WorkspaceDialog>
      )}
      {selected && focused && (
        <section
          className="gm-panel gm-profile-panel"
          aria-label="Chi tiết giao dịch"
          style={{ marginTop: 12 }}
        >
          {renderDetailBody()}
          {detail &&
            detail.transaction.status === "PENDING" &&
            detail.transaction.amountDue !== "0" &&
            !reviewOpen && (
              <div className="jk-dialog-actions">
                <button
                  type="button"
                  className="gm-primary"
                  onClick={() => setReviewOpen(true)}
                >
                  Đối chiếu khoản thu
                </button>
              </div>
            )}
        </section>
      )}
    </section>
  );
}
