import { FilterBar } from "../../components/FilterBar";
import { WorkspaceDialog } from "../../components/WorkspaceDialog";
import {
  PuzzlerBlanks,
  PuzzlerColGroup,
  PuzzlerEmpty,
  PuzzlerPagination,
} from "../../components/Puzzler";
import { SearchField } from "../../components/SearchField";
import { StatusChip } from "../../components/StatusChip";
import { Icon } from "../../components/Icon";
import { apiClient } from "../../api/client";
import {
  OperationsRecordLink,
  useRecordId,
} from "../auth/OperationsRecordLink";
import { RefundPayout } from "./RefundPayout";
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import {
  useViewportList,
  withListLimit,
} from "../../components/useViewportList";
import { refundsApi, type RefundDetail, type RefundQuery } from "./refunds.api";
import { orderDate, orderMoney } from "../orders/orders.api";
import { refundLabel } from "../orders/OrderCancellation";

const initial: RefundQuery = {
  status: "PENDING",
  orderId: "",
  fromDate: "",
  toDate: "",
  page: 1,
  limit: 20,
};
export function RefundsPage() {
  const refundId = useRecordId("refundId");
  const auth = useSyncExternalStore(apiClient.subscribe, apiClient.getSnapshot);
  return (
    <RefundsWorkspace
      key={`${auth.user?.id}:${refundId}`}
      refundId={refundId}
    />
  );
}
function RefundsWorkspace({ refundId }: { refundId: string }) {
  const [filter, setFilter] = useState(initial),
    [query, setQuery] = useState(initial),
    [revision, setRevision] = useState(0);
  const [data, setData] =
      useState<Awaited<ReturnType<typeof refundsApi.list>>>(),
    [row, setRow] = useState<RefundDetail | null>(null);
  const [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const [opening, setOpening] = useState(Boolean(refundId)),
    [detailError, setDetailError] = useState("");
  const [focused, setFocused] = useState(Boolean(refundId));
  const { listRef, limit, ready } = useViewportList(
    () =>
      setQuery((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      ),
    { rowHeight: 42 },
  );
  useEffect(() => {
    if (focused || !ready) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    refundsApi
      .list(withListLimit(query, limit), controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setData(undefined);
          setError(
            cause instanceof Error ? cause.message : "Không tải được nghĩa vụ",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, revision, focused, ready, limit]);
  useEffect(() => {
    if (!refundId) return;
    const controller = new AbortController();
    refundsApi
      .detail(refundId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setRow(result);
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setDetailError(
            cause instanceof Error ? cause.message : "Không tải được nghĩa vụ",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setOpening(false);
      });
    return () => controller.abort();
  }, [refundId]);
  async function open(id: string) {
    setOpening(true);
    setDetailError("");
    try {
      setRow(await refundsApi.detail(id));
    } catch (cause) {
      setDetailError(
        cause instanceof Error ? cause.message : "Không tải được nghĩa vụ",
      );
    } finally {
      setOpening(false);
    }
  }
  async function refreshRefund(id: string) {
    setRevision((value) => value + 1);
    const detail = await refundsApi.detail(id);
    setRow((current) => (current?.id === id ? detail : current));
  }
  function apply(event: FormEvent) {
    event.preventDefault();
    setQuery({ ...filter, page: 1 });
  }
  return (
    <section>
      <h2>Nghĩa vụ hoàn tiền</h2>
      {error && <p role="alert">{error}</p>}
      {detailError && <p role="alert">{detailError}</p>}
      {(opening || (!focused && loading)) && (
        <p className={focused ? undefined : "sr-only"} role="status">
          Đang tải nghĩa vụ…
        </p>
      )}
      {row && (
        <WorkspaceDialog
          wide
          title={`Chi tiết · ${row.reference}`}
          onClose={() => {
            setRow(null);
            setFocused(false);
          }}
        >
          <div className="gm-dialog-split">
            <div className="gm-dialog-col">
              <dl className="gm-facts">
                <div>
                  <dt>Mã nghĩa vụ</dt>
                  <dd>{row.reference}</dd>
                </div>
                <div>
                  <dt>Trạng thái</dt>
                  <dd>
                    <StatusChip
                      tone={
                        row.status === "SUCCEEDED"
                          ? "good"
                          : row.status === "FAILED"
                            ? "bad"
                            : "warn"
                      }
                    >
                      {refundLabel(row.status)}
                    </StatusChip>
                  </dd>
                </div>
                <div>
                  <dt>Số tiền</dt>
                  <dd>{orderMoney(row.amount)}</dd>
                </div>
                <div>
                  <dt>Nguồn</dt>
                  <dd>{row.source}</dd>
                </div>
                <div>
                  <dt>Đơn hàng</dt>
                  <dd>{row.orderCode ?? row.orderId}</dd>
                </div>
                <div>
                  <dt>Ngày tạo</dt>
                  <dd>{orderDate(row.createdAt)}</dd>
                </div>
                <div>
                  <dt>Đã hoàn</dt>
                  <dd>
                    {orderMoney(
                      row.refundedAmount ??
                        (row.status === "SUCCEEDED" ? row.amount : "0"),
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Còn phải hoàn</dt>
                  <dd>
                    {orderMoney(
                      row.outstandingRefundAmount ??
                        (row.status === "SUCCEEDED" ? "0" : row.amount),
                    )}
                  </dd>
                </div>
                {row.cancellationReason && (
                  <div className="gm-facts-wide">
                    <dt>Lý do hủy</dt>
                    <dd>{row.cancellationReason}</dd>
                  </div>
                )}
                {row.refundedAt && (
                  <div className="gm-facts-wide">
                    <dt>Thực chi lúc</dt>
                    <dd>{orderDate(row.refundedAt)}</dd>
                  </div>
                )}
              </dl>
              {row.payment && (
                <div className="gm-form-meta" style={{ marginBottom: 0 }}>
                  <dl className="gm-facts">
                    <div>
                      <dt>Khoản thu</dt>
                      <dd>
                        {orderMoney(row.payment.amount)} · {row.payment.method}
                      </dd>
                    </div>
                    <div>
                      <dt>Tham chiếu</dt>
                      <dd>{row.payment.reference}</dd>
                    </div>
                    <div>
                      <dt>Báo có</dt>
                      <dd>
                        {row.payment.paidAt
                          ? orderDate(row.payment.paidAt)
                          : "—"}
                      </dd>
                    </div>
                    <div>
                      <dt>Căn cứ</dt>
                      <dd>{row.payment.evidenceNote ?? "—"}</dd>
                    </div>
                  </dl>
                </div>
              )}
            </div>
            <div className="gm-dialog-col">
              <RefundPayout
                key={row.id}
                refund={row}
                onChanged={() => refreshRefund(row.id)}
              />
            </div>
          </div>
          <div className="jk-dialog-actions">
            <OperationsRecordLink record="order" id={row.orderId}>
              Mở đơn gốc
            </OperationsRecordLink>
            <OperationsRecordLink record="return" id={row.returnId}>
              Mở phiếu trả
            </OperationsRecordLink>
            <OperationsRecordLink
              record="transaction"
              id={row.payment?.transactionId}
            >
              Mở giao dịch
            </OperationsRecordLink>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setRow(null);
                setFocused(false);
              }}
            >
              Đóng
            </button>
          </div>
        </WorkspaceDialog>
      )}
      {focused && !row ? (
        <>
          {detailError && (
            <button disabled={opening} onClick={() => void open(refundId)}>
              Tải lại nghĩa vụ
            </button>
          )}
          <button
            disabled={opening}
            onClick={() => {
              setFocused(false);
              setDetailError("");
            }}
          >
            Về hàng đợi
          </button>
        </>
      ) : (
        !focused && (
          <div className="gm-desk-list">
            <FilterBar
              actions={
                <button
                  type="button"
                  className="secondary"
                  title="Tải lại"
                  disabled={loading}
                  onClick={() => setRevision((value) => value + 1)}
                >
                  <Icon name="retry" label="Tải lại" />
                </button>
              }
              onSubmit={apply}
              onCancel={() =>
                setFilter((current) => ({ ...query, orderId: current.orderId }))
              }
              disabled={loading}
              search={
                <SearchField
                  label="ID đơn"
                  placeholder="Mã hoàn hoặc ID đơn"
                  value={filter.orderId}
                  onChange={(event) =>
                    setFilter({ ...filter, orderId: event.target.value })
                  }
                />
              }
            >
              <label>
                Trạng thái
                <select
                  value={filter.status}
                  onChange={(event) =>
                    setFilter({ ...filter, status: event.target.value })
                  }
                >
                  <option value="">Tất cả</option>
                  {["PENDING", "FAILED", "SUCCEEDED"].map((value) => (
                    <option key={value} value={value}>
                      {refundLabel(value)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Từ ngày
                <input
                  type="date"
                  value={filter.fromDate}
                  onChange={(event) =>
                    setFilter({ ...filter, fromDate: event.target.value })
                  }
                />
              </label>
              <label>
                Đến ngày
                <input
                  type="date"
                  value={filter.toDate}
                  onChange={(event) =>
                    setFilter({ ...filter, toDate: event.target.value })
                  }
                />
              </label>
              <p>
                Lọc ngày tạo theo giờ Việt Nam; mặc định 30 ngày, tối đa 366
                ngày.
              </p>
            </FilterBar>
            <div
              className="gm-viewport-list"
              ref={listRef}
              aria-busy={loading || undefined}
            >
              {!error && (
                <>
                  <div className="puzzler-scroll">
                    {!loading && data?.items.length === 0 && (
                      <PuzzlerEmpty>
                        <p>Không có nghĩa vụ phù hợp.</p>
                      </PuzzlerEmpty>
                    )}
                    <table className="puzzler-table">
                      <PuzzlerColGroup
                        widths={["25%", "19%", "15%", "15%", "17%", "9%"]}
                      />
                      <thead>
                        <tr>
                          <th>Mã nội bộ / nguồn</th>
                          <th>Đơn</th>
                          <th>Số tiền</th>
                          <th>Trạng thái</th>
                          <th>Ngày tạo</th>
                          <th>Chi tiết</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data?.items.map((item) => (
                          <tr key={item.id}>
                            <td>
                              {item.reference} · {item.source}
                            </td>
                            <td>{item.orderId}</td>
                            <td>{orderMoney(item.amount)}</td>
                            <td>
                              <StatusChip
                                tone={
                                  item.status === "SUCCEEDED"
                                    ? "good"
                                    : item.status === "FAILED"
                                      ? "bad"
                                      : "warn"
                                }
                              >
                                {refundLabel(item.status)}
                              </StatusChip>
                            </td>
                            <td>{orderDate(item.createdAt)}</td>
                            <td>
                              <button
                                type="button"
                                className="gm-row-link"
                                aria-label={`Xem ${item.reference}`}
                                disabled={loading || opening}
                                onClick={() => void open(item.id)}
                              >
                                Xem <Icon name="next" />
                              </button>
                            </td>
                          </tr>
                        ))}
                        <PuzzlerBlanks
                          columns={6}
                          count={(limit ?? 5) - (data?.items.length ?? 0)}
                          loading={loading && !data}
                        />
                      </tbody>
                    </table>
                  </div>
                  <PuzzlerPagination
                    page={query.page}
                    totalPages={data?.totalPages ?? 1}
                    busy={loading || !data}
                    label="Phân trang hoàn tiền"
                    onPage={(page) =>
                      setQuery((current) => ({ ...current, page }))
                    }
                  />
                </>
              )}
            </div>
          </div>
        )
      )}
    </section>
  );
}
