// Tầng giao diện – thành phần dùng chung: các mảnh của bảng (nút chuyển trang, dòng trống, độ rộng cột, ô báo rỗng).
import type { ReactNode } from 'react';

// Hàng nút chuyển trang dưới bảng.
export function PuzzlerPagination({
  page,
  totalPages,
  onPage,
  label,
  context,
  busy = false,
}: {
  page: number;
  totalPages: number;
  onPage: (page: number) => void;
  label: string;
  context?: string;
  busy?: boolean;
}) {
  const count = Math.max(1, totalPages);
  const active = Math.min(Math.max(1, page), count);
  const pages = [
    ...new Set(
      [1, active - 1, active, active + 1, count].filter(
        (value) => value >= 1 && value <= count,
      ),
    ),
  ].sort((a, b) => a - b);
  return (
    <nav className="puzzler-pagination" aria-label={label}>
      <button
        type="button"
        disabled={busy || active === 1}
        onClick={() => onPage(active - 1)}
        aria-label={context ? `Trang trước — ${context}` : "Trang trước"}
      >
        ‹ Trước
      </button>
      <div className="puzzler-pages">
        {pages.map((value, index) => (
          <span key={value}>
            {index > 0 && value - pages[index - 1] > 1 && (
              <span aria-hidden="true">…</span>
            )}
            <button
              type="button"
              disabled={busy}
              aria-current={value === active ? "page" : undefined}
              aria-label={"Trang " + value}
              onClick={() => {
                if (value !== active) onPage(value);
              }}
            >
              {value}
            </button>
          </span>
        ))}
      </div>
      <button
        type="button"
        disabled={busy || active === count}
        onClick={() => onPage(active + 1)}
        aria-label={context ? `Trang sau — ${context}` : "Trang sau"}
      >
        Sau ›
      </button>
    </nav>
  );
}

// Vẽ thêm dòng trống cho đủ một trang, để bảng không co giãn khi ít dữ liệu hoặc đang tải.
export function PuzzlerBlanks({
  count,
  columns,
  loading = false,
}: {
  count: number;
  columns: number;
  loading?: boolean;
}) {
  const total = Math.max(0, count);
  if (loading) {
    return Array.from({ length: total }, (_, index) => (
      <tr
        className="puzzler-blank puzzler-skeleton"
        key={`sk-${index}`}
        aria-hidden="true"
      >
        {Array.from({ length: columns }, (_, col) => (
          <td key={col}>
            <span className="puzzler-skeleton-bar" />
          </td>
        ))}
      </tr>
    ));
  }
  return Array.from({ length: total }, (_, index) => (
    <tr className="puzzler-blank" key={`bl-${index}`} aria-hidden="true">
      <td colSpan={columns} />
    </tr>
  ));
}

// Đặt độ rộng cố định cho từng cột của bảng.
export function PuzzlerColGroup({ widths }: { widths: readonly string[] }) {
  return (
    <colgroup>
      {widths.map((width, index) => (
        <col key={index} style={{ width }} />
      ))}
    </colgroup>
  );
}

export function PuzzlerEmpty({ children }: { children: ReactNode }) {
  return <div className="puzzler-empty-overlay">{children}</div>;
}
