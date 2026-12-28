// Tầng giao diện: form chung cho phiếu nhập và phiếu xuất kho.
import { stockIssuesApi, type IssueOperation, type StockIssue } from './stock-issues.api';
import { inventoryApi, inventoryNumber, type InventoryBalance } from '../inventory/inventory.api';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Icon } from '../../components/Icon';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerPagination } from '../../components/Puzzler';
import { StatusChip } from '../../components/StatusChip';
import { ApiError } from '../../api/client';
import { stockReceiptsApi, stockMoney, stockDate, type Receipt, type ReceiptInput, type ReceiptOperation, type ProductOption, type StockPage } from './stock-receipts.api';

export const stockIssue = (failure: unknown) =>
  failure instanceof ApiError
    ? failure
    : new ApiError(
        failure instanceof Error
          ? failure.message
          : "Không thể xử lý chứng từ kho",
      );
interface Line {
  productId: string;
  sku: string;
  name: string;
  quantity: string;
  unitCost: string;
  inactiveWarning: boolean;
}
interface Command {
  key: string;
  operation: ReceiptOperation | IssueOperation;
  input: ReceiptInput | { version: number };
  id?: string;
}
// Đổi các dòng của phiếu đã lưu thành dữ liệu cho ô nhập.
const formLines = (receipt?: Receipt): Line[] =>
  receipt?.items.map((item) => ({
    productId: item.productId,
    sku: item.skuSnapshot,
    name: item.nameSnapshot,
    quantity: String(item.quantity),
    unitCost: item.unitCost,
    inactiveWarning: item.inactiveWarning,
  })) ?? [];
const content = (reason: string, sourceReference: string, lines: Line[]) =>
  JSON.stringify({ reason, sourceReference, lines });

