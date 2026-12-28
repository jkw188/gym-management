// Tầng giao diện – trang: danh sách phiếu xuất kho.
import { FilterBar } from '../../components/FilterBar';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { Icon } from '../../components/Icon';
import { useEffect, useState, type FormEvent } from 'react';
import { useViewportList, withListLimit } from '../../components/useViewportList';
import { useSearchParams } from 'react-router-dom';
import { StockDocumentEditor, stockIssue } from './StockDocumentEditor';
import { stockDate, stockMoney, type Receipt, type ReceiptSummary, type StockPage } from './stock-receipts.api';
import { stockIssuesApi } from './stock-issues.api';

// Trang phiếu xuất kho; có documentId trên địa chỉ thì mở sẵn phiếu đó.
export function StockIssuesPage() {
  const [search] = useSearchParams(),
    sourceId = search.get("documentId");
  const [q, setQ] = useState(""),
    [status, setStatus] = useState(""),
    [fromDate, setFromDate] = useState(""),
    [toDate, setToDate] = useState("");
  const [query, setQuery] = useState({
    q: "",
    status: "",
    fromDate: "",
    toDate: "",
    page: 1,
    limit: 20,
  });
  const [data, setData] = useState<StockPage<ReceiptSummary>>(),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const [revision, setRevision] = useState(0),
    [editor, setEditor] = useState<Receipt | "new" | null>(null),
    [opening, setOpening] = useState(false);
  useEffect(() => {
    if (!sourceId) return;
    const controller = new AbortController();
    setOpening(true);
    setError("");
    stockIssuesApi
      .detail(sourceId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setEditor(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(stockIssue(failure).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setOpening(false);
      });
    return () => controller.abort();
  }, [sourceId]);
  const { listRef, limit, ready } = useViewportList(
    () =>
      setQuery((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      ),
    { rowHeight: 56 },
  );
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    stockIssuesApi
      .list(withListLimit(query, limit), controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(stockIssue(failure).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, revision, ready, limit]);
  function filter(event: FormEvent) {
    event.preventDefault();
    setQuery({ q: q.trim(), status, fromDate, toDate, page: 1, limit: 20 });
  }
  async function open(id: string) {
    if (opening) return;
    setOpening(true);
    setError("");
    try {
      setEditor(await stockIssuesApi.detail(id));
    } catch (failure) {
      setError(stockIssue(failure).message);
    } finally {
      setOpening(false);
    }
  }
  return (
    <section>
      <h2>Phiếu xuất ngoài bán hàng</h2>
      {editor && (
        <WorkspaceDialog
          wide
          title={
            editor === "new"
              ? "Tạo phiếu xuất kho"
              : `Phiếu xuất · ${editor.code}`
          }
          onClose={() => setEditor(null)}
        >
          <StockDocumentEditor
            issue
            initial={editor === "new" ? undefined : editor}
            onClose={() => setEditor(null)}
            onChanged={() => setRevision((value) => value + 1)}
          />
        </WorkspaceDialog>
      )}
      <div className="gm-desk-list">
        <FilterBar
          onSubmit={filter}
          onCancel={() => {
            setStatus(query.status);
            setFromDate(query.fromDate);
            setToDate(query.toDate);
          }}
          search={
            <SearchField
              label="Tìm mã phiếu / chứng từ"
              placeholder="Mã phiếu hoặc chứng từ"
              value={q}
              maxLength={120}
              onChange={(event) => setQ(event.target.value)}
            />
          }
          disabled={opening}
          actions={
            <>
              <button
                type="button"
                className="secondary"
                title="Tải lại danh sách"
                disabled={loading || opening}
                onClick={() => setRevision((value) => value + 1)}
              >
                <Icon name="retry" label="Tải lại danh sách" />
              </button>
              <button
                type="button"
                className="gm-primary"
                disabled={opening}
                onClick={() => setEditor("new")}
              >
                Tạo phiếu xuất
              </button>
            </>
          }
        >
          <label>
            Trạng thái
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="">Tất cả</option>
              <option value="DRAFT">Nháp</option>
              <option value="POSTED">Đã ghi sổ</option>
            </select>
          </label>
          <label>
            Từ ngày
            <input
              type="date"
              value={fromDate}
              onChange={(event) => setFromDate(event.target.value)}
            />
          </label>
          <label>
            Đến ngày
            <input
              type="date"
              value={toDate}
              onChange={(event) => setToDate(event.target.value)}
            />
          </label>
          <p>
            Để trống dùng 30 ngày gần nhất. Ngày theo Việt Nam, tối đa 366 ngày.
          </p>
        </FilterBar>
        <div
          className="gm-viewport-list"
          ref={listRef}
          aria-busy={loading || opening || undefined}
        >
          {loading && (
            <p className="sr-only" role="status">
              Đang tải phiếu xuất…
            </p>
          )}
          {opening && (
            <p className="sr-only" role="status">
              Đang mở phiếu…
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {!error && (
            <>
              <div className="puzzler-scroll">
                {!loading && data?.items.length === 0 && (
                  <PuzzlerEmpty>
                    <p>Không có phiếu xuất phù hợp.</p>
                  </PuzzlerEmpty>
                )}
                <table className="puzzler-table puzzler-rows-56">
                  <PuzzlerColGroup
                    widths={["28%", "20%", "18%", "22%", "12%"]}
                  />
                  <thead>
                    <tr>
                      <th>Phiếu / chứng từ</th>
                      <th>Trạng thái</th>
                      <th>Tổng giá ghi nhận</th>
                      <th>Ngày lập</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data?.items.map((row) => (
                      <tr key={row.id}>
                        <td>
                          {row.code}
                          <br />
                          {row.sourceReference}
                        </td>
                        <td>
                          <StatusChip
                            tone={row.status === "POSTED" ? "good" : "warn"}
                          >
                            {row.status === "POSTED"
                              ? "Đã ghi sổ"
                              : "Nháp chưa trừ tồn"}
                          </StatusChip>
                        </td>
                        <td>{stockMoney(row.totalCost)}</td>
                        <td>{stockDate(row.createdAt)}</td>
                        <td>
                          <button
                            type="button"
                            className="gm-row-link"
                            aria-label={`Mở ${row.code}`}
                            disabled={opening}
                            onClick={() => void open(row.id)}
                          >
                            Xem <Icon name="next" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    <PuzzlerBlanks
                      columns={5}
                      count={(limit ?? 5) - (data?.items.length ?? 0)}
                      loading={loading && !data}
                    />
                  </tbody>
                </table>
              </div>
              <PuzzlerPagination
                page={query.page}
                totalPages={data?.totalPages ?? 1}
                busy={loading || opening || !data}
                label="Phân trang phiếu xuất"
                onPage={(page) => setQuery((current) => ({ ...current, page }))}
              />
            </>
          )}
        </div>
      </div>
    </section>
  );
}
