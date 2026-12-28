// Tầng giao diện – trang: danh sách tồn kho.
import { FilterBar } from '../../components/FilterBar';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { Icon } from '../../components/Icon';
import { useEffect, useState, type FormEvent } from 'react';
import { useViewportList, withListLimit } from '../../components/useViewportList';
import { shopApi, type PublicCategory } from '../shop/shop.api';
import { formatDelta, MOVEMENT_KINDS, MovementDetailDialog, movementKindLabel } from './InventoryDetail';
import { inventoryApi, inventoryError, inventoryNumber, inventoryState, type InventoryBalance, type InventoryQuery, type MovementPage, type MovementQuery } from './inventory.api';
import type { StockPage } from '../stock/stock-receipts.api';
import { stockDate } from '../stock/stock-receipts.api';

// Trang tồn kho: danh sách sản phẩm và tab biến động.
export function InventoryPage() {
  const [q, setQ] = useState(""),
    [categoryId, setCategoryId] = useState(""),
    [productStatus, setProductStatus] = useState(""),
    [stockState, setStockState] = useState("");
  const [query, setQuery] = useState<InventoryQuery>({ page: 1, limit: 20 }),
    [revision, setRevision] = useState(0);
  const [data, setData] = useState<
      StockPage<InventoryBalance> & { asOf: string }
    >(),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const [balanceModal, setBalanceModal] = useState<InventoryBalance | null>(
    null,
  );
  const [selectedProduct, setSelectedProduct] =
    useState<InventoryBalance | null>(null);
  const [movementSearch, setMovementSearch] = useState("");
  const [tab, setTab] = useState<"balance" | "movement">("balance");
  const [categoryRevision, setCategoryRevision] = useState(0);
  const [categories, setCategories] = useState<PublicCategory[]>();
  const [categoryError, setCategoryError] = useState("");

  useEffect(() => {
    if (!categoryRevision) return;
    const controller = new AbortController();
    setCategoryError("");
    async function loadCategories() {
      const first = await shopApi.listCategories(1, controller.signal);
      const items = [...first.items];
      for (
        let page = 2;
        page <= first.totalPages && !controller.signal.aborted;
        page++
      ) {
        const next = await shopApi.listCategories(page, controller.signal);
        items.push(...next.items);
      }
      if (!controller.signal.aborted) setCategories(items);
    }
    void loadCategories().catch((failure) => {
      if (!controller.signal.aborted) setCategoryError(inventoryError(failure));
    });
    return () => controller.abort();
  }, [categoryRevision]);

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
    inventoryApi
      .list(withListLimit(query, limit), controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(inventoryError(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, revision, ready, limit]);

  // Refresh when returning from posting a receipt in another tab/window.
  useEffect(() => {
    const refresh = () => setRevision((value) => value + 1);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  function filter(event: FormEvent) {
    event.preventDefault();
    setQuery({
      q: q.trim(),
      categoryId: categoryId.trim(),
      productStatus,
      stockState,
      page: 1,
      limit: 20,
    });
  }

  function openMovementsFor(product: InventoryBalance) {
    setBalanceModal(null);
    setSelectedProduct(product);
    setMovementSearch(product.sku);
    setTab("movement");
  }

  return (
    <section>
      <h2>Tra cứu tồn kho</h2>
      <div className="jk-desk-tabs" role="group" aria-label="Tra cứu tồn kho">
        <button
          type="button"
          aria-pressed={tab === "balance"}
          onClick={() => setTab("balance")}
        >
          Số dư
        </button>
        <button
          type="button"
          aria-pressed={tab === "movement"}
          onClick={() => setTab("movement")}
        >
          Biến động
        </button>
      </div>

      <div className="gm-desk-list" hidden={tab !== "balance"}>
        <FilterBar
          actions={
            <button
              type="button"
              className="secondary"
              title="Tải lại kho"
              disabled={loading}
              onClick={() => setRevision((value) => value + 1)}
            >
              <Icon name="retry" label="Tải lại kho" />
            </button>
          }
          onSubmit={filter}
          onCancel={() => {
            setCategoryId(query.categoryId ?? "");
            setProductStatus(query.productStatus ?? "");
            setStockState(query.stockState ?? "");
          }}
          search={
            <SearchField
              label="Tìm SKU / tên sản phẩm"
              placeholder="SKU hoặc tên sản phẩm"
              value={q}
              maxLength={120}
              onChange={(event) => setQ(event.target.value)}
            />
          }
        >
          <label>
            Chọn danh mục theo tên
            <select
              value={
                categories?.some((item) => item.id === categoryId)
                  ? categoryId
                  : ""
              }
              onFocus={() => {
                if (!categoryRevision) setCategoryRevision(1);
              }}
              onChange={(event) => setCategoryId(event.target.value)}
            >
              <option value="">Tất cả</option>
              {categories?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          {categoryRevision > 0 && !categories && !categoryError && (
            <p role="status">Đang tải danh mục…</p>
          )}
          {categoryError && (
            <p role="alert">
              {categoryError}{" "}
              <button
                type="button"
                onClick={() => setCategoryRevision((value) => value + 1)}
              >
                Tải lại danh mục
              </button>
            </p>
          )}
          <label>
            Mã danh mục
            <input
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
            />
            <small>Có thể nhập ID của danh mục ngừng bán.</small>
          </label>
          <label>
            Trạng thái sản phẩm
            <select
              value={productStatus}
              onChange={(event) => setProductStatus(event.target.value)}
            >
              <option value="">Tất cả</option>
              <option value="ACTIVE">Đang bán</option>
              <option value="INACTIVE">Ngừng bán</option>
            </select>
          </label>
          <label>
            Tình trạng tồn
            <select
              value={stockState}
              onChange={(event) => setStockState(event.target.value)}
            >
              <option value="">Tất cả</option>
              <option value="IN_STOCK">Còn khả dụng</option>
              <option value="OUT_OF_STOCK">Hết khả dụng</option>
              <option value="ERROR">Dữ liệu lỗi</option>
            </select>
          </label>
        </FilterBar>
        <div
          className="gm-viewport-list"
          ref={listRef}
          aria-busy={loading || undefined}
        >
          {loading && (
            <p className="sr-only" role="status">
              Đang tải tồn kho…
            </p>
          )}
          {error && (
            <p role="alert">
              {error}{" "}
              <button
                type="button"
                onClick={() => setRevision((value) => value + 1)}
              >
                Thử lại
              </button>
            </p>
          )}
          {!error && (
            <>
              <div className="puzzler-scroll">
                {!loading && data?.items.length === 0 && (
                  <PuzzlerEmpty>
                    <p>Không có sản phẩm phù hợp.</p>
                  </PuzzlerEmpty>
                )}
                <table className="puzzler-table">
                  <PuzzlerColGroup
                    widths={[
                      "10%",
                      "16%",
                      "13%",
                      "11%",
                      "8%",
                      "7%",
                      "8%",
                      "7%",
                      "20%",
                    ]}
                  />
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Sản phẩm</th>
                      <th>Trạng thái bán</th>
                      <th>Dữ liệu kho</th>
                      <th>Tồn thực tế</th>
                      <th>Đã giữ</th>
                      <th>Khả dụng</th>
                      <th>Phiên bản</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data?.items.map((row) => (
                      <tr key={row.productId}>
                        <td>{row.sku}</td>
                        <td>{row.name}</td>
                        <td>
                          <StatusChip
                            tone={row.effectiveActive ? "good" : "neutral"}
                          >
                            {row.effectiveActive
                              ? "Được bán"
                              : "Đang ngừng bán"}
                          </StatusChip>
                        </td>
                        <td>
                          <StatusChip
                            tone={
                              row.inventoryState === "VALID" ? "good" : "bad"
                            }
                          >
                            {inventoryState(row.inventoryState)}
                          </StatusChip>
                        </td>
                        <td>{inventoryNumber(row.onHand)}</td>
                        <td>{inventoryNumber(row.reserved)}</td>
                        <td>{inventoryNumber(row.available)}</td>
                        <td>{inventoryNumber(row.version)}</td>
                        <td>
                          <div className="gm-row-actions">
                            <button
                              type="button"
                              className="gm-row-link"
                              aria-label={`Xem số dư ${row.sku}`}
                              onClick={() => setBalanceModal(row)}
                            >
                              Xem <Icon name="next" />
                            </button>
                            <button
                              type="button"
                              className="gm-row-link"
                              aria-label={`Xem biến động ${row.sku}`}
                              onClick={() => openMovementsFor(row)}
                            >
                              Xem biến động <Icon name="next" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    <PuzzlerBlanks
                      columns={9}
                      count={(limit ?? 5) - (data?.items.length ?? 0)}
                      loading={loading && !data}
                    />
                  </tbody>
                </table>
              </div>
              <PuzzlerPagination
                page={data?.page ?? query.page}
                totalPages={data?.totalPages ?? 1}
                busy={loading || !data}
                label="Phân trang tồn kho"
                onPage={(page) => setQuery((current) => ({ ...current, page }))}
              />
            </>
          )}
        </div>
      </div>

      {balanceModal && (
        <WorkspaceDialog
          title={`Chi tiết · ${balanceModal.sku}`}
          onClose={() => setBalanceModal(null)}
        >
          <dl className="gm-facts">
            <div>
              <dt>SKU</dt>
              <dd>{balanceModal.sku}</dd>
            </div>
            <div>
              <dt>Sản phẩm</dt>
              <dd>{balanceModal.name}</dd>
            </div>
            <div>
              <dt>Trạng thái bán</dt>
              <dd>
                <StatusChip
                  tone={balanceModal.effectiveActive ? "good" : "neutral"}
                >
                  {balanceModal.effectiveActive ? "Được bán" : "Đang ngừng bán"}
                </StatusChip>
              </dd>
            </div>
            <div>
              <dt>Dữ liệu kho</dt>
              <dd>
                <StatusChip
                  tone={
                    balanceModal.inventoryState === "VALID" ? "good" : "bad"
                  }
                >
                  {inventoryState(balanceModal.inventoryState)}
                </StatusChip>
              </dd>
            </div>
            <div>
              <dt>Tồn thực tế</dt>
              <dd>{inventoryNumber(balanceModal.onHand)}</dd>
            </div>
            <div>
              <dt>Đang giữ</dt>
              <dd>{inventoryNumber(balanceModal.reserved)}</dd>
            </div>
            <div>
              <dt>Khả dụng</dt>
              <dd>{inventoryNumber(balanceModal.available)}</dd>
            </div>
            <div>
              <dt>Phiên bản kho</dt>
              <dd>{inventoryNumber(balanceModal.version)}</dd>
            </div>
            <div className="gm-facts-wide">
              <dt>Thời điểm đọc</dt>
              <dd>{stockDate(balanceModal.asOf)}</dd>
            </div>
          </dl>
          {balanceModal.inventoryState !== "VALID" && (
            <p role="alert">
              Dữ liệu kho cần đối chiếu. Chưa xác định khả dụng; không quy số dư
              thiếu về 0.
            </p>
          )}
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => setBalanceModal(null)}
            >
              Đóng
            </button>
            <button
              type="button"
              className="gm-primary"
              onClick={() => openMovementsFor(balanceModal)}
            >
              Biến động SKU
            </button>
          </div>
        </WorkspaceDialog>
      )}

      {tab === "movement" && (
        <InventoryMovementTab
          selectedProduct={selectedProduct}
          onSelectProduct={(product) => {
            setSelectedProduct(product);
            if (product) setMovementSearch(product.sku);
          }}
          searchInput={movementSearch}
          onSearchInputChange={setMovementSearch}
          revision={revision}
        />
      )}
    </section>
  );
}

// Tab biến động: chọn sản phẩm và khoảng ngày cần xem.
function InventoryMovementTab({
  selectedProduct,
  onSelectProduct,
  searchInput,
  onSearchInputChange,
  revision,
}: {
  selectedProduct: InventoryBalance | null;
  onSelectProduct: (product: InventoryBalance | null) => void;
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  revision: number;
}) {
  const [fromDate, setFromDate] = useState(""),
    [toDate, setToDate] = useState(""),
    [kind, setKind] = useState("");
  const [filterQuery, setFilterQuery] = useState<
    Omit<MovementQuery, "page" | "limit">
  >({});
  const [reload, setReload] = useState(0);

  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchedTerm, setSearchedTerm] = useState("");
  const [candidates, setCandidates] = useState<InventoryBalance[]>([]);

  // Clear candidate list whenever a product is externally selected (e.g. from Số dư tab).
  useEffect(() => {
    if (selectedProduct) {
      setCandidates([]);
      setSearchError("");
      setSearchedTerm("");
    }
  }, [selectedProduct]);

  async function handleSearch(keyword: string) {
    const trimmed = keyword.trim();
    setSearchError("");
    if (!trimmed) {
      onSelectProduct(null);
      setCandidates([]);
      setSearchedTerm("");
      return;
    }
    setSearching(true);
    setSearchedTerm(trimmed);
    try {
      const result = await inventoryApi.list({
        q: trimmed,
        page: 1,
        limit: 10,
      });
      const exact = result.items.find(
        (item) => item.sku.toLowerCase() === trimmed.toLowerCase(),
      );
      if (exact) {
        setCandidates([]);
        onSelectProduct(exact);
      } else if (result.items.length === 1) {
        setCandidates([]);
        onSelectProduct(result.items[0]);
      } else {
        setCandidates(result.items);
        onSelectProduct(null);
      }
    } catch (failure) {
      setSearchError(inventoryError(failure));
      setCandidates([]);
      onSelectProduct(null);
    } finally {
      setSearching(false);
    }
  }

  function handleFilterSubmit(
    event: FormEvent<HTMLFormElement>,
    fromDialog: boolean,
  ) {
    event.preventDefault();
    if (fromDialog) {
      setFilterQuery({ fromDate, toDate, kind: kind.trim() });
      return;
    }
    void handleSearch(searchInput);
  }

  return (
    <div className="gm-desk-list">
      <FilterBar
        actions={
          <button
            type="button"
            className="secondary"
            title="Tải lại biến động"
            disabled={!selectedProduct || searching}
            onClick={() => setReload((value) => value + 1)}
          >
            <Icon name="retry" label="Tải lại biến động" />
          </button>
        }
        onSubmit={handleFilterSubmit}
        onCancel={() => {
          setFromDate(filterQuery.fromDate ?? "");
          setToDate(filterQuery.toDate ?? "");
          setKind(filterQuery.kind ?? "");
        }}
        search={
          <SearchField
            label="Tìm SKU / tên hàng hóa"
            placeholder="Nhập mã SKU hoặc tên hàng hóa"
            value={searchInput}
            maxLength={120}
            onChange={(event) => onSearchInputChange(event.target.value)}
          />
        }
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

      {searching && (
        <p role="status" className="gm-movement-empty">
          Đang tìm hàng hóa…
        </p>
      )}
      {searchError && (
        <p role="alert" className="gm-movement-empty">
          {searchError}
        </p>
      )}

      {!searching &&
        !searchError &&
        !selectedProduct &&
        candidates.length > 0 && (
          <div className="gm-movement-candidates">
            <p className="gm-movement-hint">
              Tìm thấy {candidates.length} hàng hóa phù hợp. Chọn hàng hóa để
              xem sổ biến động:
            </p>
            <div className="puzzler-scroll">
              <table className="puzzler-table">
                <PuzzlerColGroup widths={["16%", "34%", "22%", "14%", "14%"]} />
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>Sản phẩm</th>
                    <th>Trạng thái bán</th>
                    <th>Khả dụng</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {candidates.map((item) => (
                    <tr key={item.productId}>
                      <td>{item.sku}</td>
                      <td>{item.name}</td>
                      <td>
                        <StatusChip
                          tone={item.effectiveActive ? "good" : "neutral"}
                        >
                          {item.effectiveActive ? "Được bán" : "Đang ngừng bán"}
                        </StatusChip>
                      </td>
                      <td>{inventoryNumber(item.available)}</td>
                      <td>
                        <button
                          type="button"
                          className="gm-row-link"
                          aria-label={`Chọn ${item.sku}`}
                          onClick={() => {
                            setCandidates([]);
                            onSelectProduct(item);
                          }}
                        >
                          Chọn <Icon name="next" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

      {!searching &&
        !searchError &&
        !selectedProduct &&
        candidates.length === 0 && (
          <div className="gm-movement-empty">
            {searchedTerm ? (
              <p>
                Không tìm thấy hàng hóa phù hợp với từ khóa “{searchedTerm}”.
              </p>
            ) : (
              <p>
                Nhập mã SKU hoặc tên hàng hóa ở ô tìm kiếm phía trên để chọn
                hàng hóa cần xem biến động.
              </p>
            )}
          </div>
        )}

      {selectedProduct && (
        <InventoryMovementList
          key={selectedProduct.productId}
          product={selectedProduct}
          filterQuery={filterQuery}
          revision={revision}
          reload={reload}
          onClear={() => {
            onSelectProduct(null);
            onSearchInputChange("");
            setCandidates([]);
            setSearchedTerm("");
          }}
        />
      )}
    </div>
  );
}

// Bảng biến động kho của sản phẩm đã chọn.
function InventoryMovementList({
  product,
  filterQuery,
  revision,
  reload,
  onClear,
}: {
  product: InventoryBalance;
  filterQuery: Omit<MovementQuery, "page" | "limit">;
  revision: number;
  reload: number;
  onClear: () => void;
}) {
  const [balance, setBalance] = useState<InventoryBalance>(product);
  const [page, setPage] = useState(1);
  const [history, setHistory] = useState<MovementPage>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [movementId, setMovementId] = useState<string | null>(null);

  useEffect(() => {
    setPage(1);
  }, [filterQuery.fromDate, filterQuery.toDate, filterQuery.kind]);

  useEffect(() => {
    const controller = new AbortController();
    inventoryApi
      .detail(product.productId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setBalance(result);
      })
      .catch(() => {
        /* Keep last known balance snapshot */
      });
    return () => controller.abort();
  }, [product.productId, revision, reload]);

  const { listRef, limit, ready } = useViewportList(
    () => setPage((current) => (current === 1 ? current : 1)),
    { rowHeight: 42, headerHeight: 39 },
  );

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setMovementId(null);
    inventoryApi
      .history(
        product.productId,
        withListLimit({ ...filterQuery, page, limit: 20 }, limit),
        controller.signal,
      )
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
  }, [product.productId, filterQuery, page, revision, reload, ready, limit]);

  return (
    <>
      <div className="gm-movement-summary">
        <div>
          <strong>
            {balance.sku} · {balance.name}
          </strong>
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
        </div>
        <button type="button" className="gm-row-link" onClick={onClear}>
          Đổi hàng hóa
        </button>
      </div>
      {balance.inventoryState !== "VALID" && (
        <p role="alert" className="gm-movement-alert">
          Dữ liệu kho cần đối chiếu. Chưa xác định khả dụng; không quy số dư
          thiếu về 0.
        </p>
      )}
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
              page={page}
              totalPages={history?.totalPages ?? 1}
              busy={loading || !history}
              label="Phân trang biến động kho"
              onPage={setPage}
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
    </>
  );
}
