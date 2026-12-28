// Tầng giao diện – trang: nhân viên xem và xử lý đơn hàng.
import { FilterBar } from '../../components/FilterBar';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { SearchField } from '../../components/SearchField';
import { StatusChip, type StatusTone } from '../../components/StatusChip';
import { Icon } from '../../components/Icon';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useViewportList, withListLimit } from '../../components/useViewportList';
import { ApiError } from '../../api/client';
import { ordersApi, orderDate, orderMoney, orderStatus, paymentMethodLabel, transactionStatus, type OrderDetail, type OrderQuery } from './orders.api';
import { OperationsRecordLink, useRecordId } from '../auth/OperationsRecordLink';
import { OrderFulfillment } from './OrderFulfillment';
import { OrderCancellation } from './OrderCancellation';
import { localPhone } from '../../utils/phone';

const initialQuery: OrderQuery = {
  channel: "WEBSITE",
  status: "PENDING",
  transactionStatus: "",
  q: "",
  memberId: "",
  fromDate: "",
  toDate: "",
  page: 1,
  limit: 20,
};
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Không thực hiện được yêu cầu";
type Command = { id: string; version: number; key: string };
export function OrdersPage() {
  const orderId = useRecordId("orderId");
  return <OrdersWorkspace key={orderId} orderId={orderId} />;
}

