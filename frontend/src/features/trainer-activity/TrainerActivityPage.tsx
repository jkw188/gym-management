// Tầng giao diện – trang: Admin xem hoạt động của PT.
import { FilterBar } from '../../components/FilterBar';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { Icon } from '../../components/Icon';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { ReportMetrics } from '../reports/ReportMetrics';
import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useViewportList, withListLimit } from '../../components/useViewportList';
import { ApiError, apiClient } from '../../api/client';
import { useRecordId } from '../auth/OperationsRecordLink';
import { BookingCorrectionForm } from './BookingCorrectionForm';
import { formatAsOf } from '../pt-bookings/pt-booking-format';
import { formatDay } from '../../utils/day';
import { shortId } from '../../utils/labels';
import { trainerActivityApi, type ActivityDetail, type ActivityFilter, type ActivityList, type ActivitySummary, type AttendanceSource, type BookingSource, type Page } from './trainer-activity.api';

const time = (value: string | null | undefined) =>
  value ? formatAsOf(value) : "Chưa có dữ liệu";
const errorText = (error: unknown) =>
  error instanceof ApiError
    ? error.details?.map((item) => item.message).join(" ") || error.message
    : "Không tải được dữ liệu. Vui lòng thử lại.";
const INITIAL: ActivityFilter = {
  q: "",
  trainerId: "",
  fromDate: "",
  toDate: "",
  page: 1,
};

