// Tầng giao diện – trang (US-64 bước 4): trang /trainer/bookings – PT xem buổi dạy theo ngày và xác nhận buổi đã dạy.
// Nút "Xác nhận đã dạy" chỉ hiện theo permittedActions của server; giờ, quyền và quota do server kiểm, trang không tự tính.
import { WorkspacePills } from "../../components/WorkspacePills";
import { LocalPuzzlerTable } from "../../components/LocalPuzzlerTable";
import { FilterBar } from '../../components/FilterBar';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { addDays, formatAsOf, formatDate, formatRange, todayInVietnam } from './pt-booking-format';
import { ptBookingsApi, type PtBookingStatus, type TrainerBooking } from './pt-bookings.api';
import { dateRangeError, recentRange, showDay } from './trainer-range';
import { Icon } from '../../components/Icon';

// US-64-TC15: nhãn trạng thái của trang PT (spec dùng "hoàn tất" cho buổi PT đã xác nhận).
const TRAINER_STATUS_LABELS: Record<PtBookingStatus, string> = {
  BOOKED: "Đã đặt",
  COMPLETED: "Đã hoàn tất",
  CANCELLED: "Đã hủy",
};

// "Chờ xác nhận" không phải trạng thái của server: đó là buổi đã dạy xong mà server cho phép PT xác nhận (có COMPLETE).
type StatusFilter = PtBookingStatus | "TO_CONFIRM" | "";
const needsConfirm = (booking: TrainerBooking) =>
  booking.permittedActions.includes("COMPLETE");
const matchesStatus = (booking: TrainerBooking, filter: StatusFilter) =>
  filter === "" ||
  (filter === "TO_CONFIRM" ? needsConfirm(booking) : booking.status === filter);

// Giờ buổi đầy đủ theo giờ VN: "09:00–10:00 25/11/2026".
const sessionTime = (booking: TrainerBooking) =>
  `${formatRange(booking.startAt, booking.endAt)} ${formatDate(booking.startAt)}`;
const errorMessage = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.message ? error.message : fallback;

// Chỉ một thông báo kết quả tại một thời điểm: thành công (role="status") hoặc lỗi (role="alert").
type Notice = { kind: "success" | "error"; text: string } | null;

