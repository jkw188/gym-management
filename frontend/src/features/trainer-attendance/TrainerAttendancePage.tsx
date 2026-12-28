// Tầng giao diện – trang: xem và ghi chấm công ca dạy của PT.
import { formatAsOf, formatDate, formatRange } from '../pt-bookings/pt-booking-format';
import { FilterBar } from '../../components/FilterBar';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { Icon } from '../../components/Icon';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useViewportList, withListLimit } from '../../components/useViewportList';
import { ApiError, apiClient } from '../../api/client';
import { attendanceApi, type AttendanceDetail, type AttendanceFilter, type AttendancePage, type PendingAttendance } from './attendance.api';

const time = (value?: string | null) =>
  value ? formatAsOf(value) : "Chưa có dữ liệu";
// Hai mốc giờ cùng ngày thì chỉ ghi ngày một lần: "21/12/2026 07:00–11:00".
const timeRange = (start?: string | null, end?: string | null) => {
  if (!start && !end) return "Chưa có dữ liệu";
  if (start && end && formatDate(start) === formatDate(end))
    return `${formatDate(start)} ${formatRange(start, end)}`;
  return `${time(start)} – ${time(end)}`;
};
const localTime = (value?: string | null) =>
  value
    ? new Date(Date.parse(value) + 7 * 3600000).toISOString().slice(0, 23)
    : "";
const message = (error: unknown) =>
  error instanceof Error ? error.message : "Không tải được dữ liệu";
const initialFilter: AttendanceFilter = {
  q: "",
  fromDate: "",
  toDate: "",
  trainerId: "",
  status: "",
  page: 1,
};
const shiftStatuses: Record<string, string> = {
  SCHEDULED: "Ca nháp",
  CONFIRMED: "Đã xác nhận",
  COMPLETED: "Đã hoàn tất",
  CANCELLED: "Đã hủy",
};
const attendanceLabels: Record<string, string> = {
  MISSING: "Chưa chấm công",
  OPEN: "Đã ghi vào",
  CLOSED: "Đã ghi ra",
};

