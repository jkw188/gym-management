import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalViewportList } from "./LocalViewportList";
import { useViewportList, withListLimit } from "./useViewportList";

const load = vi.fn(
  async (
    { limit = 20 }: { page: number; q: string; limit?: number },
    _signal: AbortSignal,
  ) => Array.from({ length: limit }, (_, index) => index),
);
let paneHeight: number;
let listWidth: number;
let actualRowHeight: number;
const listTop = 120;
const headerHeight = 42;

function List({ grid = false }: { grid?: boolean }) {
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<number[]>([]);
  const { listRef, limit, ready } = useViewportList(
    () => setPage(1),
    grid ? { grid: { minWidth: 260, gap: 16 } } : undefined,
  );
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    void load(
      withListLimit({ q: "lọc đang dùng", page }, limit),
      controller.signal,
    ).then((result) => {
      if (!controller.signal.aborted) setItems(result);
    });
    return () => controller.abort();
  }, [ready, limit, page]);
  return (
    <main className="gm-main">
      <div
        className="gm-viewport-list"
        ref={listRef}
        data-grid={grid || undefined}
      >
        {items.map((item) => (
          <article data-list-row data-item={item} key={item}>
            Hàng {item + 1}
          </article>
        ))}
        <button onClick={() => setPage((value) => value + 1)}>Trang sau</button>
      </div>
    </main>
  );
}

beforeEach(() => {
  load.mockClear();
  paneHeight = 600;
  listWidth = 800;
  actualRowHeight = 60;
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("gm-main") ? paneHeight : 400;
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
    () => listWidth,
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      if (this.hasAttribute("data-item")) {
        const index = Number(this.getAttribute("data-item"));
        const columns = this.closest("[data-grid]")
          ? Math.floor((listWidth + 16) / 276)
          : 1;
        return new DOMRect(
          0,
          listTop +
            headerHeight +
            Math.floor(index / columns) * actualRowHeight,
          listWidth,
          actualRowHeight,
        );
      }
      return new DOMRect(
        0,
        this.classList.contains("gm-main") ? 0 : listTop,
        listWidth,
        paneHeight,
      );
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function resize(height: number, width = listWidth) {
  paneHeight = height;
  listWidth = width;
  await act(async () => {
    window.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(120);
  });
}

describe("Phân trang theo khung vận hành", () => {
  it("measures the first request and keeps filters when a resize changes the limit", async () => {
    await act(async () => {
      render(<List />);
    });
    expect(load).toHaveBeenCalledExactlyOnceWith(
      { q: "lọc đang dùng", page: 1, limit: 5 },
      expect.any(AbortSignal),
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Trang sau" }));
    });
    expect(load).toHaveBeenLastCalledWith(
      { q: "lọc đang dùng", page: 2, limit: 5 },
      expect.any(AbortSignal),
    );
    const previousSignal = load.mock.calls[1][1];
    await resize(605);
    expect(load).toHaveBeenCalledTimes(2);

    await resize(470);
    expect(previousSignal.aborted).toBe(true);
    expect(load).toHaveBeenCalledTimes(3);
    expect(load).toHaveBeenLastCalledWith(
      { q: "lọc đang dùng", page: 1, limit: 3 },
      expect.any(AbortSignal),
    );
    expect(screen.queryByText("Hàng 4")).toBeNull();
  });

  it("lowers the limit when tall rows wrap, and keeps that limit across pages", async () => {
    actualRowHeight = 140;
    await act(async () => {
      render(<List />);
    });

    expect(load.mock.calls.map(([query]) => query.limit)).toEqual([5, 2]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Trang sau" }));
    });
    expect(load).toHaveBeenLastCalledWith(
      { q: "lọc đang dùng", page: 2, limit: 2 },
      expect.any(AbortSignal),
    );
    expect(screen.queryByText("Hàng 3")).toBeNull();
  });

  it("uses the available card columns when the viewport width changes", async () => {
    await act(async () => {
      render(<List grid />);
    });
    expect(load).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 10 }),
      expect.any(AbortSignal),
    );
    await resize(600, 1100);
    expect(load).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 20 }),
      expect.any(AbortSignal),
    );
  });

  it("paginates rows that are already part of a report response", () => {
    const days = Array.from({ length: 14 }, (_, index) => index + 1);
    render(
      <main className="gm-main">
        <LocalViewportList
          items={days}
          label="theo ngày"
          rowHeight={72}
          headerHeight={42}
        >
          {(visible) =>
            visible.map((day, index) => (
              <article data-list-row data-item={index} key={day}>
                Ngày {day}
              </article>
            ))
          }
        </LocalViewportList>
      </main>,
    );
    expect(screen.getByText("Ngày 6")).toBeTruthy();
    expect(screen.queryByText("Ngày 7")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Trang sau — theo ngày" }),
    );
    expect(screen.getByText("Ngày 7")).toBeTruthy();
    expect(screen.queryByText("Ngày 6")).toBeNull();
  });
});
