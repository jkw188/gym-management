// Tầng giao diện: hộp chi tiết tồn kho của một sản phẩm và lịch sử biến động.
import { useEffect, useState, type FormEvent } from 'react';
import { FilterBar } from '../../components/FilterBar';
import { Icon } from '../../components/Icon';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { StatusChip } from '../../components/StatusChip';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { useViewportList, withListLimit } from '../../components/useViewportList';
import { Link, useLocation } from 'react-router-dom';
import { stockDate } from '../stock/stock-receipts.api';
import { inventoryApi, inventoryError, inventoryNumber, inventoryState, type InventoryBalance, type Movement, type MovementPage, type MovementQuery } from './inventory.api';

export const MOVEMENT_KINDS: ReadonlyArray<readonly [string, string]> = [
  ["RECEIPT_POST", "Nhập kho"],
  ["ISSUE_POST", "Xuất kho"],
  ["ADJUSTMENT_POST", "Kiểm kê / điều chỉnh"],
  ["ORDER_RESERVE", "Giữ hàng đơn bán"],
  ["ORDER_RELEASE", "Nhả giữ hàng đơn hủy"],
  ["ORDER_FULFILL", "Bàn giao đơn hàng"],
  ["RETURN_RECEIVE", "Nhận hàng trả"],
];

const MOVEMENT_KIND_MAP = new Map<string, string>(MOVEMENT_KINDS);

export function movementKindLabel(kind: string): string {
  return MOVEMENT_KIND_MAP.get(kind) ?? kind;
}

export function formatDelta(value: number): string {
  if (value > 0) return `+${inventoryNumber(value)}`;
  return inventoryNumber(value);
}

