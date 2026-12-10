import { useState, type ReactNode } from 'react';
import { useViewportList } from './useViewportList';

export function LocalViewportList<Item>({ items, label, rowHeight, headerHeight, children }: {
  items: readonly Item[];
  label: string;
  rowHeight: number;
  headerHeight: number;
  children: (visibleItems: readonly Item[]) => ReactNode;
}) {
  const [page, setPage] = useState(1);
  const { listRef, limit, ready } = useViewportList(() => setPage(1), { rowHeight, headerHeight, section: true });
  const pageSize = limit ?? Math.max(1, items.length);
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const offset = (currentPage - 1) * pageSize;

  return <div className="gm-viewport-list" ref={listRef}>
    {ready && children(items.slice(offset, offset + pageSize))}
    {totalPages > 1 && <div className="pagination" aria-label={`Phân trang ${label}`}>
      <button type="button" aria-label={`Trang trước — ${label}`} disabled={currentPage <= 1}
        onClick={() => setPage(currentPage - 1)}>Trang trước</button>
      <span>Trang {currentPage}/{totalPages}</span>
      <button type="button" aria-label={`Trang sau — ${label}`} disabled={currentPage >= totalPages}
        onClick={() => setPage(currentPage + 1)}>Trang sau</button>
    </div>}
  </div>;
}