// Trang buổi dạy của PT: xem lịch và xác nhận buổi đã dạy.
export function TrainerBookingsPage() {
  // Mở từ dòng nhắc ở trang chủ PT (?view=to-confirm) thì lọc sẵn buổi chờ xác nhận trong 31 ngày gần nhất.
  const [searchParams] = useSearchParams();
  const openToConfirm = searchParams.get("view") === "to-confirm";
  // Còn lại mặc định xem 7 ngày tính từ hôm nay (giờ VN) để PT thấy cả lịch sắp tới, không chỉ hôm nay.
  const [fromDate, setFromDate] = useState(() =>
    openToConfirm ? recentRange().fromDate : todayInVietnam(),
  );
  const [toDate, setToDate] = useState(() =>
    openToConfirm ? todayInVietnam() : addDays(todayInVietnam(), 6),
  );
  const [draftDates, setDraftDates] = useState({ fromDate, toDate });
  const [dateError, setDateError] = useState("");
  const [items, setItems] = useState<TrainerBooking[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [status, setStatus] = useState<StatusFilter>(
    openToConfirm ? "TO_CONFIRM" : "",
  );
  const [query, setQuery] = useState("");

  // Buổi đang mở bảng xác nhận, trạng thái gửi và thông báo kết quả.
  const [confirming, setConfirming] = useState<TrainerBooking | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const submittingNow = useRef(false);
  // US-64-TC15 (mất response giữ key): bấm lại cùng buổi + version → dùng LẠI key cũ; thành công hoặc 409 → bỏ key.
  const pendingKey = useRef<{ payload: string; key: string } | null>(null);
  // Kết quả tải cũ về muộn (đã đổi ngày) thì bỏ qua.
  const latestLoad = useRef(0);

  // US-64-TC15: GET /me/trainer-bookings theo hai ngày đang chọn.
  const load = useCallback(async () => {
    const loadNumber = ++latestLoad.current;
    setLoading(true);
    setLoadError("");
    try {
      const page = await ptBookingsApi.listTrainerBookings(fromDate, toDate);
      if (loadNumber === latestLoad.current) setItems(page.items);
    } catch (error) {
      if (loadNumber === latestLoad.current)
        setLoadError(errorMessage(error, "Không tải được danh sách buổi dạy."));
    } finally {
      if (loadNumber === latestLoad.current) setLoading(false);
    }
  }, [fromDate, toDate]);

  useEffect(() => {
    void load();
  }, [load]);

  function showRecentDays() {
    const range = recentRange();
    setFromDate(range.fromDate);
    setToDate(range.toDate);
  }

  function changeDraftDates(next: { fromDate: string; toDate: string }) {
    setDateError("");
    setDraftDates(next);
  }

  function openConfirm(booking: TrainerBooking) {
    setNotice(null);
    setConfirming(booking);
  }

  // US-64-TC15: gửi xác nhận cho buổi đang mở bảng xác nhận.
  async function submitComplete() {
    if (!confirming || submittingNow.current) return;
    submittingNow.current = true;
    setSubmitting(true);
    setNotice(null);

    const payload = JSON.stringify({
      id: confirming.id,
      version: confirming.version,
    });
    if (pendingKey.current?.payload !== payload)
      pendingKey.current = { payload, key: crypto.randomUUID() };

    try {
      await ptBookingsApi.completeBooking(
        confirming.id,
        confirming.version,
        pendingKey.current.key,
      );
      pendingKey.current = null;
      setConfirming(null);
      setNotice({
        kind: "success",
        text: `Đã xác nhận buổi dạy của ${confirming.memberName}.`,
      });
      // Thành công: tải lại từ server để thấy trạng thái và giờ xác nhận mới.
      await load();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        // Chưa tới giờ, đã hoàn tất, đã hủy hoặc version cũ: tải lại để thấy dữ liệu mới; lần xác nhận sau là ý định mới.
        pendingKey.current = null;
        setConfirming(null);
        setNotice({
          kind: "error",
          text: `${errorMessage(error, "Không xác nhận được buổi này.")} Danh sách đã được tải lại, vui lòng kiểm tra lại.`,
        });
        await load();
      } else {
        // Mất phản hồi/503: chưa biết kết quả. Giữ bảng xác nhận và key, KHÔNG tự gửi lại.
        setNotice({
          kind: "error",
          text: `${errorMessage(error, "Không gửi được yêu cầu xác nhận.")} Bấm "Xác nhận" để thử lại.`,
        });
      }
    } finally {
      submittingNow.current = false;
      setSubmitting(false);
    }
  }

  return (
    <section className="auth-card pt-bookings">
      <h2 className="sr-only">Buổi dạy của tôi</h2>
      <div className="jk-screen-bar jk-trainer-bookings-bar">
        <WorkspacePills
          label="Trạng thái buổi dạy"
          value={status}
          onChange={setStatus}
          options={[
            { value: "", label: "Tất cả" },
            { value: "TO_CONFIRM", label: "Chờ xác nhận" },
            ...(
              Object.entries(TRAINER_STATUS_LABELS) as [
                PtBookingStatus,
                string,
              ][]
            ).map(([value, label]) => ({ value, label })),
          ]}
        />
        <FilterBar
          onOpen={() => changeDraftDates({ fromDate, toDate })}
          onSubmit={(_, fromDialog) => {
            if (!fromDialog) return;
            // Khoảng ngày sai: nói rõ lý do ngay trong hộp lọc, không đóng hộp và không gọi server.
            const problem = dateRangeError(
              draftDates.fromDate,
              draftDates.toDate,
            );
            setDateError(problem);
            if (problem) return false;
            setFromDate(draftDates.fromDate);
            setToDate(draftDates.toDate);
          }}
          liveSearch
          search={
            <SearchField
              hideLabel
              label="Tìm học viên hoặc ngày"
              placeholder="Tìm học viên hoặc ngày"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          }
        >
          <label>
            Từ ngày
            <input
              type="date"
              value={draftDates.fromDate}
              onChange={(event) =>
                changeDraftDates({
                  ...draftDates,
                  fromDate: event.target.value,
                })
              }
            />
          </label>
          <label>
            Đến ngày
            <input
              type="date"
              value={draftDates.toDate}
              onChange={(event) =>
                changeDraftDates({ ...draftDates, toDate: event.target.value })
              }
            />
          </label>
          {dateError && (
            <p className="field-error" role="alert">
              {dateError}
            </p>
          )}
        </FilterBar>
      </div>

      {/* Luôn ghi rõ đang xem ngày nào, để bảng trống không bị hiểu là chưa từng có buổi dạy. */}
      <div className="jk-trainer-range">
        <span>
          Đang xem: {showDay(fromDate)} – {showDay(toDate)}
        </span>
        <button type="button" className="secondary" onClick={showRecentDays}>
          Xem 31 ngày gần nhất
        </button>
      </div>

      {notice?.kind === "success" && <p role="status">{notice.text}</p>}
      {notice?.kind === "error" && !confirming && (
        <p role="alert">{notice.text}</p>
      )}

      {/* Mở thành hộp thoại để bảng bên dưới không bị đẩy xuống và co số dòng; lỗi gửi hiện ngay trong hộp. */}
      {confirming && (
        <WorkspaceDialog
          title="Xác nhận buổi đã dạy"
          busy={submitting}
          onClose={() => setConfirming(null)}
        >
          <section aria-label="Xác nhận buổi đã dạy">
            {notice?.kind === "error" && <p role="alert">{notice.text}</p>}
            <p>Hội viên: {confirming.memberName}</p>
            <p>Giờ buổi: {sessionTime(confirming)}</p>
            <p>
              Xác nhận sẽ trừ 1 buổi trong gói PT của hội viên. Chỉ xác nhận khi
              buổi đã thực sự diễn ra.
            </p>
            <div className="user-actions">
              <button
                type="button"
                onClick={() => void submitComplete()}
                disabled={submitting}
              >
                Xác nhận
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => setConfirming(null)}
                disabled={submitting}
              >
                <Icon name="close" label="Đóng" />
              </button>
            </div>
          </section>
        </WorkspaceDialog>
      )}

      <section aria-labelledby="trainer-list-title">
        <h3 id="trainer-list-title" className="sr-only">
          Danh sách buổi dạy
        </h3>
        {loading && (
          <p className="sr-only" role="status">
            Đang tải buổi dạy…
          </p>
        )}
        {loadError && <p role="alert">{loadError}</p>}
        {/* Mỗi buổi một hàng: giờ · học viên · trạng thái (chấm màu) · nút (DESIGN.md mục 6). */}
        {(() => {
          const filtered = (items ?? []).filter(
            (booking) =>
              matchesStatus(booking, status) &&
              (booking.memberName + " " + sessionTime(booking))
                .toLocaleLowerCase("vi")
                .includes(query.trim().toLocaleLowerCase("vi")),
          );
          return (
            <LocalPuzzlerTable
              resetKey={`${fromDate}:${toDate}:${status}:${query}`}
              label="Buổi dạy"
              columnWidths={["26%", "24%", "18%", "32%"]}
              headers={["Ngày giờ", "Học viên", "Trạng thái", "Thao tác"]}
              items={filtered}
              loading={loading && items === null}
              busy={loading}
              emptyText={
                !loading && !loadError && filtered.length === 0
                  ? items?.length === 0
                    ? "Chưa có buổi dạy trong khoảng ngày này."
                    : "Không có buổi dạy phù hợp."
                  : undefined
              }
              row={(booking) => (
                <tr
                  key={booking.id}
                  aria-label={`Buổi dạy của ${booking.memberName} · ${sessionTime(booking)}`}
                >
                  <td>{sessionTime(booking)}</td>
                  <td>
                    <strong>{booking.memberName}</strong>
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
                      {TRAINER_STATUS_LABELS[booking.status]}
                    </StatusChip>
                  </td>
                  <td>
                    {booking.status === "COMPLETED" && booking.completedAt && (
                      <small>
                        Xác nhận lúc: {formatAsOf(booking.completedAt)}
                      </small>
                    )}
                    {needsConfirm(booking) && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => openConfirm(booking)}
                      >
                        Xác nhận đã dạy
                      </button>
                    )}
                  </td>
                </tr>
              )}
            />
          );
        })()}
      </section>
    </section>
  );
}
