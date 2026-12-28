// Tầng giao diện – trang: báo cáo hiệu suất PT.
import { formatDay } from '../../utils/day';
import { shortId } from '../../utils/labels';
import { FilterBar } from '../../components/FilterBar';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { Icon } from '../../components/Icon';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { ReportMetrics } from './ReportMetrics';
import { Link } from 'react-router-dom';
import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useViewportList, withListLimit } from '../../components/useViewportList';
import { ApiError, apiClient } from '../../api/client';
import { formatAsOf } from '../pt-bookings/pt-booking-format';
import type { AttendanceSource, BookingSource } from '../trainer-activity/trainer-activity.api';
import type { AdminReview } from '../trainer-reviews/admin-trainer-reviews.api';
import { trainerPerformanceApi, type PerformanceDetail, type PerformanceFilter, type PerformanceList, type PerformanceMetrics, type PerformancePage, type PerformanceSource, type SourceKind, type SourcePages } from './trainer-performance.api';

const INITIAL: PerformanceFilter = {
  trainerId: "",
  fromDate: "",
  toDate: "",
  q: "",
  page: 1,
};
const PAGES: SourcePages = {
  shiftPage: 1,
  attendancePage: 1,
  bookingPage: 1,
  reviewPage: 1,
};
const SOURCES: { key: SourceKind; page: keyof SourcePages; label: string }[] = [
  { key: "shifts", page: "shiftPage", label: "Ca công bố" },
  { key: "attendance", page: "attendancePage", label: "Chấm công thực tế" },
  { key: "bookings", page: "bookingPage", label: "Buổi đã dạy" },
  { key: "reviews", page: "reviewPage", label: "Đánh giá đã gửi" },
];
const hours = (v: string | null) =>
  v === null
    ? "Chưa đủ dữ liệu"
    : `${Number(v).toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} giờ`;
const time = (v: string | null) => (v ? formatAsOf(v) : "Chưa có dữ liệu");
const errorText = (e: unknown) =>
  e instanceof ApiError
    ? e.message
    : "Không tải được dữ liệu. Vui lòng thử lại.";
// Hiện tỉ lệ giờ dạy trên giờ ca; rê chuột vào để xem cách tính.
function Rate({ value }: { value: PerformanceMetrics }) {
  return (
    <span
      title={`100 × giờ buổi COMPLETED / giờ ca CONFIRMED hoặc COMPLETED. Tử số ${value.completedBookingMilliseconds ?? "?"} ms; mẫu số ${value.plannedMilliseconds ?? "?"} ms.`}
    >
      {value.utilizationRate !== null
        ? `${value.utilizationRate.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%`
        : value.utilizationStatus === "NOT_APPLICABLE"
          ? "Không áp dụng"
          : "Cần đối soát dữ liệu"}
    </span>
  );
}
// Cảnh báo khi dữ liệu nguồn chưa đủ hoặc có bản ghi sai.
function QualityBanner({
  value,
}: {
  value: {
    dataQuality: string;
    warningCodes: string[];
    invalidRecordCount: number;
  };
}) {
  if (value.dataQuality === "COMPLETE" && value.invalidRecordCount === 0)
    return null;
  return (
    <p role="status" className="gm-form-alert" style={{ marginTop: 10 }}>
      Chất lượng dữ liệu: <strong>{value.dataQuality}</strong> ·{" "}
      {value.invalidRecordCount} bản ghi bất thường.
      {value.warningCodes.length > 0 && <> ({value.warningCodes.join(", ")})</>}
    </p>
  );
}
// US-52: tách giờ ca công bố / ca hoàn tất / buổi hoàn tất / giờ công; null hiện "Chưa đủ dữ liệu" (không thành 0), ghi rõ PARTIAL.
function Summary({ value }: { value: PerformanceMetrics }) {
  return (
    <dl
      className="gm-facts"
      aria-label="Chỉ số hiệu suất"
      style={{ marginTop: 12 }}
    >
      <div>
        <dt>Giờ ca công bố</dt>
        <dd>
          {hours(value.plannedHours)} ({value.shiftCount ?? "Chưa xác định số"}{" "}
          ca)
        </dd>
      </div>
      <div>
        <dt>Giờ ca hoàn tất (COMPLETED)</dt>
        <dd>
          {hours(value.completedShiftHours)} (
          {value.completedShiftCount ?? "Chưa xác định số"} ca)
        </dd>
      </div>
      <div>
        <dt>Giờ buổi hoàn tất</dt>
        <dd>
          {hours(value.completedBookingHours)} (
          {value.completedBookingCount ?? "Chưa xác định số"} buổi)
        </dd>
      </div>
      <div>
        <dt>Tỷ lệ sử dụng ca</dt>
        <dd>
          <Rate value={value} />
        </dd>
      </div>
      <div>
        <dt>Tổng giờ công thực tế</dt>
        <dd>{hours(value.actualTotalHours)}</dd>
      </div>
      <div>
        <dt>Giờ công đã biết (CLOSED)</dt>
        <dd>
          {hours(value.knownActualHours)}; thiếu {value.missingCount} ca, đang
          mở {value.openCount} ca
        </dd>
      </div>
      <div className="gm-facts-wide">
        <dt>Chất lượng dữ liệu</dt>
        <dd>
          {value.dataQuality} · {value.invalidRecordCount} bản ghi bất thường
          {value.warningCodes.length > 0
            ? ` (${value.warningCodes.join(", ")})`
            : ""}
        </dd>
      </div>
    </dl>
  );
}
const trainerStatusLabel = (status: string | null) =>
  status === "ACTIVE"
    ? "Đang hoạt động"
    : status === "INACTIVE"
      ? "Ngừng hoạt động"
      : "Mồ côi";
