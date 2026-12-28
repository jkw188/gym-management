import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiClient } from "../../api/client";
import { resolveReturnTo } from "../auth/auth.routes";
import { MemberDetailPage } from "./MemberDetailPage";
import { MemberHistory } from "./MemberHistory";
import { MembersPage } from "./MembersPage";
import {
  membersApi,
  type MemberListItem,
  type MemberPage,
  type MemberMembership,
  type MemberTransaction,
} from "./members.api";

const first: MemberListItem = {
  id: "123456789012345678901234",
  memberCode: "HV-123456789012345678901234",
  fullName: "<img src=x>",
  phone: "+84912345678",
  accountLinked: false,
  entitlementSummary: { GYM: ["CURRENT"], PT: ["EXPIRED"] },
};
const pageOf = <T,>(
  items: T[],
  page = 1,
  total = items.length,
): MemberPage<T> => ({
  items,
  page,
  total,
  limit: 20,
  totalPages: Math.ceil(total / 20),
  asOf: "2026-11-08T18:00:00.000Z",
  businessDate: "2026-11-09",
});
function listPage(path = "/staff/members") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <MembersPage />
    </MemoryRouter>,
  );
}
let viewportHeight: number;

beforeEach(() => {
  viewportHeight = 35 + 20 * 48;
  const getRect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("gm-table-wrap")
        ? new DOMRect(0, 0, 1500, viewportHeight)
        : getRect.call(this);
    },
  );
  const getStyles = window.getComputedStyle;
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
    const styles = getStyles(element, pseudo);
    if (element.classList.contains("gm-table-wrap")) {
      styles.setProperty("--gm-member-row-height", "48px");
      styles.setProperty("--gm-member-header-height", "35px");
    }
    return styles;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("US-11 TC14: list debounce, stale responses, pagination, error/retry and detail integration", () => {
  it("requests only whole rows that fit and reloads the filtered list when its capacity changes", async () => {
    vi.useFakeTimers();
    let reportResize!: () => void;
    class TestResizeObserver {
      constructor(measure: () => void) {
        reportResize = measure;
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    viewportHeight = 35 + 5 * 48 + 20;
    let finishPrevious!: (value: MemberPage<MemberListItem>) => void;
    const list = vi
      .spyOn(membersApi, "list")
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishPrevious = resolve;
        }),
      )
      .mockResolvedValue({
        ...pageOf([{ ...first, fullName: "Danh sách sau resize" }], 1, 20),
        limit: 8,
        totalPages: 3,
      });
    listPage("/staff/members?q=An&kind=PT&membershipState=EXPIRED&page=2");
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    const filters = { q: "An", kind: "PT", membershipState: "EXPIRED" };
    expect(list).toHaveBeenCalledExactlyOnceWith(
      { ...filters, page: 2, limit: 5 },
      expect.any(AbortSignal),
    );
    const previousSignal = list.mock.calls[0][1];

    viewportHeight += 8;
    act(() => reportResize());
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(list).toHaveBeenCalledTimes(1);

    viewportHeight = 35 + 3 * 48;
    act(() => reportResize());
    expect(previousSignal?.aborted).toBe(true);
    await act(async () => finishPrevious(pageOf([first], 2, 20)));
    expect(screen.queryByText(first.fullName)).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    viewportHeight = 35 + 8 * 48;
    act(() => reportResize());
    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    expect(list).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenLastCalledWith(
      { ...filters, page: 1, limit: 8 },
      expect.any(AbortSignal),
    );
    expect(screen.getByText("Danh sách sau resize")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Trang 1", current: "page" }),
    ).toBeTruthy();
  });

  it("debounces search and immediately invalidates an old response even before the new request starts", async () => {
    vi.useFakeTimers();
    let finish!: (value: MemberPage<MemberListItem>) => void;
    const list = vi
      .spyOn(membersApi, "list")
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValue(pageOf([{ ...first, fullName: "Kết quả mới" }]));
    listPage();
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.change(screen.getByLabelText("Mã, tên hoặc số điện thoại"), {
      target: { value: "An" },
    });
    await act(async () => finish(pageOf([first])));
    expect(screen.queryByText(first.fullName)).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    fireEvent.change(screen.getByLabelText("Mã, tên hoặc số điện thoại"), {
      target: { value: "Anh" },
    });
    await act(async () => {
      vi.advanceTimersByTime(299);
    });
    expect(list).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(list).toHaveBeenLastCalledWith(
      { q: "Anh", kind: "", membershipState: "", page: 1, limit: 20 },
      expect.any(AbortSignal),
    );
    expect(screen.getByText(/Kết quả mới/)).toBeTruthy();
  });

  it("renders per-kind states, unlinked account, safe text and server pagination; resets page on filter change", async () => {
    const list = vi
      .spyOn(membersApi, "list")
      .mockResolvedValue(pageOf([first], 1, 21));
    listPage();
    const link = await screen.findByRole("link", {
      name: `${first.memberCode} — ${first.fullName}`,
    });
    expect(link.getAttribute("href")).toBe(`/staff/members/${first.id}`);
    expect(document.querySelector("img")).toBeNull();
    // Giao diện mới: GYM và PT là hai cột riêng "Gói GYM", "Gói PT".
    const cells = within(link.closest("tr")!).getAllByRole("cell");
    expect(cells[4].textContent).toBe("Đang hiệu lực");
    expect(cells[5].textContent).toBe("Đã hết hạn");
    expect(screen.getByText(/Chưa liên kết tài khoản/)).toBeTruthy();
    expect(screen.getByText(/Ngày tính quyền lợi: 09\/11\/2026/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Trang sau" }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2 }),
        expect.any(AbortSignal),
      ),
    );
    fireEvent.change(screen.getByLabelText("Loại dịch vụ"), {
      target: { value: "PT" },
    });
    fireEvent.change(screen.getByLabelText("Trạng thái gói"), {
      target: { value: "EXPIRED" },
    });
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          page: 1,
          kind: "PT",
          membershipState: "EXPIRED",
        }),
        expect.any(AbortSignal),
      ),
    );
  });

  it("keeps the search term when inline filters change and clears all filters together", async () => {
    const list = vi.spyOn(membersApi, "list").mockResolvedValue(pageOf([]));
    listPage();
    fireEvent.change(screen.getByLabelText("Mã, tên hoặc số điện thoại"), {
      target: { value: "An" },
    });
    fireEvent.change(screen.getByLabelText("Loại dịch vụ"), {
      target: { value: "PT" },
    });
    fireEvent.change(screen.getByLabelText("Trạng thái gói"), {
      target: { value: "EXPIRED" },
    });
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        { q: "An", kind: "PT", membershipState: "EXPIRED", page: 1, limit: 20 },
        expect.any(AbortSignal),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Xóa lọc" }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        { q: "", kind: "", membershipState: "", page: 1, limit: 20 },
        expect.any(AbortSignal),
      ),
    );
  });

  it("keeps errors separate from empty results and retries with the active filter", async () => {
    const list = vi
      .spyOn(membersApi, "list")
      .mockRejectedValueOnce(new ApiError("Tạm mất kết nối", 503))
      .mockResolvedValue(pageOf([]));
    listPage();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("Chưa có hồ sơ hội viên.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Chưa có hồ sơ hội viên.")).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("discards a membership history response after switching tabs; transactions show pending and missing records explicitly", async () => {
    let finish!: (value: MemberPage<MemberMembership>) => void;
    vi.spyOn(membersApi, "memberships").mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const pending: MemberTransaction = {
      id: first.id,
      code: "GD-01",
      kind: "PT",
      status: "PENDING",
      amountDue: "150000",
      createdAt: "2026-11-08T18:00:00Z",
    };
    vi.spyOn(membersApi, "transactions").mockResolvedValue(pageOf([pending]));
    const { rerender } = render(
      <MemberHistory id={first.id} tab="memberships" />,
      { wrapper: MemoryRouter },
    );
    rerender(<MemberHistory id={first.id} tab="transactions" />);
    const row = (await screen.findByText("GD-01")).closest("tr")!;
    expect(within(row).getByText("Gói PT")).toBeTruthy();
    await act(async () =>
      finish(
        pageOf([
          {
            membershipId: first.id,
            saleId: first.id,
            kind: "PT",
            planName: "Gói cũ về trễ",
            startDate: "2026-11-01",
            endDate: "2026-11-30",
            storedStatus: "ACTIVE",
            timeState: "CURRENT",
            sessionsQuota: 12,
            sessionsUsed: 2,
            transactionStatus: "SETTLED",
          },
        ]),
      ),
    );
    expect(screen.queryByText(/Gói cũ về trễ/)).toBeNull();
    expect(within(row).getByText("Chờ thanh toán")).toBeTruthy();
    // Chưa thu thì chưa có chứng từ: dòng không có nút "Chứng từ".
    expect(
      within(row).queryByRole("button", { name: "Xem chứng từ GD-01" }),
    ).toBeNull();
  });

  it("paginates histories on server and handles unavailable data with retry", async () => {
    const membership: MemberMembership = {
      membershipId: first.id,
      saleId: first.id,
      kind: "PT",
      planName: "PT trước đây",
      startDate: "2026-10-01",
      endDate: "2026-10-31",
      storedStatus: "SUPERSEDED",
      timeState: "NONE",
      sessionsQuota: 12,
      sessionsUsed: 3,
      transactionStatus: "SETTLED",
    };
    const history = vi
      .spyOn(membersApi, "memberships")
      .mockRejectedValueOnce(new ApiError("Chưa tải được lịch sử", 503))
      .mockResolvedValue(pageOf([membership], 1, 21));
    render(<MemberHistory id={first.id} tab="memberships" />, {
      wrapper: MemoryRouter,
    });
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("3 / 12 buổi")).toBeTruthy();
    expect(screen.getByText("Đã thay thế")).toBeTruthy();
    fireEvent.click(
      within(
        screen.getByRole("navigation", { name: "Phân trang lịch sử gói" }),
      ).getByRole("button", { name: "Trang sau" }),
    );
    await waitFor(() =>
      expect(history).toHaveBeenLastCalledWith(
        first.id,
        2,
        expect.any(AbortSignal),
      ),
    );
  });

  it("detail displays profile version data, entitlements and fresh asOf, and refreshes without a write", async () => {
    const detail = {
      member: {
        ...first,
        version: 7,
        createdAt: "2026-11-01T00:00:00Z",
        updatedAt: "2026-11-08T00:00:00Z",
      },
      entitlementSummary: first.entitlementSummary,
      asOf: "2026-11-08T18:00:00Z",
      businessDate: "2026-11-09",
    };
    const read = vi.spyOn(membersApi, "detail").mockResolvedValue(detail);
    vi.spyOn(membersApi, "memberships").mockResolvedValue(pageOf([]));
    const write = vi.spyOn(membersApi, "update");
    render(
      <MemoryRouter initialEntries={[`/admin/members/${first.id}`]}>
        <Routes>
          <Route path="/admin/members/:id" element={<MemberDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("tab", { name: "Quyền lợi" }));
    const gymRight = () =>
      within(
        screen.getByRole("list", { name: "Quyền lợi theo loại" }),
      ).getAllByRole("listitem")[0].textContent;
    await waitFor(() => expect(gymRight()).toContain("Đang hiệu lực"));
    expect(
      screen
        .getByRole("link", { name: "Về danh sách hội viên" })
        .getAttribute("href"),
    ).toBe("/admin/members");
    read.mockResolvedValue({
      ...detail,
      entitlementSummary: { GYM: ["EXPIRED"], PT: ["NONE"] },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Làm mới hồ sơ và quyền lợi" }),
    );
    await waitFor(() => expect(gymRight()).toContain("Đã hết hạn"));
    expect(write).not.toHaveBeenCalled();
  });

  it("returns from detail to the exact filtered list and page", async () => {
    const list = vi
      .spyOn(membersApi, "list")
      .mockResolvedValue(pageOf([first], 2, 21));
    vi.spyOn(membersApi, "detail").mockResolvedValue({
      member: {
        ...first,
        version: 0,
        createdAt: "2026-11-01T00:00:00Z",
        updatedAt: "2026-11-08T00:00:00Z",
      },
      entitlementSummary: first.entitlementSummary,
      businessDate: "2026-11-09",
      asOf: "2026-11-08T18:00:00Z",
    });
    render(
      <MemoryRouter
        initialEntries={[
          "/staff/members?q=An&kind=PT&membershipState=EXPIRED&page=2",
        ]}
      >
        <Routes>
          <Route path="/staff/members" element={<MembersPage />} />
          <Route path="/staff/members/:id" element={<MemberDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("link", { name: "Xem hồ sơ" }));
    expect(
      (await screen.findAllByText("Chưa liên kết")).length,
    ).toBeGreaterThan(0);
    fireEvent.click(
      screen.getByRole("link", { name: "Về danh sách hội viên" }),
    );
    expect(
      (screen.getByLabelText("Mã, tên hoặc số điện thoại") as HTMLInputElement)
        .value,
    ).toBe("An");
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(list).toHaveBeenLastCalledWith(
      { q: "An", kind: "PT", membershipState: "EXPIRED", page: 2, limit: 20 },
      expect.any(AbortSignal),
    );
  });

  it("Sửa lỗi chạy thử: ô tìm giữ đủ ký tự khi gõ nhanh; Xóa lọc làm trống ô", async () => {
    const list = vi.spyOn(membersApi, "list").mockResolvedValue(pageOf([]));
    listPage();
    const input = screen.getByLabelText(
      "Mã, tên hoặc số điện thoại",
    ) as HTMLInputElement;
    await userEvent.type(input, "0987650789");
    expect(input.value).toBe("0987650789");
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: "0987650789" }),
        expect.any(AbortSignal),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Xóa lọc" }));
    expect(input.value).toBe("");
  });

  it('Sửa lỗi chạy thử: gõ dở "0987" thì gửi "987"; số đủ và tên giữ nguyên', async () => {
    const client = vi.spyOn(apiClient, "request").mockResolvedValue(pageOf([]));
    const sent = async (q: string) => {
      await membersApi.list({ q, page: 1 });
      return new URLSearchParams(
        String(client.mock.lastCall![0]).split("?")[1],
      ).get("q");
    };
    expect(await sent("0987")).toBe("987");
    expect(await sent("0987650789")).toBe("0987650789");
    expect(await sent("Nguyễn An")).toBe("Nguyễn An");
  });

  it("uses internal read-only API endpoints and allows list returnTo for the matching operator role", async () => {
    const client = vi.spyOn(apiClient, "request").mockResolvedValue(pageOf([]));
    await membersApi.list({
      q: "+84912345678",
      kind: "PT",
      membershipState: "EXPIRED",
      page: 2,
    });
    expect(client).toHaveBeenLastCalledWith(
      "/members?q=%2B84912345678&kind=PT&membershipState=EXPIRED&page=2",
      { signal: undefined },
    );
    await membersApi.transactions(first.id, 2);
    expect(client).toHaveBeenLastCalledWith(
      `/members/${first.id}/transactions?page=2&limit=20`,
      { signal: undefined },
    );
    expect(resolveReturnTo("/staff/members?q=An", "STAFF")).toBe(
      "/staff/members?q=An",
    );
    expect(resolveReturnTo("/admin/members", "ADMIN")).toBe("/admin/members");
    expect(resolveReturnTo("/staff/members", "MEMBER")).toBe("/member");
  });
});