// Vỏ ngoài: đọc mã buổi trên địa chỉ rồi dựng nội dung khi đã đăng nhập.
export function TrainerActivityPage() {
  const bookingId = useRecordId("bookingId");
  const auth = useSyncExternalStore(apiClient.subscribe, apiClient.getSnapshot);
  return (
    <section className="auth-card gm-report">
      <h2>Đối chiếu chấm công và buổi PT</h2>
      {auth.status === "authenticated" && auth.user?.roleCode === "ADMIN" ? (
        <ActivityContent
          key={`${auth.user.id}:${bookingId}`}
          bookingId={bookingId}
        />
      ) : (
        <p>Không có quyền truy cập.</p>
      )}
    </section>
  );
}
// Các con số tổng hợp về ca, chấm công và buổi PT.
function Summary({ value }: { value: ActivitySummary }) {
  return (
    <dl>
      <dt>Tổng ca</dt>
      <dd>{value.shiftCount}</dd>
      <dt>Chấm công CLOSED / OPEN / MISSING</dt>
      <dd>
        {value.attendanceClosed} / {value.attendanceOpen} /{" "}
        {value.attendanceMissing}
      </dd>
      <dt>Tổng giờ thực tế (chỉ CLOSED hợp lệ)</dt>
      <dd>
        {(value.actualMinutesTotal / 60).toLocaleString("vi-VN", {
          maximumFractionDigits: 2,
        })}{" "}
        giờ ({value.actualMinutesTotal} phút)
      </dd>
      <dt>Tổng buổi PT</dt>
      <dd>{value.bookingCount}</dd>
      <dt>Đã xác nhận hoàn tất</dt>
      <dd>{value.completedCount}</dd>
      <dt>Chờ xác nhận (BOOKED)</dt>
      <dd>{value.pendingCompletionCount}</dd>
      <dt>Đã hủy</dt>
      <dd>{value.cancelledCount}</dd>
    </dl>
  );
}
// Nút chuyển trang; đang gửi lệnh thì khóa lại.
function Pagination({
  data,
  change,
  locked,
}: {
  data: Page<unknown>;
  change: (page: number) => void;
  locked: boolean;
}) {
  return (
    <PuzzlerPagination
      page={data.page}
      totalPages={data.totalPages}
      busy={locked}
      label="Phân trang đối chiếu PT"
      onPage={change}
    />
  );
}
// Cảnh báo dữ liệu nguồn có chỗ cần đối chiếu.
function Issues({
  values,
  inline = false,
}: {
  values: string[];
  inline?: boolean;
}) {
  if (!values.length) return null;
  const text = `Cần đối chiếu dữ liệu nguồn: ${values.join(", ")}`;
  return inline ? (
    <small className="jk-table-date" role="status" title={text}>
      {text}
    </small>
  ) : (
    <p role="status">{text}</p>
  );
}
// Nội dung trang hoạt động PT: bộ lọc, danh sách PT, ca và buổi của từng PT.
function ActivityContent({ bookingId }: { bookingId: string }) {
  const [form, setForm] = useState(INITIAL);
  const [filter, setFilter] = useState(INITIAL);
  const [list, setList] = useState<ActivityList | null>(null);
  const [listError, setListError] = useState("");
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState("");
  const [pages, setPages] = useState({ shiftPage: 1, bookingPage: 1 });
  const { listRef, limit, ready } = useViewportList(
    () =>
      setFilter((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      ),
    { rowHeight: 56, headerHeight: 39 },
  );
  const sources = useViewportList(
    () => setPages({ shiftPage: 1, bookingPage: 1 }),
    { rowHeight: 195, headerHeight: 0, section: true, grouped: true },
  );
  const [detail, setDetail] = useState<ActivityDetail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [detailLoading, setDetailLoading] = useState(false);
  const [source, setSource] = useState<{
    kind: "attendance" | "booking";
    id: string;
  } | null>(bookingId ? { kind: "booking", id: bookingId } : null);
  const [sourceData, setSourceData] = useState<
    AttendanceSource | BookingSource | null
  >(null);
  const [sourceError, setSourceError] = useState("");
  const [sourceLoading, setSourceLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [infoOpen, setInfoOpen] = useState(false);
  const [detailTab, setDetailTab] = useState<"shifts" | "bookings">("shifts");
  const [correctionLocked, setCorrectionLocked] = useState(false);
  const refresh = () => setRevision((value) => value + 1);

  // Focus/online and explicit refresh re-read committed source changes; never mutate reporting endpoints.
  useEffect(() => {
    const refresh = () => setRevision((value) => value + 1);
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
    setList(null);
    setListError("");
    trainerActivityApi
      .list(withListLimit(filter, limit), controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setList(data);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setListError(errorText(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [filter, revision, ready, limit]);
  const fromDate = list?.range.fromDate;
  const toDate = list?.range.toDate;
  useEffect(() => {
    const controller = new AbortController();
    setDetail(null);
    setDetailError("");
    setDetailLoading(false);
    if (selected && fromDate && toDate && sources.ready) {
      setDetailLoading(true);
      trainerActivityApi
        .detail(
          selected,
          withListLimit({ fromDate, toDate }, sources.limit),
          pages.shiftPage,
          pages.bookingPage,
          controller.signal,
        )
        .then((data) => {
          if (!controller.signal.aborted) setDetail(data);
        })
        .catch((error) => {
          if (!controller.signal.aborted) setDetailError(errorText(error));
        })
        .finally(() => {
          if (!controller.signal.aborted) setDetailLoading(false);
        });
    }
    return () => controller.abort();
  }, [
    selected,
    fromDate,
    toDate,
    pages,
    revision,
    sources.ready,
    sources.limit,
  ]);
  useEffect(() => {
    const controller = new AbortController();
    setSourceData(null);
    setSourceError("");
    setSourceLoading(false);
    if (source) {
      setSourceLoading(true);
      const request =
        source.kind === "attendance"
          ? trainerActivityApi.attendance(source.id, controller.signal)
          : trainerActivityApi.booking(source.id, controller.signal);
      request
        .then((data) => {
          if (!controller.signal.aborted) setSourceData(data);
        })
        .catch((error) => {
          if (!controller.signal.aborted) setSourceError(errorText(error));
        })
        .finally(() => {
          if (!controller.signal.aborted) setSourceLoading(false);
        });
    }
    return () => controller.abort();
  }, [source, revision]);
  function apply(event: FormEvent) {
    event.preventDefault();
    if (correctionLocked) return;
    setSelected("");
    setSource(null);
    setPages({ shiftPage: 1, bookingPage: 1 });
    setFilter({ ...form, q: form.q?.trim() ?? "", page: 1 });
  }
  return (
    <>
      {bookingId && sourceContent()}
      {!listError && (
        <ReportMetrics
          loading={loading || !list}
          label="Tổng toàn bộ tập lọc"
          metrics={[
            {
              label: "Tổng ca",
              value: list?.summary.shiftCount ?? "—",
              icon: "calendar",
            },
            {
              label: "Đã chấm công đủ",
              value: list?.summary.attendanceClosed ?? "—",
              icon: "clock",
            },
            {
              label: "Ca chưa có chấm công",
              value: list?.summary.attendanceMissing ?? "—",
              icon: "user",
            },
            {
              label: "Buổi PT đã hoàn tất",
              value: list?.summary.completedCount ?? "—",
              icon: "weights",
            },
          ]}
        />
      )}
      <div className="gm-desk-list">
        <FilterBar
          onSubmit={apply}
          onCancel={() => setForm((current) => ({ ...filter, q: current.q }))}
          search={
            <SearchField
              label="Tìm huấn luyện viên"
              placeholder="Tên hoặc mã huấn luyện viên"
              maxLength={120}
              value={form.q ?? ""}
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
                title="Tải lại dữ liệu"
                onClick={() => setRevision((value) => value + 1)}
              >
                <Icon name="retry" label="Tải lại dữ liệu" />
              </button>
            </>
          }
        >
          <label>
            Mã PT (tùy chọn)
            <input
              value={form.trainerId}
              onChange={(e) => setForm({ ...form, trainerId: e.target.value })}
            />
          </label>
          <label>
            Từ ngày
            <input
              type="date"
              value={form.fromDate}
              onChange={(e) => setForm({ ...form, fromDate: e.target.value })}
            />
          </label>
          <label>
            Đến ngày
            <input
              type="date"
              value={form.toDate}
              onChange={(e) => setForm({ ...form, toDate: e.target.value })}
            />
          </label>
        </FilterBar>
        {loading && (
          <p className="sr-only" role="status">
            Đang tải báo cáo...
          </p>
        )}
        {listError && (
          <div role="alert">
            {listError}
            <button onClick={() => setRevision((value) => value + 1)}>
              Thử lại
            </button>
          </div>
        )}
        {infoOpen && list && (
          <WorkspaceDialog
            title="Kỳ báo cáo và số liệu chi tiết"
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
                <dt>Dữ liệu tại</dt>
                <dd>{time(list.asOf)}</dd>
              </div>
              <div>
                <dt>Tổng ca</dt>
                <dd>{list.summary.shiftCount}</dd>
              </div>
              <div>
                <dt>Đã chấm công đủ (có giờ vào và ra)</dt>
                <dd>{list.summary.attendanceClosed}</dd>
              </div>
              <div>
                <dt>Đã vào, chưa ra</dt>
                <dd>{list.summary.attendanceOpen}</dd>
              </div>
              <div>
                <dt>
                  Chưa có chấm công (tính cả ca đã hủy và ca chưa tới giờ)
                </dt>
                <dd>{list.summary.attendanceMissing}</dd>
              </div>
              <div>
                <dt>Buổi PT hoàn tất / Tổng</dt>
                <dd>
                  {list.summary.completedCount} / {list.summary.bookingCount}
                </dd>
              </div>
              <div>
                <dt>Chờ xác nhận / Hủy</dt>
                <dd>
                  {list.summary.pendingCompletionCount} /{" "}
                  {list.summary.cancelledCount}
                </dd>
              </div>
              <div className="gm-facts-wide">
                <dt>Tổng giờ thực tế (ca chấm công đủ, hợp lệ)</dt>
                <dd>
                  {(list.summary.actualMinutesTotal / 60).toLocaleString(
                    "vi-VN",
                    { maximumFractionDigits: 2 },
                  )}{" "}
                  giờ ({list.summary.actualMinutesTotal} phút)
                </dd>
              </div>
            </dl>
            <p
              className="gm-form-note"
              style={{ marginTop: 12, marginBottom: 0 }}
            >
              Lọc theo giờ bắt đầu ca và buổi PT, múi giờ Việt Nam. Mặc định 30
              ngày gần nhất, tối đa 366 ngày.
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
          aria-busy={loading || (!list && !listError) || undefined}
        >
          {!listError && (
            <>
              <div className="puzzler-scroll">
                {list && list.items.length === 0 && (
                  <PuzzlerEmpty>
                    <p>Không có PT hoặc nguồn phù hợp.</p>
                  </PuzzlerEmpty>
                )}
                <table
                  className="puzzler-table puzzler-rows-56"
                  aria-label="Danh sách PT (gồm PT ngừng hoạt động)"
                >
                  <PuzzlerColGroup widths={["34%", "28%", "22%", "16%"]} />
                  <thead>
                    <tr>
                      <th>Huấn luyện viên</th>
                      <th>Mã hồ sơ</th>
                      <th>Trạng thái</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list?.items.map((trainer) => (
                      <tr key={trainer.id}>
                        <td>
                          {trainer.displayName ?? "Thiếu hồ sơ/tài khoản PT"}
                          <Issues values={trainer.dataIssue} inline />
                        </td>
                        <td>
                          <span className="gm-table-code" title={trainer.id}>
                            {shortId(trainer.id)}
                          </span>
                        </td>
                        <td>
                          <StatusChip
                            tone={
                              trainer.status === "ACTIVE" ? "good" : "neutral"
                            }
                          >
                            {trainer.status === "ACTIVE"
                              ? "Hoạt động"
                              : trainer.status === "INACTIVE"
                                ? "Ngừng hoạt động"
                                : (trainer.status ?? "Không có trạng thái")}
                          </StatusChip>
                        </td>
                        <td>
                          {/^[a-f0-9]{24}$/i.test(trainer.id) && (
                            <button
                              type="button"
                              className="gm-row-link"
                              aria-label={`Đối chiếu ${trainer.displayName ?? trainer.id}`}
                              disabled={correctionLocked}
                              onClick={() => {
                                setSelected(trainer.id);
                                setPages({ shiftPage: 1, bookingPage: 1 });
                                setSource(null);
                              }}
                            >
                              Đối chiếu <Icon name="next" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    <PuzzlerBlanks
                      columns={4}
                      count={(limit ?? 5) - (list?.items.length ?? 0)}
                      loading={loading || !list}
                    />
                  </tbody>
                </table>
              </div>
              <PuzzlerPagination
                page={list?.page ?? filter.page ?? 1}
                totalPages={list?.totalPages ?? 1}
                busy={correctionLocked || loading || !list}
                label="Phân trang đối chiếu PT"
                onPage={(page) => {
                  setSelected("");
                  setSource(null);
                  setFilter({ ...filter, page });
                }}
              />
            </>
          )}
        </div>
      </div>
      {selected && !bookingId && (
        <WorkspaceDialog
          wide
          title={
            detail
              ? `Đối chiếu · ${detail.trainer.displayName ?? detail.trainer.id}`
              : "Đối chiếu hoạt động PT"
          }
          busy={correctionLocked}
          onClose={() => {
            if (!correctionLocked) {
              setSelected("");
              setSource(null);
            }
          }}
        >
          {detailLoading && (
            <p role="status" className="gm-form-note">
              Đang tải chi tiết…
            </p>
          )}
          {detailError && (
            <div role="alert" className="gm-form-alert">
              <p>{detailError}</p>
              <button
                type="button"
                className="secondary"
                onClick={() => setRevision((value) => value + 1)}
              >
                Thử lại
              </button>
            </div>
          )}
          <div ref={sources.listRef}>
            {detail && (
              <>
                <dl className="gm-facts gm-facts-3">
                  <div>
                    <dt>Kỳ báo cáo (VN)</dt>
                    <dd>
                      {formatDay(detail.range.fromDate)} –{" "}
                      {formatDay(detail.range.toDate)}
                    </dd>
                  </div>
                  <div>
                    <dt>Tổng ca / Đã chấm công đủ</dt>
                    <dd>
                      {detail.summary.shiftCount} /{" "}
                      {detail.summary.attendanceClosed}
                    </dd>
                  </div>
                  <div>
                    <dt>Giờ thực tế</dt>
                    <dd>
                      {(detail.summary.actualMinutesTotal / 60).toLocaleString(
                        "vi-VN",
                        { maximumFractionDigits: 2 },
                      )}{" "}
                      giờ
                    </dd>
                  </div>
                  <div>
                    <dt>Buổi PT hoàn tất / Tổng</dt>
                    <dd>
                      {detail.summary.completedCount} /{" "}
                      {detail.summary.bookingCount}
                    </dd>
                  </div>
                  <div>
                    <dt>Chờ xác nhận / Hủy</dt>
                    <dd>
                      {detail.summary.pendingCompletionCount} /{" "}
                      {detail.summary.cancelledCount}
                    </dd>
                  </div>
                  <div>
                    <dt>Dữ liệu tại</dt>
                    <dd>{time(detail.asOf)}</dd>
                  </div>
                </dl>
                <Issues values={detail.trainer.dataIssue} />
                <div
                  className="jk-desk-tabs"
                  role="group"
                  aria-label="Nguồn đối chiếu"
                  style={{ marginTop: 12, marginBottom: 0 }}
                >
                  <button
                    type="button"
                    aria-pressed={detailTab === "shifts"}
                    onClick={() => setDetailTab("shifts")}
                  >
                    Ca và chấm công ({detail.shiftsPage.total})
                  </button>
                  <button
                    type="button"
                    aria-pressed={detailTab === "bookings"}
                    onClick={() => setDetailTab("bookings")}
                  >
                    Buổi PT ({detail.bookingsPage.total})
                  </button>
                </div>
                {detailTab === "shifts" && (
                  <div className="gm-dialog-table-wrap">
                    <div className="puzzler-scroll">
                      <table
                        className="puzzler-table"
                        aria-label="Ca và chấm công"
                      >
                        <PuzzlerColGroup
                          widths={["21%", "14%", "14%", "27%", "14%", "10%"]}
                        />
                        <thead>
                          <tr>
                            <th>Giờ ca</th>
                            <th>Trạng thái</th>
                            <th>Chấm công</th>
                            <th>Giờ thực tế</th>
                            <th>Thời lượng</th>
                            <th>Thao tác</th>
                          </tr>
                        </thead>
                        <tbody key={pages.shiftPage}>
                          {detail.shiftsPage.items.length === 0 ? (
                            <tr>
                              <td
                                colSpan={6}
                                style={{
                                  textAlign: "center",
                                  color: "#526783",
                                }}
                              >
                                Không có ca trong kỳ.
                              </td>
                            </tr>
                          ) : (
                            <>
                              {detail.shiftsPage.items.map((shift) => (
                                <tr key={shift.id}>
                                  {/* US-32-TC05: hiện đủ giờ bắt đầu và kết thúc ca, kèm cảnh báo dữ liệu nguồn. */}
                                  <td>
                                    <strong>{time(shift.startAt)}</strong>
                                    <small className="jk-table-date">
                                      → {time(shift.endAt)} ·{" "}
                                      {shift.location || "—"}
                                    </small>
                                    <Issues values={shift.dataIssue} inline />
                                  </td>
                                  <td>
                                    <StatusChip
                                      tone={
                                        shift.status === "COMPLETED"
                                          ? "good"
                                          : shift.status === "CONFIRMED"
                                            ? "info"
                                            : "warn"
                                      }
                                    >
                                      {shift.status}
                                    </StatusChip>
                                  </td>
                                  <td>
                                    <StatusChip
                                      tone={
                                        shift.attendance.state === "CLOSED"
                                          ? "good"
                                          : shift.attendance.state === "OPEN"
                                            ? "info"
                                            : "warn"
                                      }
                                    >
                                      {shift.attendance.state}
                                    </StatusChip>
                                  </td>
                                  <td>
                                    {time(shift.attendance.checkInAt)} –{" "}
                                    {time(shift.attendance.checkOutAt)}
                                  </td>
                                  {/* US-32-TC03: thiếu phút không hiện thành 0. */}
                                  <td>
                                    {shift.attendance.actualMinutes === null
                                      ? "Chưa có dữ liệu hợp lệ"
                                      : `${shift.attendance.actualMinutes} phút`}
                                  </td>
                                  <td>
                                    <button
                                      type="button"
                                      className="gm-row-link"
                                      aria-label="Xem nguồn ca/chấm công"
                                      disabled={correctionLocked}
                                      onClick={() =>
                                        setSource({
                                          kind: "attendance",
                                          id: shift.id,
                                        })
                                      }
                                    >
                                      Xem <Icon name="next" />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                              {detail.shiftsPage.totalPages > 1 && (
                                <PuzzlerBlanks
                                  columns={6}
                                  count={
                                    (sources.limit ??
                                      detail.shiftsPage.limit ??
                                      4) - detail.shiftsPage.items.length
                                  }
                                />
                              )}
                            </>
                          )}
                        </tbody>
                      </table>
                    </div>
                    {detail.shiftsPage.totalPages > 1 && (
                      <Pagination
                        locked={correctionLocked}
                        data={detail.shiftsPage}
                        change={(shiftPage) => {
                          setSource(null);
                          setPages({ ...pages, shiftPage });
                        }}
                      />
                    )}
                  </div>
                )}
                {detailTab === "bookings" && (
                  <div className="gm-dialog-table-wrap">
                    <div className="puzzler-scroll">
                      <table className="puzzler-table" aria-label="Buổi PT">
                        <PuzzlerColGroup
                          widths={["27%", "15%", "24%", "22%", "12%"]}
                        />
                        <thead>
                          <tr>
                            <th>Giờ buổi PT</th>
                            <th>Trạng thái</th>
                            <th>Xác nhận lúc</th>
                            <th>Người xác nhận</th>
                            <th>Thao tác</th>
                          </tr>
                        </thead>
                        <tbody key={pages.bookingPage}>
                          {detail.bookingsPage.items.length === 0 ? (
                            <tr>
                              <td
                                colSpan={5}
                                style={{
                                  textAlign: "center",
                                  color: "#526783",
                                }}
                              >
                                Không có buổi PT trong kỳ.
                              </td>
                            </tr>
                          ) : (
                            <>
                              {detail.bookingsPage.items.map((booking) => (
                                <tr key={booking.id}>
                                  <td>
                                    <strong>{time(booking.startAt)}</strong>
                                    <small className="jk-table-date">
                                      → {time(booking.endAt)}
                                    </small>
                                    <Issues values={booking.dataIssue} inline />
                                  </td>
                                  <td>
                                    <StatusChip
                                      tone={
                                        booking.status === "COMPLETED"
                                          ? "good"
                                          : booking.status === "CANCELLED"
                                            ? "bad"
                                            : "info"
                                      }
                                    >
                                      {booking.status}
                                    </StatusChip>
                                  </td>
                                  <td>{time(booking.completedAt)}</td>
                                  <td>{booking.completedBy ?? "—"}</td>
                                  <td>
                                    <button
                                      type="button"
                                      className="gm-row-link"
                                      aria-label="Xem nguồn buổi PT"
                                      disabled={correctionLocked}
                                      onClick={() =>
                                        setSource({
                                          kind: "booking",
                                          id: booking.id,
                                        })
                                      }
                                    >
                                      Xem <Icon name="next" />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                              {detail.bookingsPage.totalPages > 1 && (
                                <PuzzlerBlanks
                                  columns={5}
                                  count={
                                    (sources.limit ??
                                      detail.bookingsPage.limit ??
                                      4) - detail.bookingsPage.items.length
                                  }
                                />
                              )}
                            </>
                          )}
                        </tbody>
                      </table>
                    </div>
                    {detail.bookingsPage.totalPages > 1 && (
                      <Pagination
                        locked={correctionLocked}
                        data={detail.bookingsPage}
                        change={(bookingPage) => {
                          setSource(null);
                          setPages({ ...pages, bookingPage });
                        }}
                      />
                    )}
                  </div>
                )}
              </>
            )}
          </div>
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              disabled={correctionLocked}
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
      {!bookingId && source && (
        <WorkspaceDialog
          title={
            source.kind === "attendance"
              ? `Nguồn chấm công · ${source.id}`
              : `Nguồn buổi PT · ${source.id}`
          }
          busy={correctionLocked}
          onClose={() => {
            if (!correctionLocked) setSource(null);
          }}
        >
          {sourceContent()}
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              disabled={correctionLocked}
              onClick={() => setSource(null)}
            >
              Đóng
            </button>
          </div>
        </WorkspaceDialog>
      )}
    </>
  );

  function sourceContent() {
    return (
      <>
        {sourceLoading && (
          <p role="status" className="gm-form-note">
            Đang tải nguồn…
          </p>
        )}
        {sourceError && (
          <div role="alert" className="gm-form-alert">
            <p>{sourceError}</p>
            <button type="button" className="secondary" onClick={refresh}>
              Thử lại
            </button>
          </div>
        )}
        {sourceData && <SourceView value={sourceData} />}
        {source?.kind === "booking" && (
          <div
            className="gm-form-meta"
            style={{ marginTop: 12, marginBottom: 0 }}
          >
            <BookingCorrectionForm
              key={source.id}
              id={source.id}
              booking={
                sourceData &&
                !("shift" in sourceData) &&
                sourceData.id === source.id
                  ? sourceData
                  : undefined
              }
              onLock={setCorrectionLocked}
              onRefresh={refresh}
            />
          </div>
        )}
      </>
    );
  }
}
// Chi tiết dữ liệu gốc của một ca hoặc một buổi PT.
function SourceView({ value }: { value: AttendanceSource | BookingSource }) {
  return (
    <section aria-label="Chi tiết nguồn">
      {"shift" in value ? (
        <>
          <dl className="gm-facts">
            <div>
              <dt>Mã ca</dt>
              <dd>{value.shift.id}</dd>
            </div>
            <div>
              <dt>Trạng thái chấm công</dt>
              <dd>
                {value.state} ({value.shift.status})
              </dd>
            </div>
            <div className="gm-facts-wide">
              <dt>Giờ ca</dt>
              <dd>
                {time(value.shift.startAt)} – {time(value.shift.endAt)}
              </dd>
            </div>
            <div>
              <dt>Giờ vào / ra</dt>
              <dd>
                {time(value.shift.attendance.checkInAt)} –{" "}
                {time(value.shift.attendance.checkOutAt)}
              </dd>
            </div>
            <div>
              <dt>Thời lượng</dt>
              <dd>
                {value.shift.attendance.actualMinutes === null
                  ? "—"
                  : `${value.shift.attendance.actualMinutes} phút`}
              </dd>
            </div>
            <div>
              <dt>Người ghi vào / ra</dt>
              <dd>
                {value.shift.attendance.recordedBy ?? "—"} /{" "}
                {value.shift.attendance.checkedOutBy ?? "—"}
              </dd>
            </div>
            <div>
              <dt>Hiệu chỉnh gần nhất</dt>
              <dd>{time(value.shift.attendance.lastCorrectedAt)}</dd>
            </div>
          </dl>
          <Issues values={value.shift.dataIssue} />
        </>
      ) : (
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
              <dd>{time(value.completedAt)}</dd>
            </div>
            <div>
              <dt>Người xác nhận</dt>
              <dd>
                {value.completedBy ?? "—"} (v{value.completionRevision})
              </dd>
            </div>
            <div className="gm-facts-wide">
              <dt>Gói nguồn / Quota</dt>
              <dd>
                {value.quotaSource.membershipId} ·{" "}
                {value.quotaSource.sessionsUsed ?? "—"}/
                {value.quotaSource.sessionsQuota ?? "—"} buổi
              </dd>
            </div>
          </dl>
        </>
      )}
      {value.events.length > 0 && (
        <div
          className="gm-form-meta"
          style={{ marginTop: 12, marginBottom: 0 }}
        >
          <strong
            style={{
              display: "block",
              fontSize: 12,
              color: "#354666",
              marginBottom: 4,
            }}
          >
            Lịch sử sự kiện ({value.events.length})
          </strong>
          {value.events.map((event, index) => (
            <p
              key={"id" in event ? event.id : index}
              style={{ margin: "4px 0 0", fontSize: 12, color: "#425a79" }}
            >
              <b>{event.action}</b> · {time(event.occurredAt)} · {event.actorId}
              {event.reason ? ` (${event.reason})` : ""}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