const trainerStatusTone = (status: string | null) =>
  status === "ACTIVE" ? "good" : status === "INACTIVE" ? "neutral" : "warn";
// Nút chuyển trang cho các bảng của trang này.
function Pagination({
  value,
  change,
}: {
  value: PerformancePage<unknown>;
  change: (p: number) => void;
}) {
  return (
    <PuzzlerPagination
      page={value.page}
      totalPages={value.totalPages}
      label="Phân trang hiệu suất PT"
      onPage={change}
    />
  );
}
// Vỏ ngoài: chỉ hiện báo cáo khi đã đăng nhập.
export function TrainerPerformancePage() {
  const auth = useSyncExternalStore(apiClient.subscribe, apiClient.getSnapshot);
  return (
    <section className="auth-card gm-report">
      <h2>Báo cáo hiệu suất huấn luyện viên</h2>
      {auth.status === "authenticated" && auth.user?.roleCode === "ADMIN" ? (
        <PerformanceContent key={auth.user.id} />
      ) : (
        <p>Không có quyền truy cập.</p>
      )}
    </section>
  );
}
// Nội dung báo cáo hiệu suất: bộ lọc, bảng PT và chi tiết từng PT.
function PerformanceContent() {
  const [form, setForm] = useState(INITIAL),
    [filter, setFilter] = useState(INITIAL);
  const [list, setList] = useState<PerformanceList | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(""),
    [pages, setPages] = useState(PAGES);
  const { listRef, limit, ready } = useViewportList(
    () => {
      if (filter.page !== 1)
        setFilter({
          ...filter,
          fromDate: list?.range.fromDate ?? filter.fromDate,
          toDate: list?.range.toDate ?? filter.toDate,
          page: 1,
        });
    },
    { rowHeight: 56, headerHeight: 39 },
  );
  const sources = useViewportList(() => setPages(PAGES), {
    rowHeight: 145,
    headerHeight: 72,
    section: true,
    grouped: true,
  });
  const [detail, setDetail] = useState<PerformanceDetail | null>(null),
    [detailError, setDetailError] = useState(""),
    [detailLoading, setDetailLoading] = useState(false);
  const [revision, setRevision] = useState(0),
    [source, setSource] = useState<PerformanceSource | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [sourceTab, setSourceTab] =
    useState<(typeof SOURCES)[number]["key"]>("shifts");
  const [sourceState, setSourceState] = useState<{
    loading: boolean;
    error: string;
    data: AttendanceSource | BookingSource | AdminReview | null;
  }>({ loading: false, error: "", data: null });
  useEffect(() => {
    const refresh = () => setRevision((v) => v + 1);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, []);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setList(null);
    setDetail(null);
    setSource(null);
    trainerPerformanceApi
      .list(withListLimit(filter, limit), controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setList(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorText(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [filter, revision, ready, limit]);
  useEffect(() => {
    const controller = new AbortController();
    setDetail(null);
    setDetailError("");
    setDetailLoading(false);
    setSource(null);
    if (list && selected && sources.ready) {
      setDetailLoading(true);
      trainerPerformanceApi
        .detail(
          selected,
          list.range,
          withListLimit(pages, sources.limit),
          controller.signal,
        )
        .then((data) => {
          if (!controller.signal.aborted) setDetail(data);
        })
        .catch((e) => {
          if (!controller.signal.aborted) setDetailError(errorText(e));
        })
        .finally(() => {
          if (!controller.signal.aborted) setDetailLoading(false);
        });
    }
    return () => controller.abort();
  }, [selected, list, pages, sources.ready, sources.limit]);
  useEffect(() => {
    const controller = new AbortController();
    setSourceState({ loading: !!source, error: "", data: null });
    if (source)
      Promise.resolve()
        .then(() => trainerPerformanceApi.source(source, controller.signal))
        .then((data) => {
          if (!controller.signal.aborted)
            setSourceState({ loading: false, error: "", data });
        })
        .catch((e) => {
          if (!controller.signal.aborted)
            setSourceState({ loading: false, error: errorText(e), data: null });
        });
    return () => controller.abort();
  }, [source]);
  function apply(event: FormEvent) {
    event.preventDefault();
    setSelected("");
    setPages(PAGES);
    setFilter({ ...form, page: 1 });
  }
  function changePage(page: number) {
    if (list)
      setFilter({
        ...filter,
        fromDate: list.range.fromDate,
        toDate: list.range.toDate,
        page,
      });
  }
  return (
    <>
      {!error && (
        <ReportMetrics
          loading={loading || !list}
          label="Tổng toàn tập báo cáo"
          metrics={[
            {
              label: "Giờ ca dự kiến",
              value: list ? hours(list.totals.plannedHours) : "—",
              icon: "calendar",
            },
            {
              label: "Thời lượng dạy",
              value: list ? hours(list.totals.completedBookingHours) : "—",
              icon: "clock",
            },
            {
              label: "Buổi đã hoàn tất",
              value: list
                ? (list.totals.completedBookingCount ?? "Chưa xác định")
                : "—",
              icon: "trophy",
            },
          ]}
        />
      )}
      <div className="gm-desk-list">
        <FilterBar
          onSubmit={apply}
          onCancel={() => setForm(filter)}
          search={
            <SearchField
              label="Tìm tên hoặc ID trong bảng"
              placeholder="Nhập tên hoặc ID huấn luyện viên"
              maxLength={120}
              value={form.q}
              onChange={(e) => setForm({ ...form, q: e.target.value })}
            />
          }
          actions={
            <>
              <button
                type="button"
                className="secondary"
                disabled={!list}
                onClick={() => setInfoOpen(true)}
              >
                <Icon name="document" />
                Số liệu kỳ
              </button>
              <button
                type="button"
                className="secondary"
                title="Tải lại nguồn"
                onClick={() => {
                  if (list)
                    setFilter({
                      ...filter,
                      fromDate: list.range.fromDate,
                      toDate: list.range.toDate,
                    });
                  else setRevision((v) => v + 1);
                }}
                disabled={loading}
              >
                <Icon name="retry" label="Tải lại nguồn" />
              </button>
            </>
          }
        >
          <label>
            Từ ngày (VN)
            <input
              type="date"
              value={form.fromDate}
              onChange={(e) => setForm({ ...form, fromDate: e.target.value })}
            />
          </label>
          <label>
            Đến ngày (VN)
            <input
              type="date"
              value={form.toDate}
              onChange={(e) => setForm({ ...form, toDate: e.target.value })}
            />
          </label>
          <label>
            Mã PT (để trống xem tất cả)
            <input
              value={form.trainerId}
              onChange={(e) =>
                setForm({ ...form, trainerId: e.target.value.trim() })
              }
            />
          </label>
        </FilterBar>
        {loading && (
          <p className="sr-only" role="status">
            Đang tải báo cáo…
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {infoOpen && list && (
          <WorkspaceDialog
            title="Thời điểm và cách tính hiệu suất"
            onClose={() => setInfoOpen(false)}
          >
            <dl className="gm-facts">
              <div>
                <dt>Kỳ báo cáo (VN)</dt>
                <dd>
                  {formatDay(list.range.fromDate)} –{" "}
                  {formatDay(list.range.toDate)}
                </dd>
              </div>
              <div>
                <dt>Quan sát lúc</dt>
                <dd>{time(list.observedAt)}</dd>
              </div>
              <div>
                <dt>Phiên bản chỉ số</dt>
                <dd>{list.metricVersion}</dd>
              </div>
              <div>
                <dt>Bộ lọc PT</dt>
                <dd>{list.filter.trainerId ?? "Tất cả"}</dd>
              </div>
              {list.range.isOngoing && (
                <div className="gm-facts-wide">
                  <dt>Ghi chú kỳ đang diễn ra</dt>
                  <dd>
                    Kỳ chưa kết thúc; chỉ tính tới{" "}
                    {time(list.range.effectiveTo)}
                  </dd>
                </div>
              )}
            </dl>
            <Summary value={list.totals} />
            <p
              className="gm-form-note"
              style={{ marginTop: 12, marginBottom: 0 }}
            >
              Giờ hiển thị theo Việt Nam. Ca hoàn tất chỉ tính trạng thái
              COMPLETED; checkout và buổi đã dạy không tự hoàn tất ca. Đánh giá
              tính theo ngày gửi.
            </p>
            <div className="jk-dialog-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setInfoOpen(false)}
              >
                Đóng
              </button>
            </div>
          </WorkspaceDialog>
        )}
        <div
          className="gm-viewport-list"
          ref={listRef}
          aria-busy={loading || (!list && !error) || undefined}
        >
          {!error && (
            <>
              <div className="puzzler-scroll">
                {list && list.items.length === 0 && (
                  <PuzzlerEmpty>
                    <p>Chưa có dữ liệu hiệu suất trong kỳ này.</p>
                  </PuzzlerEmpty>
                )}
                <table
                  className="puzzler-table puzzler-rows-56"
                  aria-label="Hiệu suất theo PT"
                >
                  <PuzzlerColGroup
                    widths={[
                      "17%",
                      "16%",
                      "14%",
                      "12%",
                      "13%",
                      "10%",
                      "10%",
                      "8%",
                    ]}
                  />
                  <thead>
                    <tr>
                      <th>Huấn luyện viên</th>
                      <th>Trạng thái</th>
                      <th>Giờ ca</th>
                      <th>Giờ dạy</th>
                      <th>Giờ công</th>
                      <th>Sử dụng ca</th>
                      <th>Điểm</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list?.items.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <strong>{row.displayName ?? row.id}</strong>
                          <small className="gm-table-code" title={row.id}>
                            Mã {shortId(row.id)}
                          </small>
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <StatusChip tone={trainerStatusTone(row.status)}>
                            {trainerStatusLabel(row.status)}
                          </StatusChip>
                          {(row.summary.dataQuality !== "COMPLETE" ||
                            row.summary.invalidRecordCount > 0) && (
                            <>
                              {" "}
                              <StatusChip tone="warn">Cần đối soát</StatusChip>
                            </>
                          )}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {hours(row.summary.plannedHours)}
                          <small className="jk-table-date">
                            Hoàn tất: {hours(row.summary.completedShiftHours)}
                          </small>
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {hours(row.summary.completedBookingHours)}
                          <small className="jk-table-date">
                            {row.summary.completedBookingCount ?? "—"} buổi
                          </small>
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {hours(row.summary.actualTotalHours)}
                          {(row.summary.missingCount > 0 ||
                            row.summary.openCount > 0) && (
                            <small className="jk-table-date">
                              Thiếu {row.summary.missingCount} · Mở{" "}
                              {row.summary.openCount}
                            </small>
                          )}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <Rate value={row.summary} />
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {row.summary.averageRating !== null
                            ? `${row.summary.averageRating.toLocaleString("vi-VN", { maximumFractionDigits: 2 })} ★`
                            : "—"}
                          <small className="jk-table-date">
                            {row.summary.reviewCount ?? 0} lượt
                          </small>
                        </td>
                        <td>
                          {/^[a-f\d]{24}$/i.test(row.id) ? (
                            <button
                              type="button"
                              className="gm-row-link"
                              aria-label={`Chi tiết ${row.displayName ?? row.id}`}
                              onClick={() => {
                                setPages(PAGES);
                                setSelected(row.id);
                              }}
                            >
                              Xem <Icon name="next" />
                            </button>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                    <PuzzlerBlanks
                      columns={8}
                      count={(limit ?? 5) - (list?.items.length ?? 0)}
                      loading={loading || !list}
                    />
                  </tbody>
                </table>
              </div>
              <PuzzlerPagination
                page={list?.page ?? filter.page ?? 1}
                totalPages={list?.totalPages ?? 1}
                busy={loading || !list}
                label="Phân trang hiệu suất PT"
                onPage={changePage}
              />
            </>
          )}
        </div>
      </div>
      {selected && (
        <WorkspaceDialog
          wide
          title={
            detail
              ? `Chi tiết hiệu suất · ${detail.trainer.displayName ?? detail.trainer.id}`
              : "Chi tiết hiệu suất PT"
          }
          onClose={() => {
            setSelected("");
            setSource(null);
          }}
        >
          {detailLoading && (
            <p role="status" className="gm-form-note">
              Đang tải chi tiết…
            </p>
          )}
          {detailError && (
            <p role="alert" className="gm-form-alert">
              {detailError}
            </p>
          )}
          <div ref={sources.listRef}>
            {detail && (
              <>
                <dl className="gm-facts gm-facts-3">
                  <div>
                    <dt>Giờ ca dự kiến</dt>
                    <dd>
                      {hours(detail.summary.plannedHours)} (
                      {detail.summary.shiftCount ?? "—"} ca)
                    </dd>
                  </div>
                  <div>
                    <dt>Giờ ca hoàn tất</dt>
                    <dd>
                      {hours(detail.summary.completedShiftHours)} (
                      {detail.summary.completedShiftCount ?? "—"} ca)
                    </dd>
                  </div>
                  <div>
                    <dt>Thời lượng dạy PT</dt>
                    <dd>
                      {hours(detail.summary.completedBookingHours)} (
                      {detail.summary.completedBookingCount ?? "—"} buổi)
                    </dd>
                  </div>
                  <div>
                    <dt>Giờ công thực tế</dt>
                    <dd>{hours(detail.summary.actualTotalHours)}</dd>
                  </div>
                  <div>
                    <dt>Sử dụng ca</dt>
                    <dd>
                      <Rate value={detail.summary} />
                    </dd>
                  </div>
                  <div>
                    <dt>Đánh giá</dt>
                    <dd>
                      {detail.summary.averageRating !== null
                        ? `${detail.summary.averageRating.toLocaleString("vi-VN", { maximumFractionDigits: 2 })} ★`
                        : "—"}{" "}
                      ({detail.summary.reviewCount ?? 0} lượt)
                    </dd>
                  </div>
                </dl>
                <QualityBanner value={detail.summary} />
                {/* US-52: chi tiết là request riêng, ghi rõ thời điểm snapshot. */}
                <p className="gm-form-note" style={{ marginTop: 10 }}>
                  Snapshot chi tiết: {time(detail.observedAt)}. Request chi tiết
                  có thể thấy nguồn mới hơn bảng tổng.
                </p>
                <div className="gm-dialog-links" style={{ marginTop: 10 }}>
                  <Link
                    to={`/admin/trainers/activity?trainerId=${detail.trainer.id}`}
                  >
                    Ca và giờ công
                  </Link>
                  <Link
                    to={`/admin/trainer-reviews?trainerId=${detail.trainer.id}`}
                  >
                    Đánh giá PT
                  </Link>
                </div>
                <div
                  className="jk-desk-tabs"
                  role="group"
                  aria-label="Nhóm nguồn hiệu suất"
                  style={{ marginTop: 12, marginBottom: 0 }}
                >
                  {SOURCES.map(({ key, label }) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={sourceTab === key}
                      onClick={() => setSourceTab(key)}
                    >
                      {label} ({detail.sourcePages[key].total})
                    </button>
                  ))}
                </div>
                {SOURCES.filter((item) => item.key === sourceTab).map(
                  ({ key, page, label }) => (
                    <div key={key} className="gm-dialog-table-wrap">
                      <div className="puzzler-scroll">
                        <table className="puzzler-table" aria-label={label}>
                          <PuzzlerColGroup
                            widths={["22%", "22%", "22%", "24%", "10%"]}
                          />
                          <thead>
                            <tr>
                              <th>ID / Trạng thái</th>
                              <th>Thời gian gốc</th>
                              <th>Giao kỳ</th>
                              <th>Ghi nhận / Hoàn tất</th>
                              <th>Thao tác</th>
                            </tr>
                          </thead>
                          <tbody key={pages[page]}>
                            {detail.sourcePages[key].items.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={5}
                                  style={{
                                    textAlign: "center",
                                    color: "#526783",
                                  }}
                                >
                                  Không có nguồn trong kỳ.
                                </td>
                              </tr>
                            ) : (
                              <>
                                {detail.sourcePages[key].items.map((s) => (
                                  <tr key={s.id}>
                                    <td>
                                      <strong>{s.status}</strong>
                                      {s.rating !== null && ` · ${s.rating}★`}
                                      <small className="jk-table-date">
                                        {s.id}
                                      </small>
                                    </td>
                                    {/* US-52: hiện thời lượng gốc và phần giao kỳ (ms) để đối chiếu cách tính. */}
                                    <td>
                                      {time(s.startAt)}
                                      <small className="jk-table-date">
                                        → {time(s.endAt)} ·{" "}
                                        {s.rawMilliseconds === null
                                          ? "Chưa có interval đầy đủ"
                                          : `${s.rawMilliseconds} ms`}
                                      </small>
                                    </td>
                                    <td>
                                      {time(s.clippedStartAt)}
                                      <small className="jk-table-date">
                                        → {time(s.clippedEndAt)} ·{" "}
                                        {s.clippedMilliseconds === null
                                          ? "Chưa có dữ liệu"
                                          : `${s.clippedMilliseconds} ms`}
                                      </small>
                                    </td>
                                    <td>
                                      {time(s.recordedAt)}
                                      <small className="jk-table-date">
                                        {s.completedAt
                                          ? `Hoàn tất: ${time(s.completedAt)}`
                                          : (s.actorId ?? "—")}
                                      </small>
                                    </td>
                                    <td>
                                      {s.sourceLink ? (
                                        <button
                                          type="button"
                                          className="gm-row-link"
                                          aria-label={`Xem nguồn ${s.id}`}
                                          onClick={() => setSource(s)}
                                        >
                                          Xem <Icon name="next" />
                                        </button>
                                      ) : (
                                        "—"
                                      )}
                                    </td>
                                  </tr>
                                ))}
                                {detail.sourcePages[key].totalPages > 1 && (
                                  <PuzzlerBlanks
                                    columns={5}
                                    count={
                                      (sources.limit ??
                                        detail.sourcePages[key].limit ??
                                        4) -
                                      detail.sourcePages[key].items.length
                                    }
                                  />
                                )}
                              </>
                            )}
                          </tbody>
                        </table>
                      </div>
                      {detail.sourcePages[key].totalPages > 1 && (
                        <Pagination
                          value={detail.sourcePages[key]}
                          change={(p) => setPages({ ...pages, [page]: p })}
                        />
                      )}
                    </div>
                  ),
                )}
              </>
            )}
          </div>
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setSelected("");
                setSource(null);
              }}
            >
              Đóng
            </button>
          </div>
        </WorkspaceDialog>
      )}
      {source && (
        <WorkspaceDialog
          title={`Nguồn đối chiếu · ${source.id}`}
          onClose={() => setSource(null)}
        >
          {sourceState.loading && <p role="status">Đang tải nguồn…</p>}
          {sourceState.error && (
            <p role="alert" className="gm-form-alert">
              {sourceState.error}
            </p>
          )}
          {sourceState.data && <SourceAudit value={sourceState.data} />}
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => setSource(null)}
            >
              Đóng
            </button>
          </div>
        </WorkspaceDialog>
      )}
    </>
  );
}
// Hiện dữ liệu gốc (chấm công, buổi PT hoặc đánh giá) để đối chiếu với con số báo cáo.
function SourceAudit({
  value,
}: {
  value: AttendanceSource | BookingSource | AdminReview;
}) {
  if ("rating" in value)
    return (
      <dl className="gm-facts">
        <div>
          <dt>Mã đánh giá</dt>
          <dd>{value.id}</dd>
        </div>
        <div>
          <dt>Điểm đánh giá</dt>
          <dd>{value.rating} / 5 ★</dd>
        </div>
        <div>
          <dt>Học viên</dt>
          <dd>{value.memberDisplayName || "Chưa có tên"}</dd>
        </div>
        <div>
          <dt>Gửi lúc</dt>
          <dd>{time(value.createdAt)}</dd>
        </div>
        <div className="gm-facts-wide">
          <dt>Buổi gốc ({value.booking.id})</dt>
          <dd>
            {time(value.booking.startAt)} – {time(value.booking.endAt)}
          </dd>
        </div>
        <div className="gm-facts-wide">
          <dt>Nhận xét</dt>
          <dd style={{ whiteSpace: "pre-wrap", fontWeight: 500 }}>
            {value.comment || "Không có nhận xét."}
          </dd>
        </div>
      </dl>
    );
  if ("shift" in value)
    return (
      <>
        <dl className="gm-facts">
          <div>
            <dt>Trạng thái chấm công</dt>
            <dd>{value.state}</dd>
          </div>
          <div>
            <dt>Snapshot nguồn</dt>
            <dd>{time(value.asOf)}</dd>
          </div>
          <div>
            <dt>Giờ vào</dt>
            <dd>{time(value.shift.attendance.checkInAt)}</dd>
          </div>
          <div>
            <dt>Giờ ra</dt>
            <dd>{time(value.shift.attendance.checkOutAt)}</dd>
          </div>
        </dl>
        {value.events.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <strong style={{ fontSize: 12.5, color: "#142f53" }}>
              Lịch sử nguồn
            </strong>
            <ul className="gm-event-list">
              {value.events.map((event, i) => (
                <li key={event.id ?? i}>
                  <strong>{event.action}</strong> · {time(event.occurredAt)}
                  <small>
                    Người thực hiện: {event.actorId}
                    {event.reason ? ` · ${event.reason}` : ""}
                  </small>
                </li>
              ))}
            </ul>
          </div>
        )}
      </>
    );
  return (
    <>
      <dl className="gm-facts">
        <div>
          <dt>Mã buổi</dt>
          <dd>{value.id}</dd>
        </div>
        <div>
          <dt>Trạng thái</dt>
          <dd>{value.status}</dd>
        </div>
        <div className="gm-facts-wide">
          <dt>Thời gian</dt>
          <dd>
            {time(value.startAt)} – {time(value.endAt)}
          </dd>
        </div>
        <div>
          <dt>Xác nhận lúc</dt>
          <dd>{time(value.completedAt ?? null)}</dd>
        </div>
        <div>
          <dt>Người xác nhận</dt>
          <dd>{value.completedBy ?? "Chưa có"}</dd>
        </div>
      </dl>
      {value.events.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <strong style={{ fontSize: 12.5, color: "#142f53" }}>
            Lịch sử nguồn
          </strong>
          <ul className="gm-event-list">
            {value.events.map((event, i) => (
              <li key={i}>
                <strong>{event.action}</strong> · {time(event.occurredAt)}
                <small>
                  Người thực hiện: {event.actorId}
                  {event.reason ? ` · ${event.reason}` : ""}
                </small>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