// Nội dung trang đơn hàng: danh sách, bộ lọc, chi tiết và các thao tác.
function OrdersWorkspace({ orderId }: { orderId: string }) {
  const [filter, setFilter] = useState(initialQuery),
    [query, setQuery] = useState(initialQuery),
    [revision, setRevision] = useState(0);
  const [data, setData] =
      useState<Awaited<ReturnType<typeof ordersApi.list>>>(),
    [loading, setLoading] = useState(true),
    [opening, setOpening] = useState(Boolean(orderId));
  const [row, setRow] = useState<OrderDetail | null>(null),
    [error, setError] = useState(""),
    [success, setSuccess] = useState("");
  const [itemPage, setItemPage] = useState(1);
  const [checked, setChecked] = useState(false),
    [pending, setPending] = useState(false),
    [unknown, setUnknown] = useState(false),
    [elapsed, setElapsed] = useState(0);
  const [fulfillmentLocked, setFulfillmentLocked] = useState(false);
  const [cancellationLocked, setCancellationLocked] = useState(false);
  const busy = useRef(false),
    command = useRef<Command | null>(null);
  const { listRef, limit, ready } = useViewportList(
    () =>
      setQuery((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      ),
    { rowHeight: 56, headerHeight: 39 },
  );
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setLoading(true);
    ordersApi
      .list(withListLimit(query, limit), controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setData(undefined);
          setError(messageOf(failure));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, revision, ready, limit]);
  useEffect(() => {
    if (!orderId) return;
    const controller = new AbortController();
    ordersApi
      .detail(orderId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setRow(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(messageOf(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setOpening(false);
      });
    return () => controller.abort();
  }, [orderId]);
  useEffect(() => {
    setElapsed(0);
    const start = Date.now(),
      timer = setInterval(() => setElapsed(Date.now() - start), 1000);
    return () => clearInterval(timer);
  }, [row]);
  const expired = Boolean(
    row &&
    (row.expired ||
      Date.parse(row.asOf) + elapsed >= Date.parse(row.reservationExpiresAt)),
  );
  const awaitingExpiryCancellation =
    expired &&
    row?.reservationState === "HELD" &&
    ["PENDING", "CONFIRMED"].includes(row.status);
  async function open(id: string) {
    if (busy.current || opening || unknown) return;
    setOpening(true);
    setError("");
    setSuccess("");
    setChecked(false);
    setRow(null);
    try {
      setRow(await ordersApi.detail(id));
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setOpening(false);
    }
  }
  async function refresh(id: string) {
    setRow(null);
    setChecked(false);
    setOpening(true);
    setRevision((value) => value + 1);
    try {
      setRow(await ordersApi.detail(id));
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setOpening(false);
    }
  }
  async function complete(id: string) {
    command.current = null;
    setUnknown(false);
    setSuccess(
      "Đã xác nhận chuẩn bị hàng. Thanh toán và bàn giao là các bước riêng.",
    );
    await refresh(id);
  }
  async function send(next: Command) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    setSuccess("");
    try {
      const result = await ordersApi.prepare(next.id, next.version, next.key);
      await complete(result.id);
    } catch (failure) {
      setError(messageOf(failure));
      const unresolved =
        !(failure instanceof ApiError) ||
        !failure.status ||
        failure.status >= 500;
      setUnknown(unresolved);
      if (!unresolved) {
        command.current = null;
        if (failure.status === 409) await refresh(next.id);
        if (failure.status === 403) {
          setChecked(false);
          setRow((current) =>
            current
              ? {
                  ...current,
                  permittedActions: {
                    ...current.permittedActions,
                    prepare: false,
                    prepareBlockedReason: "FORBIDDEN",
                  },
                }
              : null,
          );
        }
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function lookup() {
    if (busy.current || !command.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const result = await ordersApi.lookup(command.current.key);
      await complete(result.responseBody.id);
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  function apply(event: FormEvent) {
    event.preventDefault();
    setError("");
    setQuery({ ...filter, q: filter.q.trim(), page: 1 });
  }
  const orderTone = (status: string): StatusTone =>
    status === "COMPLETED"
      ? "good"
      : status === "CANCELLED"
        ? "bad"
        : status === "CONFIRMED"
          ? "info"
          : "warn";
  const txTone = (status: string | null): StatusTone =>
    status === "SETTLED" ? "good" : status === "CANCELLED" ? "bad" : "warn";
  return (
    <section>
      <h2>Chuẩn bị và bàn giao đơn hàng website</h2>
      {error && <p role="alert">{error}</p>}
      {success && <p role="status">{success}</p>}
      {opening && (
        <p className={data ? "sr-only" : undefined} role="status">
          Đang tải chi tiết đơn…
        </p>
      )}
      {orderId && !row && !opening && error && (
        <button type="button" onClick={() => void open(orderId)}>
          Tải lại đơn đã mở
        </button>
      )}
      {row && (
        <WorkspaceDialog
          wide
          title={`Chi tiết · ${row.code}`}
          busy={pending || unknown || cancellationLocked || fulfillmentLocked}
          onClose={() => {
            setRow(null);
            setChecked(false);
            setError("");
          }}
        >
          <div className="gm-dialog-split">
            <div className="gm-dialog-col">
              <dl className="gm-facts">
                <div>
                  <dt>Đơn hàng</dt>
                  <dd>{row.code}</dd>
                </div>
                <div>
                  <dt>Trạng thái đơn</dt>
                  <dd>
                    <StatusChip tone={orderTone(row.status)}>
                      {orderStatus[row.status]}
                    </StatusChip>
                  </dd>
                </div>
                <div>
                  <dt>Thanh toán</dt>
                  <dd>
                    <StatusChip tone={txTone(row.transactionStatus)}>
                      {row.transactionStatus
                        ? transactionStatus[row.transactionStatus]
                        : "Cần đối chiếu"}
                    </StatusChip>
                  </dd>
                </div>
                <div>
                  <dt>Tổng tiền</dt>
                  <dd>
                    {row.total !== null
                      ? orderMoney(row.total)
                      : "Cần đối chiếu"}
                  </dd>
                </div>
                <div>
                  <dt>Người nhận</dt>
                  <dd>
                    {row.recipient.name}
                    {row.recipient.phone
                      ? ` · ${localPhone(row.recipient.phone)}`
                      : ""}
                  </dd>
                </div>
                <div>
                  <dt>Điểm nhận</dt>
                  <dd>{row.pickupLocation}</dd>
                </div>
                <div>
                  <dt>Hạn giữ hàng (VN)</dt>
                  <dd>{orderDate(row.reservationExpiresAt)}</dd>
                </div>
                {row.paymentMethod && (
                  <div>
                    <dt>Cách trả</dt>
                    <dd>{paymentMethodLabel[row.paymentMethod]}</dd>
                  </div>
                )}
                {row.invoice && (
                  <div>
                    <dt>Chứng từ</dt>
                    <dd>{row.invoice.invoiceNo}</dd>
                  </div>
                )}
                {row.confirmedAt && (
                  <div>
                    <dt>Đã chuẩn bị</dt>
                    <dd>{orderDate(row.confirmedAt)}</dd>
                  </div>
                )}
                {row.fulfilledAt && (
                  <div>
                    <dt>Đã bàn giao</dt>
                    <dd>{orderDate(row.fulfilledAt)}</dd>
                  </div>
                )}
              </dl>
              {awaitingExpiryCancellation && (
                <p role="alert" className="gm-form-alert">
                  Đã hết hạn giữ hàng, chờ xử lý hủy. Không thể chuẩn bị hoặc
                  bàn giao.
                </p>
              )}
              {!pending &&
                !unknown &&
                !fulfillmentLocked &&
                !cancellationLocked && (
                  <div className="gm-dialog-links">
                    <OperationsRecordLink
                      record="transaction"
                      id={row.transactionId}
                    >
                      Mở giao dịch
                    </OperationsRecordLink>
                    {row.invoice && (
                      <OperationsRecordLink
                        record="invoice"
                        id={row.invoice.id}
                      >
                        Xem chứng từ
                      </OperationsRecordLink>
                    )}
                    {row.status === "COMPLETED" && (
                      <OperationsRecordLink record="returnOrder" id={row.id}>
                        Nhận hàng trả
                      </OperationsRecordLink>
                    )}
                    {row.refunds.map((refund) => (
                      <OperationsRecordLink
                        key={refund.id}
                        record="refund"
                        id={refund.id}
                      >
                        Mở nghĩa vụ hoàn
                      </OperationsRecordLink>
                    ))}
                  </div>
                )}
            </div>
            <div className="gm-dialog-col">
              <div className="gm-dialog-table-wrap" style={{ marginTop: 0 }}>
                <div className="puzzler-scroll">
                  <table
                    className="puzzler-table"
                    aria-label="Sản phẩm trong đơn"
                  >
                    <PuzzlerColGroup widths={["44%", "10%", "22%", "24%"]} />
                    <thead>
                      <tr>
                        <th>Sản phẩm</th>
                        <th>SL</th>
                        <th>Đơn giá</th>
                        <th>Thành tiền</th>
                      </tr>
                    </thead>
                    {(() => {
                      const safeOrderPage = Math.min(
                        itemPage,
                        Math.max(1, Math.ceil(row.items.length / 4)),
                      );
                      const visibleOrderItems = row.items.slice(
                        (safeOrderPage - 1) * 4,
                        safeOrderPage * 4,
                      );
                      return (
                        <tbody key={safeOrderPage}>
                          {visibleOrderItems.map((item) => (
                            <tr key={item.id}>
                              <td>
                                <strong>{item.nameSnapshot}</strong>
                                <small className="jk-table-date">
                                  {item.skuSnapshot}
                                </small>
                              </td>
                              <td>{item.quantity}</td>
                              <td>{orderMoney(item.unitPrice)}</td>
                              <td>
                                <strong>{orderMoney(item.lineTotal)}</strong>
                              </td>
                            </tr>
                          ))}
                          {row.items.length > 4 && (
                            <PuzzlerBlanks
                              columns={4}
                              count={4 - visibleOrderItems.length}
                            />
                          )}
                        </tbody>
                      );
                    })()}
                  </table>
                </div>
                {row.items.length > 4 && (
                  <PuzzlerPagination
                    page={Math.min(itemPage, Math.ceil(row.items.length / 4))}
                    totalPages={Math.ceil(row.items.length / 4)}
                    label="Phân trang sản phẩm đơn"
                    onPage={setItemPage}
                  />
                )}
              </div>
              {row.permittedActions.prepare && !expired && (
                <div className="gm-form-meta" style={{ marginBottom: 0 }}>
                  <label
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 8,
                      fontSize: 12,
                      fontWeight: 600,
                      color: "#274467",
                    }}
                  >
                    <input
                      type="checkbox"
                      style={{
                        width: 16,
                        height: 16,
                        marginTop: 2,
                        flex: "none",
                      }}
                      checked={checked}
                      disabled={
                        pending ||
                        unknown ||
                        cancellationLocked ||
                        fulfillmentLocked
                      }
                      onChange={(event) => setChecked(event.target.checked)}
                    />
                    Tôi đã kiểm tra và chuẩn bị đủ hàng thực tế tại quầy
                  </label>
                  <div style={{ marginTop: 10 }}>
                    <button
                      type="button"
                      className="gm-primary"
                      disabled={
                        !checked ||
                        pending ||
                        unknown ||
                        cancellationLocked ||
                        fulfillmentLocked
                      }
                      onClick={() => {
                        if (
                          busy.current ||
                          unknown ||
                          cancellationLocked ||
                          fulfillmentLocked
                        )
                          return;
                        const next = {
                          id: row.id,
                          version: row.version,
                          key: crypto.randomUUID(),
                        };
                        command.current = next;
                        void send(next);
                      }}
                    >
                      Xác nhận đã chuẩn bị
                    </button>
                  </div>
                </div>
              )}
              {row.permittedActions.prepareBlockedReason ===
                "ORDER_INTEGRITY_ERROR" && (
                <p role="alert" className="gm-form-alert">
                  Dữ liệu đơn cần đối chiếu trước khi thao tác.
                </p>
              )}
              <fieldset
                disabled={cancellationLocked || pending || unknown}
                style={{ margin: 0, padding: 0, border: 0 }}
              >
                <OrderFulfillment
                  key={row.id}
                  order={row}
                  expired={expired}
                  onLockedChange={setFulfillmentLocked}
                  onConflict={async (message) => {
                    setError(message);
                    await refresh(row.id);
                  }}
                  onCompleted={async (result) => {
                    setError("");
                    setSuccess(
                      `Đã bàn giao đủ sản phẩm lúc ${orderDate(result.fulfilledAt)} · Nhân viên: ${result.fulfilledBy}.`,
                    );
                    await refresh(result.id);
                  }}
                />
              </fieldset>
            </div>
          </div>
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              disabled={
                pending || unknown || fulfillmentLocked || cancellationLocked
              }
              onClick={() => {
                setRow(null);
                setChecked(false);
                setError("");
              }}
            >
              Đóng
            </button>
            <button
              type="button"
              className="secondary"
              title="Tải lại đơn"
              disabled={
                pending || unknown || fulfillmentLocked || cancellationLocked
              }
              onClick={() => void open(row.id)}
            >
              <Icon name="retry" label="Tải lại đơn" />
            </button>
            <OrderCancellation
              key={`cancel:${row.id}`}
              order={row}
              dialog
              disabled={pending || unknown || fulfillmentLocked}
              onLockedChange={setCancellationLocked}
              onChanged={async () => {
                setRow(await ordersApi.detail(row.id));
                setRevision((value) => value + 1);
              }}
            />
          </div>
        </WorkspaceDialog>
      )}
      <div className="gm-desk-list">
        <FilterBar
          actions={
            <button
              type="button"
              className="secondary"
              title="Tải lại danh sách"
              disabled={loading || pending || unknown}
              onClick={() => {
                setError("");
                setRevision((value) => value + 1);
              }}
            >
              <Icon name="retry" label="Tải lại danh sách" />
            </button>
          }
          onSubmit={apply}
          search={
            <SearchField
              label="Tìm đơn hàng"
              placeholder="Mã đơn hoặc người nhận"
              value={filter.q}
              maxLength={120}
              onChange={(event) =>
                setFilter({ ...filter, q: event.target.value })
              }
            />
          }
          onCancel={() => setFilter((current) => ({ ...query, q: current.q }))}
          disabled={
            pending || unknown || cancellationLocked || fulfillmentLocked
          }
        >
          <label>
            Kênh
            <select
              value={filter.channel}
              onChange={(event) =>
                setFilter({ ...filter, channel: event.target.value })
              }
            >
              <option value="WEBSITE">Website</option>
              <option value="POS">Tại quầy</option>
              <option value="">Tất cả</option>
            </select>
          </label>
          <label>
            Trạng thái đơn
            <select
              value={filter.status}
              onChange={(event) =>
                setFilter({ ...filter, status: event.target.value })
              }
            >
              <option value="">Tất cả</option>
              {Object.entries(orderStatus).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Thanh toán
            <select
              value={filter.transactionStatus}
              onChange={(event) =>
                setFilter({ ...filter, transactionStatus: event.target.value })
              }
            >
              <option value="">Tất cả</option>
              {Object.entries(transactionStatus).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            ID hội viên
            <input
              value={filter.memberId}
              onChange={(event) =>
                setFilter({ ...filter, memberId: event.target.value })
              }
            />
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
          <p>Ngày Việt Nam; để trống dùng 30 ngày gần nhất, tối đa 366 ngày.</p>
        </FilterBar>
        <div
          className="gm-viewport-list"
          ref={listRef}
          aria-busy={loading || undefined}
        >
          {loading && (
            <p className="sr-only" role="status">
              Đang tải đơn…
            </p>
          )}
          <div className="puzzler-scroll">
            {!loading && data?.items.length === 0 && (
              <PuzzlerEmpty>
                <p>Không có đơn phù hợp.</p>
              </PuzzlerEmpty>
            )}
            <table className="puzzler-table puzzler-rows-56">
              <PuzzlerColGroup
                widths={["28%", "12%", "18%", "17%", "15%", "10%"]}
              />
              <thead>
                <tr>
                  <th>Đơn hàng</th>
                  <th>Kênh</th>
                  <th>Trạng thái</th>
                  <th>Thanh toán</th>
                  <th>Tổng tiền</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((item) => (
                  <tr key={item.id}>
                    {/* Tên hàng làm dòng chính, mã đơn chữ nhỏ bên dưới (giống danh sách của Member). Server cũ chưa có itemsSummary thì chỉ hiện mã. */}
                    <td>
                      <strong>{item.code}</strong>
                      {item.itemsSummary && (
                        <small
                          className="jk-table-date"
                          title={item.itemsSummary}
                        >
                          {item.itemsSummary}
                        </small>
                      )}
                    </td>
                    <td>
                      <StatusChip
                        tone={item.channel === "WEBSITE" ? "info" : "neutral"}
                      >
                        {item.channel === "WEBSITE" ? "Website" : "Tại quầy"}
                      </StatusChip>
                    </td>
                    <td>
                      <StatusChip tone={orderTone(item.status)}>
                        {orderStatus[item.status]}
                      </StatusChip>
                      {item.expired &&
                        item.reservationState === "HELD" &&
                        ["PENDING", "CONFIRMED"].includes(item.status) && (
                          <small className="jk-table-date">
                            Hết hạn, chờ xử lý hủy
                          </small>
                        )}
                    </td>
                    <td>
                      <StatusChip tone={txTone(item.transactionStatus)}>
                        {item.transactionStatus
                          ? transactionStatus[item.transactionStatus]
                          : "Cần đối chiếu"}
                      </StatusChip>
                    </td>
                    <td>
                      {item.total === null ? "—" : orderMoney(item.total)}
                    </td>
                    <td>
                      <button
                        type="button"
                        disabled={
                          pending ||
                          unknown ||
                          cancellationLocked ||
                          fulfillmentLocked
                        }
                        aria-label={`Xem chi tiết ${item.code}`}
                        className="gm-row-link"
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
            busy={loading || !data || pending || unknown}
            label="Phân trang đơn hàng"
            onPage={(page) => setQuery((current) => ({ ...current, page }))}
          />
        </div>
      </div>
      {pending && <p role="status">Đang xử lý yêu cầu…</p>}
      {unknown && (
        <section>
          <p>
            Chưa xác định kết quả. Giữ nguyên khóa {command.current?.key}; tra
            cứu chưa thấy không chứng minh thao tác thất bại.
          </p>
          <button
            type="button"
            disabled={pending}
            onClick={() => void lookup()}
          >
            Tra cứu kết quả
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => command.current && void send(command.current)}
          >
            Gửi lại cùng yêu cầu
          </button>
        </section>
      )}
    </section>
  );
}
