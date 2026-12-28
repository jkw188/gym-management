// Tầng giao diện – trang (US-26 bước 3): /classes – Guest/Member xem lịch lớp miễn phí đã công bố theo tuần, lọc bộ môn.
// Mặc định xem theo tuần (đúng spec); có thêm chế độ "Tháng" dạng cuốn lịch (ClassesMonthView).
// Chỉ xem: không có nút đăng ký/đặt chỗ, không gửi request ghi nào (US-26-F04, TC10).
import { useEffect, useRef, useState } from "react";
import {
  useViewportList,
  withListLimit,
} from "../../components/useViewportList";
import { ApiError } from "../../api/client";
import {
  addDays,
  mondayOf,
  vietnamDate,
  vietnamTime,
} from "../shifts/shift-time";
import {
  classesApi,
  type PublicSession,
  type PublicSessionPage,
  type Subject,
} from "./classes.api";
import { Icon } from "../../components/Icon";
import {
  PuzzlerBlanks,
  PuzzlerColGroup,
  PuzzlerEmpty,
  PuzzlerPagination,
} from "../../components/Puzzler";
import { StatusChip } from "../../components/StatusChip";
import { subscribeClassChanges } from "./class-signals";
import { ClassesMonthView } from "./ClassesMonthView";
import { ClassImage } from "./ClassImage";
import { WorkspaceDialog } from "../../components/WorkspaceDialog";

// "2026-11-05" → "05/11".
const shortDate = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

// US-26-TC06: ngày và giờ hiển thị theo giờ Việt Nam, không theo UTC.
const sessionTime = (session: PublicSession) =>
  `${shortDate(vietnamDate(new Date(session.startAt)))} ${vietnamTime(session.startAt)}–${vietnamTime(session.endAt)}`;

const errorText = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error.message : fallback;

// US-26-TC08: mọi dữ liệu Admin nhập (title, location...) hiển thị bằng {} của React → luôn là chữ, không thành thẻ HTML.
function SessionInfo({ session }: { session: PublicSession }) {
  return (
    <>
      <span className="shift-time">{sessionTime(session)}</span>
      <strong>{session.title}</strong>
      {/* Gom 3 thông tin phụ vào một thẻ để CSS xếp thành một dòng dưới tên lớp (chỉ để bố cục). */}
      <span className="session-meta">
        <span>Bộ môn: {session.subjectLabel}</span>
        <span>PT: {session.trainerName ?? "Chưa có tên"}</span>
        <span>Địa điểm: {session.location}</span>
      </span>
      {/* US-26-TC04: lớp đã qua vẫn hiện, kèm nhãn. */}
      {session.ended && <span className="session-ended">Đã kết thúc</span>}
    </>
  );
}

