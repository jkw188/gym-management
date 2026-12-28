// Tầng giao diện – trang: nhận hàng trả và xem phiếu trả.
import { FilterBar } from '../../components/FilterBar';
import { SearchField } from '../../components/SearchField';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { StatusChip } from '../../components/StatusChip';
import { Icon } from '../../components/Icon';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useViewportList, withListLimit } from '../../components/useViewportList';
import { apiClient } from '../../api/client';
import { orderDate, orderIdFromCode, orderMoney } from '../orders/orders.api';
import { channelLabel, orderStatusLabel, shortId } from '../../utils/labels';
import { refundLabel } from '../orders/OrderCancellation';
import { returnsApi, type Eligibility, type ReturnDetail, type ReturnResult } from './returns.api';
import { OperationsRecordLink, useRecordId } from '../auth/OperationsRecordLink';
import { CommandRecovery, useReturnCommand } from './useReturnCommand';

// Vỏ ngoài: đọc mã đơn/phiếu trả trên địa chỉ rồi dựng nội dung theo tài khoản.
export function ReturnsPage() {
  const sourceOrderId = useRecordId("orderId");
  const returnId = useRecordId("returnId");
  const auth = useSyncExternalStore(apiClient.subscribe, apiClient.getSnapshot);
  return (
    <ReturnsWorkspace
      key={`${auth.user?.id}:${sourceOrderId}:${returnId}`}
      sourceOrderId={sourceOrderId}
      returnId={returnId}
    />
  );
}
const initial = { orderId: "", fromDate: "", toDate: "", page: 1 };
// Nội dung trang trả hàng: tab nhận trả và tab lịch sử.
function ReturnsWorkspace({
  sourceOrderId,
  returnId,
}: {
  sourceOrderId: string;
  returnId: string;
}) {
  const [tab, setTab] = useState<"receive" | "history">(
    returnId ? "history" : "receive",
  );
  const [orderId, setOrderId] = useState(sourceOrderId),
    [order, setOrder] = useState<Eligibility | null>(null),
    [reason, setReason] = useState("");
  const [lines, setLines] = useState<
    Record<
      string,
      { quantity: number; restockable: boolean; conditionNote: string }
    >
  >({});
  const [checked, setChecked] = useState(false),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const [filter, setFilter] = useState({ ...initial, orderId: sourceOrderId }),
    [query, setQuery] = useState({ ...initial, orderId: sourceOrderId });
  const [revision, setRevision] = useState(0);
  const [opening, setOpening] = useState(Boolean(sourceOrderId || returnId)),
    [sourceError, setSourceError] = useState("");
  const [received, setReceived] = useState<ReturnResult>();
  const [history, setHistory] =
      useState<Awaited<ReturnType<typeof returnsApi.list>>>(),
    [detail, setDetail] = useState<ReturnDetail | null>(null);
  const [detailItemPage, setDetailItemPage] = useState(1);
  const command = useReturnCommand<ReturnResult>("receive", async (result) => {
    setReceived(result);
    setOrder(null);
    setLines({});
    setChecked(false);
    setReason("");
    setRevision((value) => value + 1);
  });
  const locked = command.pending || Boolean(command.command) || command.denied;
  const { listRef, limit, ready } = useViewportList(
    () =>
      setQuery((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      ),
    { rowHeight: 42, headerHeight: 39 },
  );
  useEffect(() => {
    if (!ready || tab !== "history") return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    returnsApi
      .list(withListLimit(query, limit), controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setHistory(value);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setHistory(undefined);
          setError(
            cause instanceof Error ? cause.message : "Không tải được lịch sử",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, revision, ready, limit, tab]);
  useEffect(() => {
    if (!sourceOrderId && !returnId) return;
    const controller = new AbortController();
    const request = returnId
      ? returnsApi.detail(returnId, controller.signal).then((result) => {
          if (!controller.signal.aborted) setDetail(result);
        })
      : returnsApi
          .eligibility(sourceOrderId, controller.signal)
          .then((result) => {
            if (!controller.signal.aborted) setOrder(result);
          });
    request
      .catch((cause) => {
        if (!controller.signal.aborted)
          setSourceError(
            cause instanceof Error
              ? cause.message
              : "Không tải được bản ghi nguồn",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setOpening(false);
      });
    return () => controller.abort();
  }, [sourceOrderId, returnId]);
  async function find(event: FormEvent) {
    event.preventDefault();
    setOpening(true);
    setSourceError("");
    setOrder(null);
    setLines({});
    setChecked(false);
    setReason("");
    setReceived(undefined);
    try {
      setOrder(await returnsApi.eligibility(orderIdFromCode(orderId)));
    } catch (cause) {
      setSourceError(
        cause instanceof Error ? cause.message : "Không tìm được đơn",
      );
    } finally {
      setOpening(false);
    }
  }
  async function show(id: string) {
    setOpening(true);
    setSourceError("");
    setDetail(null);
    try {
      setDetail(await returnsApi.detail(id));
    } catch (cause) {
      setSourceError(
        cause instanceof Error ? cause.message : "Không tải được phiếu",
      );
    } finally {
      setOpening(false);
    }
  }
  function receive(event: FormEvent) {
    event.preventDefault();
    if (!order || !checked || locked) return;
    const items = Object.entries(lines)
      .filter(([, line]) => line.quantity > 0)
      .map(([orderItemId, line]) => ({
        orderItemId,
        ...line,
        conditionNote: line.conditionNote.trim(),
      }));
    if (
      !items.length ||
      items.some(
        (item) =>
          !Number.isInteger(item.quantity) || item.conditionNote.length < 10,
      )
    ) {
      setError("Chọn ít nhất một dòng và ghi tình trạng từ 10 đến 500 ký tự.");
      return;
    }
    command.submit(
      { version: order.version, reason: reason.trim(), items },
      order.id,
      "RETURN_RECEIVE",
    );
  }
  return (
    <section>
      <h2>Tiếp nhận hàng trả</h2>
      <div
        className="jk-desk-tabs"
        role="group"
        aria-label="Tiếp nhận hàng trả"
      >
        <button
          type="button"
          aria-pressed={tab === "receive"}
          disabled={locked}
          onClick={() => setTab("receive")}
        >
          Tiếp nhận
        </button>
        <button
          type="button"
          aria-pressed={tab === "history"}
          disabled={locked}
          onClick={() => setTab("history")}
        >
          Lịch sử
        </button>
      </div>
      <CommandRecovery state={command} />
      {error && <p role="alert">{error}</p>}
      {sourceError && <p role="alert">{sourceError}</p>}
      {opening && <p role="status">Đang tải…</p>}
      {returnId && sourceError && (
        <button disabled={opening} onClick={() => void show(returnId)}>
          Tải lại phiếu trả
        </button>
      )}
      {returnId && detail && receiptDetail()}
      {received && (
        <div className="user-actions">
          <button
            type="button"
            disabled={opening}
            onClick={() => void show(received.returnId)}
          >
            Xem phiếu vừa nhận
          </button>
          <OperationsRecordLink record="refund" id={received.refundId}>
            Mở nghĩa vụ hoàn tiền
          </OperationsRecordLink>
        </div>
      )}
      {tab === "receive" && (
        <>
          <form className="gm-panel jk-receive-form" onSubmit={find}>
            <label>
              ID đơn gốc
              <input
                required
                placeholder="Dán mã đơn, ví dụ ORD-6b2b…"
                value={orderId}
                onChange={(event) => setOrderId(event.target.value)}
              />
            </label>
            <button disabled={loading || opening || locked}>Tìm đơn gốc</button>
          </form>
          {order && (
            <section className="gm-panel jk-return-order">
              <h3>
                {order.code} · {channelLabel(order.channel)}
              </h3>
              <p>
                Trạng thái: {orderStatusLabel(order.status)} · Bàn giao:{" "}
                {order.fulfilledAt ? orderDate(order.fulfilledAt) : "—"}
              </p>
              <p>
                Nhận trả trước:{" "}
                {order.returnDeadline ? orderDate(order.returnDeadline) : "—"}
              </p>
              {order.items.every((item) => item.remaining === 0) ? (
                <p>Đơn đã trả hết, không còn sản phẩm để nhận trả.</p>
              ) : !order.eligible ? (
                <p>Đơn chưa đủ điều kiện hoặc đã hết hạn trả.</p>
              ) : (
                <form onSubmit={receive}>
                  <fieldset disabled={locked || loading}>
                    {order.items
                      .filter((item) => item.remaining > 0)
                      .map((item) => {
                        const line = lines[item.id] ?? {
                          quantity: 0,
                          restockable: false,
                          conditionNote: "",
                        };
                        const update = (patch: Partial<typeof line>) =>
                          setLines((previous) => ({
                            ...previous,
                            [item.id]: { ...line, ...patch },
                          }));
                        return (
                          <fieldset key={item.id}>
                            <legend>
                              {item.name} · {item.sku}
                            </legend>
                            <p>
                              Còn trả: {item.remaining}/{item.quantity} · Giá
                              gốc: {orderMoney(item.unitPrice)}
                            </p>
                            <label>
                              Số lượng nhận
                              <input
                                aria-label={`Số nhận ${item.sku}`}
                                type="number"
                                min="0"
                                max={item.remaining}
                                step="1"
                                value={line.quantity}
                                onChange={(event) =>
                                  update({
                                    quantity: Number(event.target.value),
                                  })
                                }
                              />
                            </label>
                            <label>
                              <input
                                type="checkbox"
                                checked={line.restockable}
                                onChange={(event) =>
                                  update({ restockable: event.target.checked })
                                }
                              />
                              Đã kiểm tra, bán lại được
                            </label>
                            <label>
                              Tình trạng sản phẩm
                              <textarea
                                aria-label={`Tình trạng ${item.sku}`}
                                required={line.quantity > 0}
                                minLength={10}
                                maxLength={500}
                                value={line.conditionNote}
                                onChange={(event) =>
                                  update({ conditionNote: event.target.value })
                                }
                              />
                            </label>
                          </fieldset>
                        );
                      })}
                    <label>
                      Lý do nhận trả
                      <textarea
                        required
                        minLength={10}
                        maxLength={500}
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                      />
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => setChecked(event.target.checked)}
                      />
                      Đã thực nhận và kiểm tra tình trạng từng sản phẩm
                    </label>
                    <button disabled={!checked}>Xác nhận nhận hàng</button>
                  </fieldset>
                </form>
              )}
            </section>
          )}
        </>
      )}
      {tab === "history" && (
        <div className="gm-desk-list">
          <FilterBar
            actions={
              <button
                type="button"
                className="secondary"
                title="Tải lại lịch sử"
                disabled={loading}
                onClick={() => setRevision((value) => value + 1)}
              >
                <Icon name="retry" label="Tải lại lịch sử" />
              </button>
            }
            onSubmit={(event) => {
              event.preventDefault();
              setQuery({
                ...filter,
                orderId: orderIdFromCode(filter.orderId),
                page: 1,
              });
            }}
            search={
              <SearchField
                label="Lọc ID đơn"
                placeholder="Nhập ID đơn hàng"
                value={filter.orderId}
                onChange={(event) =>
                  setFilter({ ...filter, orderId: event.target.value })
                }
              />
            }
            onCancel={() =>
              setFilter((current) => ({ ...query, orderId: current.orderId }))
            }
            disabled={loading}
          >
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
          </FilterBar>
          <div
            className="gm-viewport-list"
            ref={listRef}
            aria-busy={loading || undefined}
          >
            {loading && (
              <span className="sr-only" role="status">
                Đang tải lịch sử…
              </span>
            )}
            <div className="puzzler-scroll">
              {!loading && history?.items.length === 0 && (
                <PuzzlerEmpty>
                  <p>Chưa có phiếu trả phù hợp.</p>
                </PuzzlerEmpty>
              )}
              <table
                className="puzzler-table"
                aria-label="Lịch sử đã nhận hàng"
              >
                <PuzzlerColGroup
                  widths={["16%", "16%", "16%", "14%", "14%", "14%", "10%"]}
                />
                <thead>
                  <tr>
                    {[
                      "Phiếu trả",
                      "Đơn hàng",
                      "Ngày nhận",
                      "Tiền phải hoàn",
                      "Đã hoàn",
                      "Còn phải hoàn",
                      "Thao tác",
                    ].map((label) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {history?.items.map((row) => (
                    <tr key={row.id}>
                      <td title={row.id}>{shortId(row.id)}</td>
                      <td title={`ORD-${row.orderId}`}>
                        ORD-{shortId(row.orderId)}
                      </td>
                      <td>{orderDate(row.receivedAt)}</td>
                      <td>{orderMoney(row.refundAmount)}</td>
                      <td>{orderMoney(row.refundedAmount)}</td>
                      <td>{orderMoney(row.outstandingRefundAmount)}</td>
                      <td>
                        <button
                          type="button"
                          className="gm-row-link"
                          disabled={loading || opening}
                          aria-label={`Xem phiếu ${row.id}`}
                          onClick={() => void show(row.id)}
                        >
                          Xem <Icon name="next" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  <PuzzlerBlanks
                    columns={7}
                    count={(limit ?? 5) - (history?.items.length ?? 0)}
                    loading={loading && !history}
                  />
                </tbody>
              </table>
            </div>
            <PuzzlerPagination
              page={query.page}
              totalPages={history?.totalPages ?? 1}
              busy={loading || !history}
              label="Phân trang phiếu trả hàng"
              onPage={(page) => setQuery((current) => ({ ...current, page }))}
            />
          </div>
        </div>
      )}
      {!returnId && detail && (
        <WorkspaceDialog
          title="Chi tiết phiếu trả"
          onClose={() => setDetail(null)}
        >
          {receiptDetail()}
        </WorkspaceDialog>
      )}
    </section>
  );

  function receiptDetail() {
    if (!detail) return null;
    return (
      <section>
        <dl className="gm-facts">
          <div>
            <dt>Mã phiếu</dt>
            <dd>{detail.id}</dd>
          </div>
          <div>
            <dt>Tiếp nhận lúc</dt>
            <dd>{orderDate(detail.receivedAt)}</dd>
          </div>
          <div>
            <dt>Nhân viên</dt>
            <dd>{detail.createdBy}</dd>
          </div>
          <div>
            <dt>Lý do trả</dt>
            <dd>{detail.reason}</dd>
          </div>
        </dl>
        {detail.items.length > 0 &&
          (() => {
            const totalDetailPages = Math.max(
              1,
              Math.ceil(detail.items.length / 4),
            );
            const safeDetailPage = Math.min(detailItemPage, totalDetailPages);
            const visibleDetailItems = detail.items.slice(
              (safeDetailPage - 1) * 4,
              safeDetailPage * 4,
            );
            return (
              <div className="gm-dialog-table-wrap">
                <div className="puzzler-scroll">
                  <table
                    className="puzzler-table"
                    aria-label="Sản phẩm trả hàng"
                  >
                    <PuzzlerColGroup widths={["44%", "10%", "22%", "24%"]} />
                    <thead>
                      <tr>
                        <th>Sản phẩm</th>
                        <th>SL</th>
                        <th>Nhập lại kho</th>
                        <th>Thành tiền</th>
                      </tr>
                    </thead>
                    <tbody key={safeDetailPage}>
                      {visibleDetailItems.map((item) => (
                        <tr key={item.id}>
                          <td>
                            <strong>{item.name}</strong>
                            {item.conditionNote ? (
                              <small className="jk-table-date">
                                {item.conditionNote}
                              </small>
                            ) : null}
                          </td>
                          <td>{item.quantity}</td>
                          <td>
                            <StatusChip
                              tone={item.restockable ? "good" : "neutral"}
                            >
                              {item.restockable ? "Nhập lại" : "Không nhập"}
                            </StatusChip>
                          </td>
                          <td>
                            <strong>{orderMoney(item.amount)}</strong>
                          </td>
                        </tr>
                      ))}
                      {totalDetailPages > 1 && (
                        <PuzzlerBlanks
                          columns={4}
                          count={4 - visibleDetailItems.length}
                        />
                      )}
                    </tbody>
                  </table>
                </div>
                {totalDetailPages > 1 && (
                  <PuzzlerPagination
                    page={safeDetailPage}
                    totalPages={totalDetailPages}
                    label="Phân trang sản phẩm trả"
                    onPage={setDetailItemPage}
                  />
                )}
              </div>
            );
          })()}
        {detail.refunds.length > 0 && (
          <div
            className="gm-form-meta"
            style={{ marginTop: 12, marginBottom: 0 }}
          >
            {detail.refunds.map((refund) => (
              <div className="gm-pos-summary-line" key={refund.id}>
                <span>
                  Nghĩa vụ hoàn <strong>{refund.id}</strong> ·{" "}
                  <StatusChip
                    tone={
                      refund.status === "SUCCEEDED"
                        ? "good"
                        : refund.status === "FAILED"
                          ? "bad"
                          : "warn"
                    }
                  >
                    {refundLabel(refund.status)}
                  </StatusChip>
                </span>
                <strong>{orderMoney(refund.amount)}</strong>
              </div>
            ))}
          </div>
        )}
        <div className="jk-dialog-actions">
          <OperationsRecordLink record="order" id={detail.orderId}>
            Mở đơn gốc
          </OperationsRecordLink>
          {detail.refunds.map((refund) => (
            <OperationsRecordLink
              key={refund.id}
              record="refund"
              id={refund.id}
            >
              Mở nghĩa vụ hoàn tiền
            </OperationsRecordLink>
          ))}
          <button
            type="button"
            className="secondary"
            onClick={() => setDetail(null)}
          >
            Đóng
          </button>
        </div>
      </section>
    );
  }
}
