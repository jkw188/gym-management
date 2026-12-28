// Tầng giao diện – thành phần dùng chung: danh sách tự chia trang trên dữ liệu đã tải sẵn, vừa chiều cao màn hình.
import { useState, type ReactNode } from 'react';
import { PuzzlerPagination } from "./Puzzler";
import { useViewportList } from './useViewportList';

// Giống LocalPuzzlerTable nhưng nơi dùng tự vẽ từng dòng (truyền vào qua children).
export function LocalViewportList<Item>({
  items,
  label,
  rowHeight,
  headerHeight,
  children,
}: {
  items: readonly Item[];
  label: string;
  rowHeight: number;
  headerHeight: number;
  children: (
    visibleItems: readonly Item[],
    slotCount: number,
    currentPage: number,
  ) => ReactNode;
}) {
  const [page, setPage] = useState(1);
  const { listRef, limit, ready } = useViewportList(() => setPage(1), {
    rowHeight,
    headerHeight,
    section: true,
  });
  const pageSize = limit ?? Math.max(1, items.length);
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const offset = (currentPage - 1) * pageSize;
  const visible = items.slice(offset, offset + pageSize);
  const slotCount = limit ?? Math.max(1, visible.length);

  return (
    <div className="gm-viewport-list" ref={listRef}>
      {ready && children(visible, slotCount, currentPage)}
      {totalPages > 1 && (
        <PuzzlerPagination
          page={currentPage}
          totalPages={totalPages}
          onPage={setPage}
          label={"Phân trang " + label}
          context={label}
        />
      )}
    </div>
  );
}