// Vỏ ngoài: chỉ hiện nội dung khi đã đăng nhập.
export function TrainerAttendancePage() {
  const auth = useSyncExternalStore(apiClient.subscribe, apiClient.getSnapshot);
  return (
    <section className="auth-card">
      <h2>Chấm công huấn luyện viên</h2>
      {auth.status === "authenticated" &&
      auth.user &&
      ["ADMIN", "STAFF"].includes(auth.user.roleCode) ? (
        <AttendanceContent
          key={auth.user.id}
          admin={auth.user.roleCode === "ADMIN"}
        />
      ) : (
        <p>Không có quyền truy cập.</p>
      )}
    </section>
  );
}
// Nội dung trang chấm công. admin = true thì có thêm quyền sửa chấm công.
function AttendanceContent({ admin }: { admin: boolean }) {
  const [form, setForm] = useState(initialFilter),
    [filter, setFilter] = useState(initialFilter);
  const [list, setList] = useState<AttendancePage | null>(null),
    [selected, setSelected] = useState("");
  const [detail, setDetail] = useState<AttendanceDetail | null>(null);
  const [loading, setLoading] = useState(false),
    [detailLoading, setDetailLoading] = useState(false);
  const [listError, setListError] = useState(""),
    [detailError, setDetailError] = useState("");
  const [error, setError] = useState(""),
    [success, setSuccess] = useState(""),
    [revision, setRevision] = useState(0);
  const [verified, setVerified] = useState(false),
    [note, setNote] = useState("");
  const [correction, setCorrection] = useState(false),
    [checkIn, setCheckIn] = useState(""),
    [checkOut, setCheckOut] = useState(""),
    [reason, setReason] = useState("");
  const [pending, setPending] = useState<PendingAttendance | null>(null),
    [busy, setBusy] = useState(false);
  const active = useRef(true),
    submitting = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const { listRef, limit, ready } = useViewportList(
    () =>
      setFilter((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      ),
    { rowHeight: 42, headerHeight: 39 },
  );
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setLoading(true);
    setList(null);
    setListError("");
    attendanceApi
      .list(withListLimit(filter, limit), controller.signal)
      .then(
        (value) => {
          if (!controller.signal.aborted) setList(value);
        },
        (err) => {
          if (!controller.signal.aborted) setListError(message(err));
        },
      )
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [filter, revision, ready, limit]);
  useEffect(() => {
    setDetail(null);
    setDetailError("");
    setVerified(false);
    setCorrection(false);
    setNote("");
    if (!selected) return;
    const controller = new AbortController();
    setDetailLoading(true);
    attendanceApi
      .detail(selected, controller.signal)
      .then(
        (value) => {
          if (controller.signal.aborted) return;
          setDetail(value);
          setNote(value.note ?? "");
        },
        (err) => {
          if (!controller.signal.aborted) setDetailError(message(err));
        },
      )
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [selected, revision]);
  const done = () => {
    setPending(null);
    setError("");
    setSuccess("Đã lưu chấm công.");
    setRevision((value) => value + 1);
  };
  async function execute(command: PendingAttendance, lookup = false) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    setSuccess("");
    setPending(command);
    try {
      if (lookup) await attendanceApi.lookup(command);
      else await attendanceApi.send(command);
      if (active.current) done();
    } catch (err) {
      if (!active.current) return;
      const uncertain =
        lookup ||
        !(err instanceof ApiError) ||
        !err.status ||
        err.status >= 500;
      setError(
        uncertain
          ? `${message(err)} Chưa xác định kết quả. Giữ nguyên khóa và tra cứu hoặc gửi lại.`
          : message(err),
      );
      if (!uncertain) {
        setPending(null);
        if (err instanceof ApiError && err.status === 409)
          setRevision((value) => value + 1);
      }
    } finally {
      submitting.current = false;
      if (active.current) setBusy(false);
    }
  }
  function submit(
    operation: PendingAttendance["operation"],
    event?: FormEvent,
  ) {
    event?.preventDefault();
    if (!detail || pending || !verified || submitting.current) return;
    const version = detail.shift.attendance.version;
    const body: PendingAttendance["body"] = { note: note.trim() };
    if (
      operation !== "ATTENDANCE_CHECK_IN" &&
      detail.state !== "MISSING" &&
      version !== null
    )
      body.version = version;
    if (operation === "ATTENDANCE_CORRECT") {
      body.checkInAt = `${checkIn}+07:00`;
      if (checkOut) body.checkOutAt = `${checkOut}+07:00`;
      body.reason = reason.trim();
    }
    void execute({
      operation,
      shiftId: selected,
      body,
      key: crypto.randomUUID(),
    });
  }
  const eligible =
    detail &&
    ["CONFIRMED", "COMPLETED"].includes(detail.shift.status ?? "") &&
    !detail.shift.dataIssue.length;
  const locked = busy || pending !== null;
  return (
    <>
      <div className="gm-desk-list">
        <FilterBar
          onSubmit={(event) => {
            event.preventDefault();
            setSelected("");
            setFilter({ ...form, q: form.q?.trim() ?? "", page: 1 });
          }}
          onCancel={() => setForm((current) => ({ ...filter, q: current.q }))}
          disabled={locked}
          search={
            <SearchField
              label="Tìm ca"
              placeholder="Mã ca hoặc tên huấn luyện viên"
              maxLength={120}
              value={form.q ?? ""}
              onChange={(e) => setForm({ ...form, q: e.target.value })}
            />
          }
        >
          <fieldset disabled={locked}>
            <legend>Chọn ngày và PT</legend>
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
            <label>
              Huấn luyện viên
              <select
                value={form.trainerId}
                onChange={(e) =>
                  setForm({ ...form, trainerId: e.target.value })
                }
              >
                <option value="">Tất cả PT</option>
                {list?.trainers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.displayName ?? t.id}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Trạng thái ca
              <select
                value={form.status ?? ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    status: e.target.value as AttendanceFilter["status"],
                  })
                }
              >
                <option value="">Tất cả</option>
                {Object.entries(shiftStatuses).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </fieldset>
        </FilterBar>
        <div
          className="gm-viewport-list"
          ref={listRef}
          aria-busy={loading || undefined}
        >
          {loading && (
            <p className="sr-only" role="status">
              Đang tải ca…
            </p>
          )}
          {/* US-63-TC12: lỗi tải danh sách phải có nút tải lại, không hiện như danh sách rỗng. */}
          {listError && (
            <div role="alert">
              <p>{listError}</p>
              <button
                type="button"
                className="secondary"
                disabled={locked || loading}
                onClick={() => setRevision((v) => v + 1)}
              >
                Tải lại
              </button>
            </div>
          )}
          {!listError && (
            <>
              <div className="puzzler-scroll">
                {!loading && list?.items.length === 0 && (
                  <PuzzlerEmpty>
                    <p>Không có ca trong khoảng ngày đã chọn.</p>
                  </PuzzlerEmpty>
                )}
                <table className="puzzler-table">
                  <PuzzlerColGroup
                    widths={["16%", "22%", "13%", "14%", "23%", "12%"]}
                  />
                  <thead>
                    <tr>
                      <th>PT</th>
                      <th>Giờ ca</th>
                      <th>Trạng thái ca</th>
                      <th>Chấm công</th>
                      <th>Giờ thực tế</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list?.items.map((shift) => (
                      <tr key={shift.id}>
                        <td>
                          {list.trainers.find((t) => t.id === shift.trainerId)
                            ?.displayName ?? shift.trainerId}
                        </td>
                        <td>{timeRange(shift.startAt, shift.endAt)}</td>
                        <td>
                          <StatusChip
                            tone={
                              shift.status === "COMPLETED"
                                ? "good"
                                : shift.status === "CONFIRMED"
                                  ? "info"
                                  : shift.status === "CANCELLED"
                                    ? "bad"
                                    : "warn"
                            }
                          >
                            {shift.status
                              ? (shiftStatuses[shift.status] ?? shift.status)
                              : "—"}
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
                            {shift.attendance.state
                              ? (attendanceLabels[shift.attendance.state] ??
                                shift.attendance.state)
                              : "Chưa có dữ liệu"}
                          </StatusChip>
                        </td>
                        <td>
                          {timeRange(
                            shift.attendance.checkInAt,
                            shift.attendance.checkOutAt,
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="gm-row-link"
                            aria-label={`Chọn ca ${shift.id}`}
                            disabled={locked}
                            onClick={() => {
                              setSelected(shift.id);
                              setError("");
                              setSuccess("");
                            }}
                          >
                            Chọn ca <Icon name="next" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    <PuzzlerBlanks
                      columns={6}
                      count={(limit ?? 5) - (list?.items.length ?? 0)}
                      loading={loading && !list}
                    />
                  </tbody>
                </table>
              </div>
              <PuzzlerPagination
                page={list?.page ?? filter.page ?? 1}
                totalPages={list?.totalPages ?? 1}
                busy={locked || loading || !list}
                label="Phân trang chấm công PT"
                onPage={(page) =>
                  setFilter((current) => ({ ...current, page }))
                }
              />
            </>
          )}
        </div>
      </div>
      {detailLoading && (
        <p className="sr-only" role="status">
          Đang tải chấm công…
        </p>
      )}
      {detailError && <p role="alert">{detailError}</p>}
      {error && <p role="alert">{error}</p>}
      {success && <p role="status">{success}</p>}
      {pending && (
        <div>
          <p>Khóa tra cứu: {pending.key}</p>
          <button disabled={busy} onClick={() => void execute(pending, true)}>
            Tra cứu kết quả
          </button>
          <button disabled={busy} onClick={() => void execute(pending)}>
            Gửi lại cùng khóa
          </button>
        </div>
      )}
      {detail && (
        <WorkspaceDialog
          wide
          title={`Chấm công ca · ${attendanceLabels[detail.state] ?? detail.state}`}
          busy={locked}
          onClose={() => {
            setSelected("");
            setCorrection(false);
          }}
        >
          <div className="gm-dialog-split">
            <div className="gm-dialog-col">
              <dl className="gm-facts">
                <div className="gm-facts-wide">
                  <dt>Giờ ca</dt>
                  <dd>{timeRange(detail.shift.startAt, detail.shift.endAt)}</dd>
                </div>
                <div>
                  <dt>Địa điểm</dt>
                  <dd>{detail.shift.location || "—"}</dd>
                </div>
                <div>
                  <dt>Trạng thái chấm công</dt>
                  <dd>
                    <StatusChip
                      tone={
                        detail.state === "CLOSED"
                          ? "good"
                          : detail.state === "OPEN"
                            ? "info"
                            : "warn"
                      }
                    >
                      {attendanceLabels[detail.state] ?? detail.state}
                    </StatusChip>
                  </dd>
                </div>
                <div>
                  <dt>Giờ thực tế</dt>
                  <dd>
                    {timeRange(
                      detail.shift.attendance.checkInAt,
                      detail.shift.attendance.checkOutAt,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Thời lượng thực tế</dt>
                  <dd>
                    {detail.shift.attendance.actualMinutes === null
                      ? "Chưa có dữ liệu"
                      : `${detail.shift.attendance.actualMinutes} phút`}
                  </dd>
                </div>
              </dl>
              {!!detail.shift.dataIssue.length && (
                <p role="alert" className="gm-form-alert">
                  Cần đối chiếu dữ liệu: {detail.shift.dataIssue.join(", ")}
                </p>
              )}
              {admin && detail.events && detail.events.length > 0 && (
                <div className="gm-form-meta" style={{ marginBottom: 0 }}>
                  <strong style={{ fontSize: 12, color: "#354666" }}>
                    Lịch sử chấm công ({detail.events.length})
                  </strong>
                  {detail.events.map((event) => (
                    <p
                      key={event.id}
                      style={{
                        margin: "6px 0 0",
                        fontSize: 12,
                        color: "#425a79",
                      }}
                    >
                      <b>{event.action}</b> · {time(event.occurredAt)}
                      {event.reason ? ` (${event.reason})` : ""}
                    </p>
                  ))}
                </div>
              )}
            </div>
            <div className="gm-dialog-col">
              <div className="gm-form-meta" style={{ marginBottom: 0 }}>
                <fieldset
                  disabled={locked || !eligible}
                  style={{
                    margin: 0,
                    padding: 0,
                    border: 0,
                    display: "grid",
                    gap: 10,
                  }}
                >
                  <label
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 8,
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={verified}
                      onChange={(e) => setVerified(e.target.checked)}
                    />
                    Tôi đã kiểm tra đúng PT, ngày, ca và có mặt thực tế (kể cả
                    đến sớm).
                  </label>
                  <label
                    style={{
                      display: "grid",
                      gap: 4,
                      fontSize: 12,
                      fontWeight: 700,
                    }}
                  >
                    Ghi chú
                    <textarea
                      maxLength={255}
                      placeholder="Không nhập thông tin sức khỏe không cần thiết"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </label>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {detail.state === "MISSING" && (
                      <button
                        type="button"
                        className="gm-primary"
                        disabled={!verified}
                        onClick={() => submit("ATTENDANCE_CHECK_IN")}
                      >
                        Ghi vào
                      </button>
                    )}
                    {detail.state === "OPEN" && (
                      <button
                        type="button"
                        className="gm-primary"
                        disabled={
                          !verified || detail.shift.attendance.version === null
                        }
                        onClick={() => submit("ATTENDANCE_CHECK_OUT")}
                      >
                        Ghi ra
                      </button>
                    )}
                    {admin && !correction && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => {
                          setCorrection(true);
                          setCheckIn(
                            localTime(detail.shift.attendance.checkInAt),
                          );
                          setCheckOut(
                            localTime(detail.shift.attendance.checkOutAt),
                          );
                          setReason("");
                        }}
                      >
                        Sửa sai / bổ sung
                      </button>
                    )}
                  </div>
                </fieldset>
              </div>
              {admin && correction && (
                <div className="gm-form-meta" style={{ marginBottom: 0 }}>
                  <form
                    onSubmit={(event) => submit("ATTENDANCE_CORRECT", event)}
                  >
                    <fieldset disabled={locked}>
                      <legend>Sửa sai chấm công (UTC+7)</legend>
                      <div className="gm-form-grid">
                        <div className="gm-form-field">
                          <label>
                            Giờ vào mới *
                            <input
                              type="datetime-local"
                              step="0.001"
                              required
                              value={checkIn}
                              onChange={(e) => setCheckIn(e.target.value)}
                            />
                          </label>
                        </div>
                        <div className="gm-form-field">
                          <label>
                            Giờ ra mới (trống = OPEN)
                            <input
                              type="datetime-local"
                              step="0.001"
                              value={checkOut}
                              onChange={(e) => setCheckOut(e.target.value)}
                            />
                          </label>
                        </div>
                        <div className="gm-form-field gm-form-wide">
                          <label>
                            Lý do sửa sai *
                            <textarea
                              required
                              minLength={10}
                              maxLength={500}
                              value={reason}
                              onChange={(e) => setReason(e.target.value)}
                            />
                          </label>
                        </div>
                      </div>
                      <div className="jk-dialog-actions">
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => setCorrection(false)}
                        >
                          Hủy
                        </button>
                        <button
                          type="submit"
                          disabled={!verified || reason.trim().length < 10}
                        >
                          Lưu sửa sai
                        </button>
                      </div>
                    </fieldset>
                  </form>
                </div>
              )}
            </div>
          </div>
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              disabled={locked}
              onClick={() => {
                setSelected("");
                setCorrection(false);
              }}
            >
              Đóng
            </button>
          </div>
        </WorkspaceDialog>
      )}
    </>
  );
}