export function ClassesPage() {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  // Chế độ xem: 'week' (mặc định theo US-26) hoặc 'month' (cuốn lịch cả tháng).
  const [view, setView] = useState<"week" | "month">("week");
  // Bộ lọc: thứ Hai của tuần đang xem, bộ môn (rỗng = tất cả) và trang.
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const [subjectCode, setSubjectCode] = useState("");
  const [page, setPage] = useState(1);
  // Tăng số này để tải lại danh sách với đúng bộ lọc hiện tại (nút "Thử lại", detail 404).
  const { listRef, limit, ready } = useViewportList(() => setPage(1), {
    rowHeight: 56,
    headerHeight: 39,
  });
  const [reloadCount, setReloadCount] = useState(0);

  const [data, setData] = useState<PublicSessionPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<PublicSession | null>(null);
  // Giữ ổn định số slot trên trang công khai (/classes cho Guest khi limit là undefined) khi chuyển trang.
  const publicSlotRef = useRef(8);
  if (data)
    publicSlotRef.current =
      data.totalPages > 1 ? data.limit : Math.max(8, data.items.length);
  const slotCount = limit ?? publicSlotRef.current;
  // Số lượt bộ lọc: tăng mỗi lần đổi tuần/bộ môn/trang để nhận ra kết quả chi tiết về muộn (US-26-TC12).
  const filterRound = useRef(0);
  useEffect(
    () =>
      subscribeClassChanges(() => {
        filterRound.current += 1;
        setSelected(null);
        setReloadCount((count) => count + 1);
      }),
    [],
  );

  // Taxonomy bộ môn do backend sở hữu (US-66), tải một lần.
  useEffect(() => {
    classesApi
      .subjects()
      .then(setSubjects)
      .catch(() => setSubjects([]));
  }, []);

  // Tải danh sách mỗi khi bộ lọc đổi hoặc bấm tải lại.
  useEffect(() => {
    // Chế độ tháng tự tải dữ liệu trong ClassesMonthView nên không gọi danh sách tuần.
    if (view === "month" || !ready) return;
    // ignore = true khi bộ lọc đã đổi tiếp: bỏ kết quả cũ về muộn.
    let ignore = false;
    setLoading(true);
    setListError("");
    // US-26-TC12: đang tải hoặc lỗi thì không hiện lớp cũ như thể còn lịch.
    setData(null);
    // US-26-TC01, TC05: tuần thứ Hai → Chủ nhật, kèm bộ môn và trang; không gửi status.
    classesApi
      .list(
        withListLimit(
          {
            fromDate: weekStart,
            toDate: addDays(weekStart, 6),
            subjectCode,
            page,
          },
          limit,
        ),
      )
      .then((result) => {
        if (!ignore) setData(result);
      })
      .catch((error) => {
        if (!ignore) setListError(errorText(error, "Không tải được lịch lớp."));
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [view, weekStart, subjectCode, page, reloadCount, ready, limit]);

  // US-26-TC12: mọi lần đổi bộ lọc đều đóng hộp chi tiết, xóa thông báo cũ và tăng số lượt bộ lọc.
  function startNewFilterRound() {
    filterRound.current += 1;
    setSelected(null);
    setNotice("");
  }

  // Đổi tuần hoặc bộ môn thì về trang 1 (US-26-TC05).
  function changeWeek(days: number) {
    startNewFilterRound();
    setPage(1);
    setWeekStart(addDays(weekStart, days));
  }

  function changeSubject(code: string) {
    startNewFilterRound();
    setPage(1);
    setSubjectCode(code);
  }

  function changeView(next: "week" | "month") {
    startNewFilterRound();
    setView(next);
  }

  function changePage(nextPage: number) {
    startNewFilterRound();
    setPage(nextPage);
  }

  // US-26-TC01: "Xem chi tiết" luôn hỏi lại server, không tin bản trong danh sách.
  async function openDetail(id: string) {
    setNotice("");
    // Ghi nhớ lượt bộ lọc lúc bấm; bộ lọc đổi trong lúc chờ thì bỏ kết quả về muộn (US-26-TC12).
    const round = filterRound.current;
    try {
      const detail = await classesApi.detail(id);
      if (round !== filterRound.current) return;
      setSelected(detail);
    } catch (error) {
      if (round !== filterRound.current) return;
      // US-26-TC09: lớp vừa bị hủy/không còn công bố → báo và tải lại danh sách.
      if (error instanceof ApiError && error.code === "SESSION_NOT_FOUND") {
        setNotice("Lớp này không còn được công bố. Lịch đã được tải lại.");
        setReloadCount((count) => count + 1);
      } else {
        setNotice(errorText(error, "Không tải được chi tiết lớp."));
      }
    }
  }

  return (
    <section className="auth-card classes-page jk-class-calendar">
      <h2>Lịch lớp miễn phí</h2>
      <p>Lịch tham khảo công khai, không cần đăng ký chỗ.</p>

      {notice && (
        <p className="form-error" role="alert">
          {notice}
        </p>
      )}

      <div className="gm-desk-list">
        <div className="gm-classes-bar">
          <div className="jk-desk-tabs" role="group" aria-label="Chế độ xem">
            <button
              type="button"
              aria-pressed={view === "week"}
              onClick={() => changeView("week")}
            >
              Xem theo tuần
            </button>
            <button
              type="button"
              aria-pressed={view === "month"}
              onClick={() => changeView("month")}
            >
              Xem theo tháng
            </button>
          </div>
          {view === "week" && (
            <div className="gm-week-picker" role="group" aria-label="Chọn tuần">
              <button
                type="button"
                className="secondary"
                onClick={() => changeWeek(-7)}
              >
                <Icon name="prev" label="Tuần trước" />
              </button>
              <span>
                {shortDate(weekStart)} – {shortDate(addDays(weekStart, 6))}
              </span>
              <button
                type="button"
                className="secondary"
                onClick={() => changeWeek(7)}
              >
                <Icon name="next" label="Tuần sau" />
              </button>
            </div>
          )}
          <div className="gm-classes-subject">
            <label htmlFor="class-subject">Bộ môn</label>
            <select
              id="class-subject"
              value={subjectCode}
              onChange={(event) => changeSubject(event.target.value)}
            >
              <option value="">Tất cả bộ môn</option>
              {subjects.map((subject) => (
                <option key={subject.code} value={subject.code}>
                  {subject.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {view === "month" && (
          <div style={{ padding: "12px 15px" }}>
            <ClassesMonthView
              subjectCode={subjectCode}
              reloadCount={reloadCount}
              onOpen={(id) => void openDetail(id)}
            />
          </div>
        )}

        {view === "week" && (
          <div
            className="gm-viewport-list"
            ref={listRef}
            aria-busy={loading || undefined}
          >
            {loading && (
              <p className="sr-only" role="status">
                Đang tải lịch lớp...
              </p>
            )}

            {listError ? (
              <div className="form-error" role="alert">
                <p>{listError}</p>
                <button
                  type="button"
                  onClick={() => setReloadCount((count) => count + 1)}
                >
                  <Icon name="retry" label="Thử lại" />
                </button>
              </div>
            ) : (
              <>
                <div className="puzzler-scroll">
                  {!loading && data?.items.length === 0 && (
                    <PuzzlerEmpty>
                      <p>Không có lớp nào trong khoảng này.</p>
                    </PuzzlerEmpty>
                  )}
                  <table
                    className="puzzler-table puzzler-rows-56"
                    aria-label="Danh sách lớp"
                  >
                    <PuzzlerColGroup
                      widths={[
                        "19%",
                        "12%",
                        "15%",
                        "9%",
                        "12%",
                        "13%",
                        "12%",
                        "8%",
                      ]}
                    />
                    <thead>
                      <tr>
                        <th>Tên lớp</th>
                        <th>Bộ môn</th>
                        <th>Huấn luyện viên</th>
                        <th>Ngày</th>
                        <th>Giờ</th>
                        <th>Địa điểm</th>
                        <th>Tình trạng</th>
                        <th>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data?.items.map((session) => (
                        <tr key={session.id}>
                          <td>{session.title}</td>
                          <td>{session.subjectLabel}</td>
                          <td>{session.trainerName ?? "Chưa có tên"}</td>
                          <td style={{ whiteSpace: "nowrap" }}>
                            {shortDate(vietnamDate(new Date(session.startAt)))}
                          </td>
                          <td style={{ whiteSpace: "nowrap" }}>
                            {vietnamTime(session.startAt)} –{" "}
                            {vietnamTime(session.endAt)}
                          </td>
                          <td>{session.location}</td>
                          <td style={{ whiteSpace: "nowrap" }}>
                            <StatusChip
                              tone={session.ended ? "neutral" : "good"}
                            >
                              {session.ended ? "Đã kết thúc" : "Đã công bố"}
                            </StatusChip>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="gm-row-link"
                              aria-label={`Xem chi tiết ${session.title}`}
                              onClick={() => openDetail(session.id)}
                            >
                              Xem <Icon name="next" />
                            </button>
                          </td>
                        </tr>
                      ))}
                      <PuzzlerBlanks
                        columns={8}
                        count={slotCount - (data?.items.length ?? 0)}
                        loading={loading && !data}
                      />
                    </tbody>
                  </table>
                </div>
                <PuzzlerPagination
                  page={data?.page ?? page}
                  totalPages={data?.totalPages ?? 1}
                  label="Phân trang lịch lớp"
                  busy={loading || !data}
                  onPage={changePage}
                />
              </>
            )}
          </div>
        )}
      </div>

      {selected && (
        <WorkspaceDialog
          title={selected.title}
          onClose={() => setSelected(null)}
        >
          <div
            style={{ marginBottom: 12, borderRadius: 10, overflow: "hidden" }}
          >
            <ClassImage subjectCode={selected.subjectCode} />
          </div>
          <dl className="gm-facts">
            <div>
              <dt>Bộ môn</dt>
              <dd>{selected.subjectLabel}</dd>
            </div>
            <div>
              <dt>Huấn luyện viên</dt>
              <dd>{selected.trainerName ?? "Chưa có tên"}</dd>
            </div>
            <div>
              <dt>Thời gian</dt>
              <dd>{sessionTime(selected)}</dd>
            </div>
            <div>
              <dt>Địa điểm</dt>
              <dd>{selected.location}</dd>
            </div>
            <div className="gm-facts-wide">
              <dt>Tình trạng</dt>
              <dd>
                <StatusChip tone={selected.ended ? "neutral" : "good"}>
                  {selected.ended ? "Đã kết thúc" : "Đã công bố"}
                </StatusChip>
              </dd>
            </div>
          </dl>
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => setSelected(null)}
            >
              Đóng
            </button>
          </div>
        </WorkspaceDialog>
      )}
    </section>
  );
}