// Hộp chi tiết tồn kho của một sản phẩm.
export function InventoryDetail({
  productId,
  revision,
  onClose,
}: {
  productId: string;
  revision: number;
  onClose: () => void;
}) {
  const [balance, setBalance] = useState<InventoryBalance>(),
    [balanceError, setBalanceError] = useState(""),
    [balanceLoading, setBalanceLoading] = useState(true);
  const [fromDate, setFromDate] = useState(""),
    [toDate, setToDate] = useState(""),
    [kind, setKind] = useState("");
  const [query, setQuery] = useState<MovementQuery>({ page: 1, limit: 20 }),
    [reload, setReload] = useState(0);
  const [history, setHistory] = useState<MovementPage>(),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [movementId, setMovementId] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setBalanceLoading(true);
    setBalanceError("");
    inventoryApi
      .detail(productId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setBalance(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setBalanceError(inventoryError(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setBalanceLoading(false);
      });
    return () => controller.abort();
  }, [productId, revision, reload]);
  const { listRef, limit, ready } = useViewportList(
    () =>
      setQuery((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      ),
    { rowHeight: 42, headerHeight: 39 },
  );
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setMovementId(null);
    inventoryApi
      .history(productId, withListLimit(query, limit), controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setHistory(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(inventoryError(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [productId, query, revision, reload, ready, limit]);
  function filter(event: FormEvent) {
    event.preventDefault();
    setQuery({ fromDate, toDate, kind: kind.trim(), page: 1, limit: 20 });
  }
  return (
    <section aria-label="Chi tiết kho" className="gm-desk-list">
      <div className="gm-movement-summary">
        <div>
          <strong>
            {balance
              ? `${balance.sku} · ${balance.name}`
              : "Số dư hiện tại và sổ biến động"}
          </strong>
          {balance && (
            <span className="gm-movement-metrics">
              <StatusChip
                tone={balance.inventoryState === "VALID" ? "good" : "bad"}
              >
                {inventoryState(balance.inventoryState)}
              </StatusChip>
              <span>
                Tồn thực: <b>{inventoryNumber(balance.onHand)}</b>
              </span>
              <span>
                Đã giữ: <b>{inventoryNumber(balance.reserved)}</b>
              </span>
              <span>
                Khả dụng: <b>{inventoryNumber(balance.available)}</b>
              </span>
            </span>
          )}
        </div>
        <div className="gm-row-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Đóng chi tiết kho
          </button>
        </div>
      </div>
      {balanceLoading && !balance && (
        <p className="sr-only" role="status">
          Đang tải số dư hiện tại…
        </p>
      )}
      {balanceError && <p role="alert">{balanceError}</p>}
      {balance && balance.inventoryState !== "VALID" && (
        <p role="alert">
          Dữ liệu kho cần đối chiếu. Chưa xác định khả dụng; không quy số dư
          thiếu về 0.
        </p>
      )}
      <FilterBar
        actions={
          <button
            type="button"
            className="secondary"
            title="Tải lại chi tiết kho"
            disabled={loading || balanceLoading}
            onClick={() => setReload((value) => value + 1)}
          >
            <Icon name="retry" label="Tải lại chi tiết kho" />
          </button>
        }
        onSubmit={filter}
        onCancel={() => {
          setFromDate(query.fromDate ?? "");
          setToDate(query.toDate ?? "");
          setKind(query.kind ?? "");
        }}
      >
        <label>
          Từ ngày biến động
          <input
            type="date"
            value={fromDate}
            onChange={(event) => setFromDate(event.target.value)}
          />
        </label>
        <label>
          Đến ngày biến động
          <input
            type="date"
            value={toDate}
            onChange={(event) => setToDate(event.target.value)}
          />
        </label>
        <label>
          Loại biến động
          <select
            value={kind}
            onChange={(event) => setKind(event.target.value)}
          >
            <option value="">Tất cả</option>
            {MOVEMENT_KINDS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <small>
          Để trống dùng 30 ngày gần nhất; tối đa 366 ngày, theo giờ Việt Nam.
        </small>
      </FilterBar>
      <div
        className="gm-viewport-list"
        ref={listRef}
        aria-busy={loading || undefined}
      >
        {loading && (
          <p className="sr-only" role="status">
            Đang tải sổ biến động…
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {!error && (
          <>
            <div className="puzzler-scroll">
              {!loading && history?.items.length === 0 && (
                <PuzzlerEmpty>
                  <p>Chưa có biến động trong kỳ đã chọn.</p>
                </PuzzlerEmpty>
              )}
              <table className="puzzler-table">
                <PuzzlerColGroup
                  widths={["9%", "12%", "17%", "18%", "14%", "20%", "10%"]}
                />
                <thead>
                  <tr>
                    <th>Biến động</th>
                    <th>SKU</th>
                    <th>Ngày</th>
                    <th>Loại</th>
                    <th>Thay đổi</th>
                    <th>Chứng từ</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {history?.items.map((row) => (
                    <tr key={row.id}>
                      <td>#{row.sequence}</td>
                      <td>{row.skuSnapshot}</td>
                      <td>{stockDate(row.createdAt)}</td>
                      <td>{movementKindLabel(row.kind)}</td>
                      <td>
                        {formatDelta(row.onHandDelta)}
                        {row.reservedDelta !== 0
                          ? ` (giữ ${formatDelta(row.reservedDelta)})`
                          : ""}
                      </td>
                      <td>{row.sourceCode ?? row.sourceId}</td>
                      <td>
                        <button
                          type="button"
                          className="gm-row-link"
                          aria-label={`Xem biến động ${row.sequence}`}
                          onClick={() => setMovementId(row.id)}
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
              label="Phân trang biến động kho"
              onPage={(page) => setQuery((current) => ({ ...current, page }))}
            />
          </>
        )}
      </div>
      {movementId && (
        <MovementDetailDialog
          key={movementId}
          id={movementId}
          onClose={() => setMovementId(null)}
        />
      )}
    </section>
  );
}

// Hộp chi tiết một lần biến động kho, có liên kết tới phiếu gốc.
export function MovementDetailDialog({
  id,
  onClose,
}: {
  id: string;
  onClose: () => void;
}) {
  const [row, setRow] = useState<Movement>(),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [revision, setRevision] = useState(0);
  const location = useLocation();
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    inventoryApi
      .movement(id, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setRow(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(inventoryError(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, revision]);
  const home = location.pathname.startsWith("/admin/") ? "/admin" : "/staff";
  // Never navigate to an arbitrary server/client URL. The source endpoint checks its own permission.
  const source =
    row?.sourceType === "STOCK_RECEIPT" &&
    /^[a-f\d]{24}$/i.test(row.sourceId) &&
    row.sourcePath === `/stock-receipts/${row.sourceId}`
      ? `${home}/stock-receipts?documentId=${row.sourceId}`
      : home === "/admin" &&
          row?.sourceType === "STOCK_ISSUE" &&
          /^[a-f\d]{24}$/i.test(row.sourceId) &&
          row.sourcePath === `/stock-issues/${row.sourceId}`
        ? `/admin/stock-issues?documentId=${row.sourceId}`
        : home === "/admin" &&
            row?.sourceType === "STOCK_ADJUST" &&
            /^[a-f\d]{24}$/i.test(row.sourceId) &&
            row.sourcePath === `/stock-adjustments/${row.sourceId}`
          ? `/admin/stock-adjustments?documentId=${row.sourceId}`
          : null;
  return (
    <WorkspaceDialog
      title={row ? `Chi tiết · #${row.sequence}` : "Chi tiết biến động"}
      onClose={onClose}
    >
      {loading && <p role="status">Đang tải biến động…</p>}
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            type="button"
            className="secondary"
            onClick={() => setRevision((value) => value + 1)}
          >
            Thử lại
          </button>
        </p>
      )}
      {!loading && !error && row && (
        <>
          <dl className="gm-facts">
            <div>
              <dt>Biến động</dt>
              <dd>#{row.sequence}</dd>
            </div>
            <div>
              <dt>SKU</dt>
              <dd>{row.skuSnapshot}</dd>
            </div>
            <div className="gm-facts-wide">
              <dt>Sản phẩm</dt>
              <dd>{row.nameSnapshot}</dd>
            </div>
            <div>
              <dt>Giờ ghi nhận</dt>
              <dd>{stockDate(row.createdAt)}</dd>
            </div>
            <div>
              <dt>Loại</dt>
              <dd>{movementKindLabel(row.kind)}</dd>
            </div>
            <div>
              <dt>Thay đổi</dt>
              <dd>
                {formatDelta(row.onHandDelta)}
                {row.reservedDelta !== 0
                  ? ` (giữ ${formatDelta(row.reservedDelta)})`
                  : ""}
              </dd>
            </div>
            <div>
              <dt>Chứng từ</dt>
              <dd>{row.sourceCode ?? row.sourceId}</dd>
            </div>
            <div>
              <dt>Tồn trước</dt>
              <dd>
                {inventoryNumber(row.beforeOnHand)} (giữ{" "}
                {inventoryNumber(row.beforeReserved)})
              </dd>
            </div>
            <div>
              <dt>Tồn sau</dt>
              <dd>
                {inventoryNumber(row.afterOnHand)} (giữ{" "}
                {inventoryNumber(row.afterReserved)})
              </dd>
            </div>
          </dl>
          <div className="jk-dialog-actions">
            <button type="button" className="secondary" onClick={onClose}>
              Đóng
            </button>
            {source && (
              <Link className="button-link gm-primary" to={source}>
                Mở nghiệp vụ nguồn
              </Link>
            )}
          </div>
        </>
      )}
    </WorkspaceDialog>
  );
}
