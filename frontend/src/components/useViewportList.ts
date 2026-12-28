// Tầng giao diện – hook dùng chung: đo màn hình để biết một trang danh sách hiện được bao nhiêu dòng.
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

// Đo khung danh sách để tính số dòng mỗi trang. Đổi kích thước thì gọi resetPage để về trang 1.
export function useViewportList(
  resetPage: () => void,
  {
    rowHeight = 72,
    headerHeight = 42,
    section = false,
    grouped = false,
    grid,
  }: ListOptions = {},
) {
  const [element, listRef] = useState<HTMLDivElement | null>(null);
  const [measurement, setMeasurement] = useState<{ limit?: number } | null>(
    null,
  );
  const previous = useRef<{
    element: HTMLDivElement;
    width: number;
    height: number;
    limit?: number;
  }>(null);
  const measure = useEffectEvent((list: HTMLDivElement) => {
    const pane = list.closest<HTMLElement>(".gm-main,.jk-workspace-main");
    const width = list.offsetWidth;
    const paneWidth = pane?.offsetWidth ?? 0;
    const height = pane?.clientHeight ?? 0;
    if (pane && height > 0 && width === 0) return;
    const last = previous.current;
    const sameViewport = Boolean(
      last &&
      last.element === list &&
      last.width === paneWidth &&
      Math.abs(last.height - height) <= 18,
    );
    let budget = 0;
    let limit: number | undefined;

    if (pane && width > 0 && height > 0) {
      const top =
        list.getBoundingClientRect().top -
        pane.getBoundingClientRect().top +
        pane.scrollTop;
      const bottomPadding =
        parseFloat(getComputedStyle(pane).paddingBottom) || 0;
      // Chừa khoảng cho bộ phân trang và một dòng đầy đủ khi phần lọc chiếm hết khung.
      budget = Math.max(
        rowHeight + headerHeight,
        height - (section ? 0 : Math.max(0, top)) - bottomPadding - footerSpace,
      );
      const columns = grid
        ? Math.max(
            1,
            Math.floor((width + grid.gap) / (grid.minWidth + grid.gap)),
          )
        : 1;
      const rowsPerPage = Math.max(
        1,
        Math.floor((budget - headerHeight) / rowHeight),
      );
      limit = Math.min(100, rowsPerPage * columns);
      // Dòng tải, thông báo và dữ liệu có thể đổi vị trí của bảng khi request đang chạy.
      // Chỉ tăng số dòng khi khung đổi kích thước để một request không kích hoạt request ngược lại.
      if (sameViewport && last && last.limit !== undefined)
        limit = Math.min(limit, last.limit);

      let pageOverflows = false;
      const groups = grouped
        ? list.querySelectorAll<HTMLElement>("[data-viewport-group]")
        : [list];
      for (const group of groups) {
        const rows = group.querySelectorAll(
          "tbody > tr:not(.puzzler-blank), [data-list-row]:not(.puzzler-blank)",
        );
        const visibleHeight =
          budget - (group.offsetHeight - group.clientHeight);
        const listTop = group.getBoundingClientRect().top - group.scrollTop;
        let fittingRows = 0;
        for (const row of rows) {
          if (row.getBoundingClientRect().bottom - listTop > visibleHeight)
            break;
          fittingRows++;
        }
        // Giữ limit đã giảm đến lần resize để các trang dùng cùng offset.
        if (rows.length > 1 && fittingRows < rows.length) {
          limit = Math.min(limit ?? 100, Math.max(1, fittingRows));
          pageOverflows = true;
        }
      }
      // Trong lúc tải lại, giữ trang cũ trong khung. Một hàng dài được phép cuộn cùng trang.
      const nextHeight = pageOverflows
        ? `${Math.ceil(budget + footerSpace)}px`
        : "none";
      if (list.style.getPropertyValue("--gm-list-height") !== nextHeight) {
        list.style.setProperty("--gm-list-height", nextHeight);
      }
    }

    previous.current = {
      element: list,
      width: paneWidth,
      height: sameViewport && last ? last.height : height,
      limit,
    };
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
    const pane = element.closest(".gm-main,.jk-workspace-main");
    if (!pane) return;
    let timer: ReturnType<typeof setTimeout>;
    const resize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => measure(element), 120);
    };
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    observer?.observe(pane);
    window.addEventListener("resize", resize);
    return () => {
      clearTimeout(timer);
      observer?.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [element]);

  return { listRef, limit: measurement?.limit, ready: measurement !== null };
}
