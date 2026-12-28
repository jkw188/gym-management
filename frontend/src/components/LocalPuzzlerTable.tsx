// Tầng giao diện – thành phần dùng chung: bảng tự chia trang trên dữ liệu đã tải sẵn, vừa chiều cao màn hình.
import { useEffect, useState, type ReactNode } from 'react';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from './Puzzler';
import { useViewportList } from './useViewportList';

// Bảng nhận đủ dữ liệu một lần rồi tự cắt trang cho vừa màn hình, không gọi lại API khi chuyển trang.
export function LocalPuzzlerTable<Item>({
  items,
  headers,
  columnWidths,
  label,
  row,
  rowHeight = 42,
  loading = false,
  busy = false,
  resetKey,
  emptyText,
}: {
  items: Item[];
  headers: string[];
  columnWidths?: readonly string[];
  label: string;
  row: (item: Item) => ReactNode;
  rowHeight?: 42 | 56 | 72;
  loading?: boolean;
  busy?: boolean;
  resetKey?: string | number;
  emptyText?: string;
}) {
  const [page, setPage] = useState(1);
  useEffect(() => {
    setPage(1);
  }, [resetKey]);
  const { listRef, limit } = useViewportList(() => setPage(1), {
    rowHeight,
    headerHeight: 39,
  });
  const size = limit ?? Math.max(items.length, 1);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(page, pages);
  const visible = loading
    ? []
    : items.slice((current - 1) * size, current * size);
  const slotCount = limit ?? Math.max(5, visible.length);
  const isBusy = loading || busy;
  const widths =
    columnWidths && columnWidths.length === headers.length
      ? columnWidths
      : Array.from(
          { length: headers.length },
          () => `${(100 / Math.max(1, headers.length)).toFixed(2)}%`,
        );
  const tableClass =
    rowHeight === 56
      ? "puzzler-table puzzler-rows-56"
      : rowHeight === 72
        ? "puzzler-table puzzler-rows-72"
        : "puzzler-table";
  return (
    <div
      className="puzzler-shell"
      ref={listRef}
      aria-busy={isBusy || undefined}
    >
      <div className="puzzler-scroll">
        {!isBusy && visible.length === 0 && emptyText && (
          <PuzzlerEmpty>
            <p>{emptyText}</p>
          </PuzzlerEmpty>
        )}
        <table className={tableClass} aria-label={label}>
          <PuzzlerColGroup widths={widths} />
          <thead>
            <tr>
              {headers.map((header) => (
                <th scope="col" key={header}>
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody key={loading ? "loading" : `${resetKey ?? ""}:${current}`}>
            {visible.map(row)}
            <PuzzlerBlanks
              count={slotCount - visible.length}
              columns={headers.length}
              loading={loading}
            />
          </tbody>
        </table>
      </div>
      <PuzzlerPagination
        page={current}
        totalPages={pages}
        busy={isBusy}
        onPage={setPage}
        label={"Phân trang " + label}
      />
    </div>
  );
}
