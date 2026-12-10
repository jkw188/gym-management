import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react';

interface ListOptions {
  rowHeight?: number;
  headerHeight?: number;
  section?: boolean;
  grouped?: boolean;
  grid?: { minWidth: number; gap: number };
}

const footerSpace = 64;

export function withListLimit<Query>(query: Query, limit: number | undefined) {
  return limit === undefined ? query : { ...query, limit };
}

export function useViewportList(
  resetPage: () => void,
  { rowHeight = 72, headerHeight = 42, section = false, grouped = false, grid }: ListOptions = {},
) {
  const [element, listRef] = useState<HTMLDivElement | null>(null);
  const [measurement, setMeasurement] = useState<{ limit?: number } | null>(null);
  const previous = useRef<{ element: HTMLDivElement; width: number; height: number; budget: number; limit?: number }>(null);
  const measure = useEffectEvent((list: HTMLDivElement) => {
    const pane = list.closest<HTMLElement>('.gm-main');
    const width = list.offsetWidth;
    const height = pane?.clientHeight ?? 0;
    if (pane && height > 0 && width === 0) return;
    const last = previous.current;
    const sameSize = last?.element === list && last.width === width && last.height === height;
    let budget = 0;
    let limit: number | undefined;

    if (pane && width > 0 && height > 0) {
      const top = list.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
      const bottomPadding = parseFloat(getComputedStyle(pane).paddingBottom) || 0;
      // Chừa khoảng cho bộ phân trang và một dòng đầy đủ khi phần lọc chiếm hết khung.
      budget = sameSize ? last.budget : Math.max(rowHeight + headerHeight,
        height - (section ? 0 : Math.max(0, top)) - bottomPadding - footerSpace);
      const columns = grid ? Math.max(1, Math.floor((width + grid.gap) / (grid.minWidth + grid.gap))) : 1;
      const rowsPerPage = Math.max(1, Math.floor((budget - headerHeight) / rowHeight));
      limit = sameSize ? last.limit : Math.min(100, rowsPerPage * columns);

      let pageOverflows = false;
      const groups = grouped ? list.querySelectorAll<HTMLElement>('[data-viewport-group]') : [list];
      for (const group of groups) {
        const rows = group.querySelectorAll('tbody > tr, [data-list-row]');
        const visibleHeight = budget - (group.offsetHeight - group.clientHeight);
        const listTop = group.getBoundingClientRect().top - group.scrollTop;
        let fittingRows = 0;
        for (const row of rows) {
          if (row.getBoundingClientRect().bottom - listTop > visibleHeight) break;
          fittingRows++;
        }
        // Giữ limit đã giảm đến lần resize để các trang dùng cùng offset.
        if (rows.length > 1 && fittingRows < rows.length) {
          limit = Math.min(limit ?? 100, Math.max(1, fittingRows));
          pageOverflows = true;
        }
      }
      // Trong lúc tải lại, giữ trang cũ trong khung. Một hàng dài được phép cuộn cùng trang.
      list.style.setProperty('--gm-list-height', pageOverflows ? `${Math.ceil(budget + footerSpace)}px` : 'none');
    }

    previous.current = { element: list, width, height, budget, limit };
    if (last && last.limit === limit) return;
    if (last?.limit !== undefined) {
      list.scrollTop = 0;
      resetPage();
    }
    setMeasurement({ limit });
  });

  useLayoutEffect(() => {
    if (element) measure(element);
  });

  useLayoutEffect(() => {
    if (!element) return;
    const pane = element.closest('.gm-main');
    if (!pane) return;
    let timer: ReturnType<typeof setTimeout>;
    const resize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => measure(element), 120);
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    observer?.observe(pane);
    observer?.observe(element);
    window.addEventListener('resize', resize);
    return () => {
      clearTimeout(timer);
      observer?.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [element]);

  return { listRef, limit: measurement?.limit, ready: measurement !== null };
}
