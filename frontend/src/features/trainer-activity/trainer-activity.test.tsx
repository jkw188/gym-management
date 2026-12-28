import { MemoryRouter } from "react-router-dom";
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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiClient } from "../../api/client";
import App from "../../App";
import type { AuthSnapshot } from "../auth/auth.types";
import { TrainerActivityPage } from "./TrainerActivityPage";
import {
  trainerActivityApi,
  type ActivityDetail,
  type ActivityList,
} from "./trainer-activity.api";

vi.mock("socket.io-client", () => ({
  io: vi.fn(() => ({
    on: vi.fn(),
    off: vi.fn(),
    disconnect: vi.fn(),
    connect: vi.fn(),
  })),
}));
const trainerId = "a".repeat(24),
  shiftId = "b".repeat(24),
  bookingId = "c".repeat(24);
const summary = {
  shiftCount: 3,
  attendanceClosed: 1,
  attendanceOpen: 1,
  attendanceMissing: 1,
  actualMinutesTotal: 90,
  bookingCount: 5,
  completedCount: 2,
  cancelledCount: 1,
  pendingCompletionCount: 2,
};
const asOf = "2026-11-17T03:00:00Z",
  range = { fromDate: "2026-10-19", toDate: "2026-11-17" };
const trainer = {
  id: trainerId,
  displayName: "PT đã ngừng hoạt động",
  status: "INACTIVE",
  dataIssue: [],
  summary,
};
const list: ActivityList = {
  items: [trainer],
  page: 1,
  limit: 20,
  total: 25,
  totalPages: 2,
  asOf,
  range,
  summary,
};
const detail: ActivityDetail = {
  trainer,
  asOf,
  range,
  summary,
  shiftsPage: {
    items: [
      {
        id: shiftId,
        trainerId,
        startAt: "2026-11-01T01:00:00Z",
        endAt: "2026-11-02T01:00:00Z",
        status: "CONFIRMED",
        location: "Gym",
        dataIssue: [],
        attendance: {
          id: null,
          state: "MISSING",
          checkInAt: null,
          checkOutAt: null,
          actualMinutes: null,
          recordedBy: null,
          checkedOutBy: null,
          version: null,
          lastCorrectedBy: null,
          lastCorrectedAt: null,
        },
      },
    ],
    page: 1,
    limit: 20,
    total: 30,
    totalPages: 2,
    asOf,
  },
  bookingsPage: {
    items: [
      {
        id: bookingId,
        trainerId,
        memberId: null,
        startAt: "2026-11-01T01:00:00Z",
        endAt: "2026-11-01T02:00:00Z",
        status: "COMPLETED",
        completedAt: "2026-11-10T03:00:00Z",
        completedBy: trainerId,
        completionRevision: 1,
        dataIssue: ["MEMBER_MISSING"],
      },
    ],
    page: 1,
    limit: 20,
    total: 5,
    totalPages: 1,
    asOf,
  },
};
let snapshot: AuthSnapshot;
let subscribers: Set<() => void>;
let calls: string[];
let fail = false;
let hold: Promise<void> | undefined;
beforeEach(() => {
  snapshot = {
    status: "authenticated",
    user: {
      id: "d".repeat(24),
      fullName: "Admin",
      phone: "0900000000",
      roleCode: "ADMIN",
    },
  };
  subscribers = new Set();
  calls = [];
  fail = false;
  hold = undefined;
  vi.spyOn(apiClient, "getSnapshot").mockImplementation(() => snapshot);
  vi.spyOn(apiClient, "subscribe").mockImplementation((listener) => {
    subscribers.add(listener);
    return () => subscribers.delete(listener);
  });
  vi.spyOn(apiClient, "restore").mockResolvedValue();
  vi.spyOn(apiClient, "request").mockImplementation(async (path, init) => {
    calls.push(path);
    expect(init?.method ?? "GET").toBe("GET");
    if (hold) await hold;
    if (fail) throw new ApiError("Máy chủ chưa sẵn sàng", 503);
    if (path.startsWith("/admin/trainers/activity?"))
      return structuredClone(list);
    if (path.startsWith(`/admin/trainers/${trainerId}/activity?`))
      return structuredClone(detail);
    if (path === `/work-shifts/${shiftId}/attendance`)
      return {
        asOf,
        state: "MISSING",
        shift: detail.shiftsPage.items[0],
        events: [],
      };
    if (path === `/admin/pt-bookings/${bookingId}`)
      return {
        id: bookingId,
        startAt: detail.bookingsPage.items[0].startAt,
        endAt: detail.bookingsPage.items[0].endAt,
        status: "COMPLETED",
        completionRevision: 1,
        completedBy: trainerId,
        quotaSource: {
          membershipId: "e".repeat(24),
          sessionsUsed: null,
          sessionsQuota: null,
        },
        events: [
          {
            action: "COMPLETE",
            actorId: trainerId,
            occurredAt: asOf,
            beforeStatus: "BOOKED",
            afterStatus: "COMPLETED",
            reason: "<script>evil()</script>",
          },
        ],
      };
    if (path.startsWith("/me/notifications")) return { count: 0 };
    throw new Error(`Unexpected path ${path}`);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const open = async () => {
  render(
    <MemoryRouter initialEntries={["/admin/trainers/activity"]}>
      <TrainerActivityPage />
    </MemoryRouter>,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: /Đối chiếu PT/ }),
  );
  return detailDialog();
};
// Giao diện mới: chi tiết đối chiếu một PT mở trong hộp thoại "Đối chiếu · <tên PT>"; chờ có bảng ca.
async function detailDialog() {
  const dialog = await screen.findByRole("dialog", { name: /^Đối chiếu · / });
  await within(dialog).findByRole("table", { name: "Ca và chấm công" });
  return dialog;
}

describe("US-32 UI", () => {
  it("US-64: xác nhận hỗ trợ, tra cứu rồi gửi lại cùng khóa và tải lại số buổi", async () => {
    const source = {
      id: bookingId,
      memberId: "e".repeat(24),
      version: 3,
      startAt: "2025-01-01T00:00:00Z",
      endAt: "2025-01-01T01:00:00Z",
      status: "BOOKED",
      completionRevision: 0,
      quotaSource: {
        membershipId: "f".repeat(24),
        sessionsUsed: 1,
        sessionsQuota: 5,
      },
      events: [],
    };
    const read = vi
      .spyOn(trainerActivityApi, "booking")
      .mockResolvedValue(source);
    const correct = vi
      .spyOn(trainerActivityApi, "correct")
      .mockRejectedValueOnce(new ApiError("Mất phản hồi", 503))
      .mockImplementationOnce(async () => {
        read.mockResolvedValue({
          ...source,
          version: 4,
          status: "COMPLETED",
          quotaSource: { ...source.quotaSource, sessionsUsed: 2 },
        });
        return {};
      });
    const lookup = vi
      .spyOn(trainerActivityApi, "lookupCorrection")
      .mockRejectedValueOnce(new ApiError("Chưa tìm thấy", 404));
    render(
      <MemoryRouter
        initialEntries={[`/admin/trainers/activity?bookingId=${bookingId}`]}
      >
        <TrainerActivityPage />
      </MemoryRouter>,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Xác nhận hỗ trợ buổi PT" }),
    );
    expect(
      screen.getByRole("button", { name: "Lưu xác nhận hỗ trợ" }),
    ).toHaveProperty("disabled", true);
    await userEvent.type(
      screen.getByLabelText("Lý do hiệu chỉnh"),
      "  Đã đối chiếu buổi thực dạy  ",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Lưu xác nhận hỗ trợ" }),
    );
    await screen.findByText("Mất phản hồi");
    const first = correct.mock.calls[0];
    expect(first).toEqual([
      bookingId,
      {
        key: expect.stringMatching(/^[a-f0-9-]{36}$/i),
        body: {
          action: "COMPLETE",
          version: 3,
          reason: "Đã đối chiếu buổi thực dạy",
        },
      },
    ]);
    await userEvent.click(
      screen.getByRole("button", { name: "Tra cứu kết quả" }),
    );
    await screen.findByText("Chưa tìm thấy");
    expect(lookup).toHaveBeenCalledWith(first[1].key);
    await userEvent.click(
      screen.getByRole("button", { name: "Gửi lại cùng yêu cầu" }),
    );
    await screen.findByText("Đã xác nhận hỗ trợ buổi PT.");
    expect(correct.mock.calls[1]).toEqual(first);
    await screen.findByText(/· 2\/5 buổi/);
    expect(
      await screen.findByRole("button", { name: "Rút xác nhận buổi PT" }),
    ).toBeTruthy();
  });
  it("US-64: hiển thị lý do server chặn rút xác nhận và giữ trạng thái nguồn", async () => {
    const read = vi
      .spyOn(trainerActivityApi, "booking")
      .mockResolvedValue({
        id: bookingId,
        memberId: "e".repeat(24),
        version: 4,
        startAt: "2025-01-01T00:00:00Z",
        endAt: "2025-01-01T01:00:00Z",
        status: "COMPLETED",
        completionRevision: 1,
        quotaSource: {
          membershipId: "f".repeat(24),
          sessionsUsed: 2,
          sessionsQuota: 5,
        },
        events: [],
      });
    const correct = vi
      .spyOn(trainerActivityApi, "correct")
      .mockRejectedValue(new ApiError("Buổi đã có đánh giá", 409));
    render(
      <MemoryRouter
        initialEntries={[`/admin/trainers/activity?bookingId=${bookingId}`]}
      >
        <TrainerActivityPage />
      </MemoryRouter>,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Rút xác nhận buổi PT" }),
    );
    await userEvent.type(
      screen.getByLabelText("Lý do hiệu chỉnh"),
      "Xác nhận sai buổi tập",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Lưu rút xác nhận" }),
    );
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "Buổi đã có đánh giá",
    );
    expect(correct).toHaveBeenCalledWith(
      bookingId,
      expect.objectContaining({
        body: { action: "REOPEN", version: 4, reason: "Xác nhận sai buổi tập" },
      }),
    );
    expect(read).toHaveBeenCalledTimes(2);
    await screen.findByText(/· 2\/5 buổi/);
  });
  it("TC01/03/05/08: displays independent regions, missing minutes, full timestamps and server totals", async () => {
    const region = await open();
    // Hai nguồn độc lập: thẻ "Ca và chấm công" và thẻ "Buổi PT".
    expect(
      within(region).getByRole("table", { name: "Ca và chấm công" }),
    ).toBeTruthy();
    expect(within(region).getByText("Chưa có dữ liệu hợp lệ")).toBeTruthy();
    expect(within(region).getByText(/08:00 02\/11\/2026/)).toBeTruthy();
    await userEvent.click(
      within(region).getByRole("button", { name: /^Buổi PT/ }),
    );
    const bookings = within(region).getByRole("table", { name: "Buổi PT" });
    expect(within(bookings).getByText(/10:00 10\/11\/2026/)).toBeTruthy();
    expect(within(bookings).getByText(/MEMBER_MISSING/)).toBeTruthy();
    await userEvent.click(within(region).getByRole("button", { name: "Đóng" }));
    await userEvent.click(screen.getByRole("button", { name: "Số liệu kỳ" }));
    expect(
      within(
        screen.getByRole("dialog", { name: "Kỳ báo cáo và số liệu chi tiết" }),
      ).getByText(/90 phút/),
    ).toBeTruthy();
  });
  it("TC04/08: applies PT/VN-date filters and resets source pagination", async () => {
    render(
      <MemoryRouter initialEntries={["/admin/trainers/activity"]}>
        <TrainerActivityPage />
      </MemoryRouter>,
    );
    await screen.findByRole("button", { name: /^Đối chiếu PT/ });
    await userEvent.click(screen.getByRole("button", { name: "Bộ lọc" }));
    fireEvent.change(screen.getByLabelText("Mã PT (tùy chọn)"), {
      target: { value: trainerId },
    });
    fireEvent.change(screen.getByLabelText("Từ ngày"), {
      target: { value: "2026-11-01" },
    });
    fireEvent.change(screen.getByLabelText("Đến ngày"), {
      target: { value: "2026-11-30" },
    });
    await userEvent.click(screen.getByRole("button", { name: "Áp dụng" }));
    await screen.findByRole("button", { name: /^Đối chiếu PT/ });
    const query = new URLSearchParams(calls.at(-1)?.split("?")[1]);
    expect(query.get("trainerId")).toBe(trainerId);
    expect(query.get("fromDate")).toBe("2026-11-01");
    expect(query.get("page")).toBe("1");
    await userEvent.click(screen.getByRole("button", { name: /Đối chiếu PT/ }));
    const shifts = await detailDialog();
    await userEvent.click(
      within(shifts).getByRole("button", { name: "Trang sau" }),
    );
    await detailDialog();
    const sourceQuery = new URLSearchParams(calls.at(-1)?.split("?")[1]);
    expect(sourceQuery.get("shiftPage")).toBe("2");
    expect(sourceQuery.get("bookingPage")).toBe("1");
  });
  it("TC09/11: drills down only to allowlisted GET sources; audit text never becomes a link or HTML", async () => {
    await open();
    await userEvent.click(
      screen.getByRole("button", { name: "Xem nguồn ca/chấm công" }),
    );
    const attendance = await screen.findByRole("dialog", {
      name: `Nguồn chấm công · ${shiftId}`,
    });
    await within(attendance).findByRole("region", { name: "Chi tiết nguồn" });
    expect(calls).toContain(`/work-shifts/${shiftId}/attendance`);
    await userEvent.click(
      within(attendance).getByRole("button", { name: "Đóng" }),
    );
    await userEvent.click(screen.getByRole("button", { name: /^Buổi PT/ }));
    await userEvent.click(
      screen.getByRole("button", { name: "Xem nguồn buổi PT" }),
    );
    await screen.findByText(/evil/);
    expect(document.querySelector("script")).toBeNull();
    expect(calls).toContain(`/admin/pt-bookings/${bookingId}`);
    // Quota chưa có thì hiện "—", không bịa số 0.
    expect(screen.getByText(/· —\/— buổi/)).toBeTruthy();
    const count = calls.length;
    expect(() => trainerActivityApi.booking("https://evil.test")).toThrow();
    expect(calls).toHaveLength(count);
  });
  it("TC12: loading/error/retry does not replace unavailable data with zero totals", async () => {
    let release!: () => void;
    hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    render(
      <MemoryRouter initialEntries={["/admin/trainers/activity"]}>
        <TrainerActivityPage />
      </MemoryRouter>,
    );
    expect(screen.getByText("Đang tải báo cáo...")).toBeTruthy();
    fail = true;
    await act(async () => {
      release();
    });
    await screen.findByRole("alert");
    expect(screen.queryByLabelText("Tổng toàn bộ tập lọc")).toBeNull();
    fail = false;
    hold = undefined;
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    const kpi = await screen.findByLabelText("Tổng toàn bộ tập lọc");
    await waitFor(() =>
      expect(
        within(kpi).getByText("Tổng ca").nextElementSibling?.textContent,
      ).toBe("3"),
    );
  });
  it("TC12: empty response shows no sources or fabricated performance percentage", async () => {
    vi.mocked(apiClient.request).mockResolvedValueOnce({
      ...list,
      items: [],
      total: 0,
      totalPages: 0,
      summary: Object.fromEntries(Object.keys(summary).map((key) => [key, 0])),
    });
    render(
      <MemoryRouter initialEntries={["/admin/trainers/activity"]}>
        <TrainerActivityPage />
      </MemoryRouter>,
    );
    await screen.findByText("Không có PT hoặc nguồn phù hợp.");
    const pager = screen.getByRole("navigation", {
      name: "Phân trang đối chiếu PT",
    });
    expect(within(pager).queryByRole("button", { name: "Trang 2" })).toBeNull();
    expect(
      within(pager).getByRole("button", { name: "Trang sau" }),
    ).toHaveProperty("disabled", true);
    expect(screen.queryByRole("dialog", { name: /^Đối chiếu/ })).toBeNull();
    expect(document.body.textContent).not.toContain("0%");
  });
  it("TC09/12: refresh reloads committed sources and account change immediately clears old data", async () => {
    await open();
    const previousCalls = calls.length;
    await userEvent.click(
      screen.getByRole("button", { name: "Tải lại dữ liệu" }),
    );
    await detailDialog();
    expect(calls.length).toBeGreaterThan(previousCalls);
    act(() => {
      snapshot = { status: "anonymous", user: null };
      subscribers.forEach((listener) => listener());
    });
    expect(screen.queryByText(/90 phút/)).toBeNull();
    expect(screen.queryByText(/ngừng hoạt động —/)).toBeNull();
  });
  it.each(["ADMIN", "STAFF", "TRAINER", "MEMBER"] as const)(
    "TC02: actual route accepts only ADMIN (%s)",
    async (role) => {
      snapshot = { ...snapshot, user: { ...snapshot.user!, roleCode: role } };
      window.history.replaceState(null, "", "/admin/trainers/activity");
      render(<App />);
      if (role === "ADMIN")
        await screen.findByRole("heading", {
          name: "Đối chiếu chấm công và buổi PT",
        });
      else {
        await screen.findByRole("heading", { name: "Không có quyền truy cập" });
        expect(
          calls.filter((path) => path.startsWith("/admin/trainers")),
        ).toHaveLength(0);
      }
    },
  );
});