// Form phiếu kho: issue = true là phiếu xuất, ngược lại là phiếu nhập.
export function StockDocumentEditor({
  initial,
  onClose,
  onChanged,
  issue = false,
}: {
  issue?: boolean;
  initial?: StockIssue;
  onClose: () => void;
  onChanged: () => void;
}) {
  const api = issue ? stockIssuesApi : stockReceiptsApi;
  const [balances, setBalances] = useState<InventoryBalance[]>([]);
  const [postedPage, setPostedPage] = useState(1);
  const [row, setRow] = useState(initial),
    [reason, setReason] = useState(initial?.reason ?? ""),
    [sourceReference, setSourceReference] = useState(
      initial?.sourceReference ?? "",
    );
  const [lines, setLines] = useState<Line[]>(formLines(initial)),
    [baseline, setBaseline] = useState(
      content(
        initial?.reason ?? "",
        initial?.sourceReference ?? "",
        formLines(initial),
      ),
    );
  const [options, setOptions] = useState<StockPage<ProductOption>>(),
    [q, setQ] = useState(""),
    [page, setPage] = useState(1),
    [picked, setPicked] = useState("");
  const [pickerLoading, setPickerLoading] = useState(false),
    [pickerError, setPickerError] = useState(""),
    [pickerRevision, setPickerRevision] = useState(0);
  const [pending, setPending] = useState(false),
    [unknown, setUnknown] = useState(false),
    [error, setError] = useState<ApiError | null>(null);
  const [confirm, setConfirm] = useState(false),
    [success, setSuccess] = useState("");
  const busy = useRef(false),
    command = useRef<Command | null>(null);
  const posted = row?.status === "POSTED",
    dirty = content(reason, sourceReference, lines) !== baseline;
  const needsReload =
    error?.code === "VERSION_CONFLICT" ||
    (issue && error?.code === "INSUFFICIENT_AVAILABLE_STOCK");
  useEffect(() => {
    if (posted) return;
    const controller = new AbortController();
    setPickerLoading(true);
    setPickerError("");
    setPicked("");
    api
      .options({ q, page, limit: 20 }, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setOptions(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setPickerError(stockIssue(failure).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setPickerLoading(false);
      });
    return () => controller.abort();
  }, [q, page, pickerRevision, posted, api]);
  function load(receipt: Receipt) {
    setRow(receipt);
    setReason(receipt.reason);
    setSourceReference(receipt.sourceReference ?? "");
    setLines(formLines(receipt));
    setBaseline(
      content(
        receipt.reason,
        receipt.sourceReference ?? "",
        formLines(receipt),
      ),
    );
    setConfirm(false);
    setError(null);
  }
  async function finish(result: Receipt | { id: string }) {
    const fresh = "items" in result ? result : await api.detail(result.id);
    load(fresh);
    setUnknown(false);
    command.current = null;
    setSuccess(
      fresh.status === "POSTED"
        ? "Đã ghi sổ. Tồn kho đã được cập nhật."
        : "Đã lưu nháp. Tồn kho chưa thay đổi.",
    );
    onChanged();
  }
  async function send(next: Command) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    setSuccess("");
    try {
      const result = next.operation.endsWith("_POST")
        ? await api.post(
            next.id!,
            (next.input as { version: number }).version,
            next.key,
          )
        : await api.save(next.input as ReceiptInput, next.key, next.id);
      await finish(result);
    } catch (failure) {
      const issue = stockIssue(failure);
      setError(issue);
      const uncertain = issue.status === undefined || issue.status >= 500;
      setUnknown(uncertain);
      if (!uncertain) {
        command.current = null;
        setConfirm(false);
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
    try {
      const result = issue
        ? await stockIssuesApi.lookup(
            command.current.operation as IssueOperation,
            command.current.key,
          )
        : await stockReceiptsApi.lookup(
            command.current.operation as ReceiptOperation,
            command.current.key,
          );
      await finish(result.responseBody);
    } catch (failure) {
      setError(stockIssue(failure));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function reload() {
    if (!row || busy.current || unknown) return;
    busy.current = true;
    setPending(true);
    try {
      load(await api.detail(row.id));
      setBalances([]);
      command.current = null;
    } catch (failure) {
      setError(stockIssue(failure));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function checkAvailability(confirmPost = false) {
    if (busy.current || unknown || posted) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      const current = await Promise.all(
        lines.map((line) => inventoryApi.detail(line.productId)),
      );
      setBalances(current);
      if (
        current.some(
          (balance, index) =>
            balance.inventoryState !== "VALID" ||
            balance.available === null ||
            Number(lines[index].quantity) > balance.available,
        )
      ) {
        setError(
          new ApiError(
            "Không đủ tồn khả dụng hoặc kho cần đối chiếu. Hãy kiểm tra lại phiếu; không xuất phần hàng đang giữ.",
          ),
        );
      } else if (confirmPost) setConfirm(true);
    } catch (failure) {
      setError(stockIssue(failure));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  function save(event: FormEvent) {
    event.preventDefault();
    if (busy.current || unknown || posted || confirm || needsReload) return;
    if (lines.length < 1) {
      setError(new ApiError("Cần ít nhất một dòng hàng."));
      return;
    }
    const input: ReceiptInput = {
      reason: reason.trim(),
      sourceReference: sourceReference.trim(),
      ...(row ? { version: row.version } : {}),
      items: lines.map((line) => ({
        productId: line.productId,
        quantity: Number(line.quantity),
        unitCost: line.unitCost,
      })),
    };
    const next: Command = {
      key: crypto.randomUUID(),
      operation: issue
        ? row
          ? "STOCK_ISSUE_UPDATE"
          : "STOCK_ISSUE_CREATE"
        : row
          ? "STOCK_RECEIPT_UPDATE"
          : "STOCK_RECEIPT_CREATE",
      input,
      id: row?.id,
    };
    command.current = next;
    void send(next);
  }
  function add() {
    const option = options?.items.find((item) => item.id === picked);
    if (
      !option ||
      lines.length >= 100 ||
      lines.some((line) => line.productId === option.id)
    )
      return;
    setLines([
      ...lines,
      {
        productId: option.id,
        sku: option.sku,
        name: option.name,
        quantity: "1",
        unitCost: "0",
        inactiveWarning: !option.effectiveActive,
      },
    ]);
    setPicked("");
  }
  return (
    <section aria-label={issue ? "Phiếu xuất" : "Phiếu nhập"}>
      {success && (
        <p role="status" className="gm-form-note">
          {success}
        </p>
      )}
      {error && (
        <div
          role="alert"
          className="gm-form-alert"
          style={{ marginBottom: 10 }}
        >
          <p>{error.message}</p>
          {error.details?.map((item) => (
            <p key={item.field}>
              {item.field}: {item.message}
            </p>
          ))}
          {error.requestId && <small>Mã tra cứu: {error.requestId}</small>}
        </div>
      )}
      {needsReload && (
        <p className="gm-form-note">
          Đã giữ bản nhập. Tải lại sẽ thay bản nhập bằng dữ liệu mới nhất để đối
          chiếu.
        </p>
      )}

      {posted && row ? (
        (() => {
          const pageSize = 5;
          const totalPages = Math.max(
            1,
            Math.ceil(row.items.length / pageSize),
          );
          const safePage = Math.min(postedPage, totalPages);
          const visibleItems = row.items.slice(
            (safePage - 1) * pageSize,
            safePage * pageSize,
          );
          const movementByItem = new Map(
            row.movements.map((m) => [m.documentItemId, m]),
          );
          return (
            <>
              <dl className="gm-facts gm-facts-3">
                <div>
                  <dt>Mã phiếu</dt>
                  <dd>{row.code}</dd>
                </div>
                <div>
                  <dt>Trạng thái</dt>
                  <dd>
                    <StatusChip tone="good">Đã ghi sổ</StatusChip>
                  </dd>
                </div>
                <div>
                  <dt>{issue ? "Tổng giá ghi nhận" : "Tổng giá nhập"}</dt>
                  <dd>{stockMoney(row.totalCost)}</dd>
                </div>
                <div>
                  <dt>Mã chứng từ nguồn</dt>
                  <dd>{row.sourceReference || "—"}</dd>
                </div>
                <div>
                  <dt>Người lập</dt>
                  <dd>
                    {row.createdBy} · {stockDate(row.createdAt)}
                  </dd>
                </div>
                <div>
                  <dt>Người ghi sổ</dt>
                  <dd>
                    {row.postedBy} · {stockDate(row.postedAt!)}
                  </dd>
                </div>
                <div className="gm-facts-wide">
                  <dt>Lý do</dt>
                  <dd style={{ fontWeight: 500 }}>{row.reason}</dd>
                </div>
              </dl>
              <div className="gm-dialog-table-wrap">
                <div className="puzzler-scroll">
                  <table
                    className="puzzler-table"
                    aria-label="Chi tiết hàng hóa và biến động kho"
                  >
                    <PuzzlerColGroup
                      widths={["28%", "8%", "17%", "18%", "29%"]}
                    />
                    <thead>
                      <tr>
                        <th>SKU / Sản phẩm</th>
                        <th>SL</th>
                        <th>{issue ? "Giá ghi nhận" : "Đơn giá"}</th>
                        <th>Thành tiền</th>
                        <th>Biến động kho</th>
                      </tr>
                    </thead>
                    <tbody key={safePage}>
                      {visibleItems.map((item) => {
                        const m =
                          movementByItem.get(item.id) ??
                          row.movements.find(
                            (mv) => mv.skuSnapshot === item.skuSnapshot,
                          );
                        return (
                          <tr key={item.id}>
                            <td>
                              <strong>{item.skuSnapshot}</strong>
                              {m?.nameSnapshot && (
                                <small className="jk-table-date">
                                  {m.nameSnapshot}
                                </small>
                              )}
                            </td>
                            <td>{item.quantity}</td>
                            <td>{stockMoney(item.unitCost)}</td>
                            <td>
                              <strong>{stockMoney(item.lineTotalCost)}</strong>
                            </td>
                            {/* US-36 luồng UI, US-38-TC12: movement phải truy về đúng phiếu nguồn (mã phiếu + mã movement). */}
                            <td>
                              {m ? (
                                <>
                                  <strong>#{m.sequence}</strong> ·{" "}
                                  {m.beforeOnHand} →{" "}
                                  <strong>{m.afterOnHand}</strong> (
                                  {m.onHandDelta > 0
                                    ? `+${m.onHandDelta}`
                                    : m.onHandDelta}
                                  )
                                  <small className="jk-table-date">
                                    Nguồn: {m.sourceCode} · <code>{m.id}</code>
                                  </small>
                                </>
                              ) : (
                                "—"
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {totalPages > 1 && (
                        <PuzzlerBlanks
                          columns={5}
                          count={pageSize - visibleItems.length}
                        />
                      )}
                    </tbody>
                  </table>
                </div>
                {totalPages > 1 && (
                  <PuzzlerPagination
                    page={safePage}
                    totalPages={totalPages}
                    label="Phân trang hàng hóa phiếu kho"
                    onPage={setPostedPage}
                  />
                )}
              </div>
              <div className="jk-dialog-actions">
                <button
                  type="button"
                  className="secondary"
                  title="Tải lại phiếu"
                  disabled={pending || unknown}
                  onClick={() => void reload()}
                >
                  <Icon name="retry" label="Tải lại phiếu" />
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={pending || unknown}
                  onClick={onClose}
                >
                  Đóng
                </button>
              </div>
            </>
          );
        })()
      ) : (
        <form onSubmit={save}>
          <div className="gm-dialog-split">
            <div className="gm-dialog-col">
              {row && (
                <div className="gm-form-meta" style={{ marginBottom: 0 }}>
                  <dl className="gm-facts">
                    <div>
                      <dt>Trạng thái</dt>
                      <dd>
                        <StatusChip tone="warn">
                          {issue ? "Nháp chưa trừ tồn" : "Nháp chưa cộng tồn"}
                        </StatusChip>
                      </dd>
                    </div>
                    <div>
                      <dt>Tổng đã lưu</dt>
                      <dd>{stockMoney(row.totalCost)}</dd>
                    </div>
                    <div>
                      <dt>Phiên bản</dt>
                      <dd>v{row.version}</dd>
                    </div>
                    <div>
                      <dt>Ngày lập</dt>
                      <dd>{stockDate(row.createdAt)}</dd>
                    </div>
                  </dl>
                </div>
              )}
              <fieldset disabled={pending || unknown || confirm}>
                <div className="gm-form-grid">
                  <div className="gm-form-field gm-form-wide">
                    <label>
                      Mã chứng từ nguồn
                      <input
                        maxLength={100}
                        placeholder={
                          issue
                            ? "Ví dụ BB-HUY-001 (biên bản hủy hàng)"
                            : "Ví dụ HD-NCC-001"
                        }
                        value={sourceReference}
                        onChange={(event) =>
                          setSourceReference(event.target.value)
                        }
                      />
                    </label>
                  </div>
                  <div className="gm-form-field gm-form-wide">
                    <label>
                      Lý do / căn cứ (10–500 ký tự) *
                      <textarea
                        required
                        minLength={10}
                        maxLength={500}
                        placeholder={
                          issue
                            ? "Hao hụt, hư hỏng hoặc sử dụng nội bộ..."
                            : "Nhập lô hàng mới từ nhà cung cấp..."
                        }
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                      />
                    </label>
                  </div>
                </div>
              </fieldset>
              {dirty && row && (
                <p className="gm-form-note" style={{ marginBottom: 0 }}>
                  Có chỉnh sửa chưa lưu. Hãy bấm <strong>Lưu nháp</strong> trước
                  khi ghi sổ.
                </p>
              )}
              {issue && row?.audit && row.audit.length > 0 && (
                <div className="gm-form-meta" style={{ marginBottom: 0 }}>
                  <strong
                    style={{
                      display: "block",
                      fontSize: 12,
                      color: "#354666",
                      marginBottom: 4,
                    }}
                  >
                    Lịch sử chứng từ
                  </strong>
                  {row.audit.map((event) => (
                    <p
                      key={event.id}
                      style={{
                        margin: "4px 0 0",
                        fontSize: 12,
                        color: "#425a79",
                      }}
                    >
                      {event.action} · {stockDate(event.occurredAt)} · v
                      {event.after.version}
                    </p>
                  ))}
                </div>
              )}
            </div>

            <div className="gm-dialog-col">
              <fieldset
                disabled={pending || unknown || confirm}
                className="gm-form-meta"
                style={{ marginBottom: 0 }}
              >
                <strong
                  style={{
                    display: "block",
                    fontSize: 12,
                    color: "#354666",
                    marginBottom: 8,
                  }}
                >
                  Thêm dòng hàng hóa
                </strong>
                <div className="gm-form-grid">
                  <div className="gm-form-field gm-form-wide">
                    <input
                      value={q}
                      onChange={(event) => {
                        setQ(event.target.value);
                        setPage(1);
                      }}
                      maxLength={120}
                      placeholder="Lọc nhanh SKU hoặc tên sản phẩm..."
                      aria-label="Tìm SKU hoặc tên"
                    />
                  </div>
                  <div className="gm-form-field gm-form-wide">
                    <div style={{ display: "flex", gap: 8 }}>
                      <select
                        aria-label="Chọn SKU"
                        value={picked}
                        onChange={(event) => setPicked(event.target.value)}
                        disabled={pickerLoading || Boolean(pickerError)}
                      >
                        <option value="">
                          {pickerLoading
                            ? "Đang tải SKU…"
                            : issue
                              ? "Chọn hàng xuất ngoài bán"
                              : "Chọn hàng thực nhận"}
                        </option>
                        {options?.items.map((option) => (
                          <option
                            key={option.id}
                            value={option.id}
                            disabled={
                              lines.some(
                                (line) => line.productId === option.id,
                              ) ||
                              (issue && option.inventoryState !== "VALID")
                            }
                          >
                            {option.sku} · {option.name}
                            {!option.effectiveActive ? " (Ngừng bán)" : ""}
                            {option.inventoryState !== "VALID"
                              ? " (Lỗi kho)"
                              : ""}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="gm-primary"
                        style={{ flex: "none" }}
                        disabled={!picked || lines.length >= 100}
                        onClick={add}
                      >
                        Thêm
                      </button>
                    </div>
                  </div>
                </div>
                {pickerError && (
                  <p role="alert" className="gm-form-alert">
                    {pickerError}
                  </p>
                )}
                {(options?.totalPages ?? 0) > 1 && (
                  <div
                    className="gm-form-inline-pager"
                    style={{ marginTop: 8 }}
                  >
                    <span>
                      Trang SKU {page} / {options?.totalPages ?? 0}
                    </span>
                    <div className="gm-row-actions">
                      <button
                        type="button"
                        className="secondary"
                        disabled={pickerLoading || page <= 1}
                        onClick={() => setPage((value) => value - 1)}
                      >
                        Trước
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        disabled={
                          pickerLoading ||
                          !options ||
                          page >= options.totalPages
                        }
                        onClick={() => setPage((value) => value + 1)}
                      >
                        Sau
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setPickerRevision((value) => value + 1)}
                      >
                        Tải lại
                      </button>
                    </div>
                  </div>
                )}
              </fieldset>

              <fieldset
                disabled={pending || unknown || confirm}
                className="gm-form-meta"
                style={{ marginBottom: 0 }}
              >
                <strong
                  style={{
                    display: "block",
                    fontSize: 12,
                    color: "#354666",
                    marginBottom: 4,
                  }}
                >
                  Dòng hàng ({lines.length})
                </strong>
                {lines.length === 0 ? (
                  <p
                    style={{
                      margin: "6px 0 0",
                      fontSize: 12,
                      color: "#526783",
                    }}
                  >
                    Chưa có dòng hàng nào. Chọn SKU phía trên để thêm.
                  </p>
                ) : (
                  lines.map((line, index) => (
                    <div key={line.productId} className="gm-stock-line">
                      <div className="gm-stock-line-title">
                        <strong>{line.sku}</strong>
                        <small>
                          {line.name}
                          {line.inactiveWarning ? " · Ngừng bán" : ""}
                        </small>
                        {/* US-36-F01: SKU ngừng bán vẫn nhập/xuất được nhưng phải có cảnh báo rõ. */}
                        {line.inactiveWarning && (
                          <small>
                            {issue
                              ? "Hàng hoặc danh mục ngừng bán vẫn được xuất ngoài bán khi kho hợp lệ."
                              : "Hàng hoặc danh mục đang ngừng bán. Nhập kho không tự bật bán lại."}
                          </small>
                        )}
                      </div>
                      <label>
                        SL
                        <input
                          required
                          type="number"
                          min={1}
                          max={issue ? 999 : 1000000}
                          step={1}
                          value={line.quantity}
                          aria-label={`Số lượng ${line.sku}`}
                          onChange={(event) =>
                            setLines(
                              lines.map((item, at) =>
                                at === index
                                  ? { ...item, quantity: event.target.value }
                                  : item,
                              ),
                            )
                          }
                        />
                      </label>
                      <label
                        title={
                          issue
                            ? "Giá trị hàng xuất để ghi sổ; để 0 nếu không cần ghi giá trị"
                            : undefined
                        }
                      >
                        {issue ? "Giá ghi sổ ₫ (có thể để 0)" : "Đơn giá ₫"}
                        <input
                          required
                          inputMode="numeric"
                          pattern="[0-9]{1,12}"
                          maxLength={12}
                          value={line.unitCost}
                          aria-label={`${issue ? "Giá ghi nhận VND" : "Giá nhập VND"} ${line.sku}`}
                          onChange={(event) =>
                            setLines(
                              lines.map((item, at) =>
                                at === index
                                  ? { ...item, unitCost: event.target.value }
                                  : item,
                              ),
                            )
                          }
                        />
                      </label>
                      <button
                        type="button"
                        className="secondary gm-pos-icon-btn"
                        aria-label={`Bỏ dòng ${line.sku}`}
                        title="Bỏ dòng"
                        onClick={() =>
                          setLines(
                            lines.filter(
                              (item) => item.productId !== line.productId,
                            ),
                          )
                        }
                      >
                        <Icon name="close" label={`Bỏ dòng ${line.sku}`} />
                      </button>
                    </div>
                  ))
                )}
              </fieldset>

              {issue &&
                balances.filter((balance) =>
                  lines.some((line) => line.productId === balance.productId),
                ).length > 0 && (
                  <div className="gm-form-note" style={{ marginBottom: 0 }}>
                    {balances
                      .filter((balance) =>
                        lines.some(
                          (line) => line.productId === balance.productId,
                        ),
                      )
                      .map((balance) => (
                        <p key={balance.productId} style={{ margin: "2px 0" }}>
                          <strong>{balance.sku}</strong>: thực tế{" "}
                          {inventoryNumber(balance.onHand)}, giữ{" "}
                          {inventoryNumber(balance.reserved)}, khả dụng{" "}
                          <strong>{inventoryNumber(balance.available)}</strong>
                        </p>
                      ))}
                  </div>
                )}
            </div>
          </div>

          {confirm && (
            <div
              className="gm-form-meta"
              role="dialog"
              aria-label="Xác nhận ghi sổ"
              style={{ marginTop: 12, marginBottom: 0 }}
            >
              <p className="gm-form-note" style={{ marginBottom: 8 }}>
                Ghi sổ <strong>{row?.code}</strong> ({lines.length} dòng, tổng{" "}
                <strong>{row && stockMoney(row.totalCost)}</strong>) sẽ{" "}
                {issue ? "trừ tồn khả dụng" : "cộng tồn kho"}. Phiếu đã ghi sổ
                không thể sửa hoặc hủy.
              </p>
              <div
                className="jk-dialog-actions"
                style={{ marginTop: 8, paddingTop: 8 }}
              >
                <button
                  type="button"
                  className="secondary"
                  disabled={pending || unknown}
                  onClick={() => setConfirm(false)}
                >
                  Quay lại
                </button>
                <button
                  type="button"
                  className="gm-primary"
                  disabled={pending || unknown}
                  onClick={() => {
                    if (busy.current || !row || unknown) return;
                    const next: Command = {
                      key: crypto.randomUUID(),
                      operation: issue
                        ? "STOCK_ISSUE_POST"
                        : "STOCK_RECEIPT_POST",
                      id: row.id,
                      input: { version: row.version },
                    };
                    command.current = next;
                    void send(next);
                  }}
                >
                  Xác nhận ghi sổ
                </button>
              </div>
            </div>
          )}

          {unknown && (
            <div className="gm-form-alert">
              <p>
                Chưa xác định kết quả. Giữ nguyên khóa yêu cầu để tra cứu hoặc
                gửi lại.
              </p>
              <div className="jk-dialog-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={pending}
                  onClick={() => void lookup()}
                >
                  Tra cứu kết quả
                </button>
                <button
                  type="button"
                  className="gm-primary"
                  disabled={pending}
                  onClick={() => command.current && void send(command.current)}
                >
                  Gửi lại
                </button>
              </div>
            </div>
          )}

          {!confirm && (
            <div className="jk-dialog-actions">
              <button
                type="button"
                className="secondary"
                disabled={pending || unknown}
                onClick={onClose}
              >
                Quay lại
              </button>
              {row && (
                <button
                  type="button"
                  className="secondary"
                  title="Tải lại phiếu"
                  disabled={pending || unknown}
                  onClick={() => void reload()}
                >
                  <Icon name="retry" label="Tải lại phiếu" />
                </button>
              )}
              {issue && (
                <button
                  type="button"
                  className="secondary"
                  disabled={
                    pending || unknown || needsReload || lines.length === 0
                  }
                  onClick={() => void checkAvailability()}
                >
                  Kiểm tra tồn
                </button>
              )}
              <button
                type="submit"
                className={row && !dirty ? "secondary" : "gm-primary"}
                disabled={pending || unknown || needsReload}
              >
                Lưu nháp
              </button>
              {row && (
                <button
                  type="button"
                  className="gm-primary"
                  disabled={dirty || pending || unknown || needsReload}
                  onClick={() =>
                    issue ? void checkAvailability(true) : setConfirm(true)
                  }
                >
                  Ghi sổ
                </button>
              )}
            </div>
          )}
          {pending && (
            <p role="status" className="sr-only">
              Đang xử lý phiếu…
            </p>
          )}
        </form>
      )}
    </section>
  );
}
