// Tầng giao diện – trang: Admin quản lý lớp tập (tạo, sửa, công bố, hủy).
import { useEffect, useRef, useState } from 'react';
import { useViewportList, withListLimit } from '../../components/useViewportList';
import { ApiError } from '../../api/client';
import { formatDay } from '../../utils/day';
import { addDays, mondayOf, toVietnamIso, vietnamDate, vietnamTime } from '../shifts/shift-time';
import { adminClassesApi, type AdminClass, type AdminClassPage, type ClassCommand, type ClassQuery } from './admin-classes.api';
import { classesApi, type Subject } from './classes.api';
import { invalidateClasses, subscribeClassChanges } from './class-signals';
import { ClassForm, classConflictLabels } from './ClassForm';
import { ClassTrainerPicker } from './ClassTrainerPicker';
import { FilterBar } from '../../components/FilterBar';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { Icon } from '../../components/Icon';

const statuses = {
  DRAFT: "Nháp",
  PUBLISHED: "Đã công bố",
  CANCELLED: "Đã hủy",
};
const time = (value: string) =>
  `${formatDay(vietnamDate(new Date(value)))} ${vietnamTime(value)}`;
// Trang quản lý lớp tập theo tuần, có tạo, sửa, công bố và hủy lớp.
export function AdminClassesPage() {
  const [query, setQuery] = useState<ClassQuery>(() => ({
    fromDate: mondayOf(new Date()),
    toDate: addDays(mondayOf(new Date()), 6),
    page: 1,
  }));
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState(query);
  const { listRef, limit, ready } = useViewportList(
    () =>
      setQuery((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      ),
    { rowHeight: 56, headerHeight: 39 },
  );
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [data, setData] = useState<AdminClassPage>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<AdminClass | "new">();
  const [selected, setSelected] = useState<{
    row: AdminClass;
    action: "publish" | "cancel" | "detail";
  }>();
  const [publishConflicts, setPublishConflicts] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [commandError, setCommandError] = useState<ApiError>();
  const busy = useRef(false);
  const openingRound = useRef(0);
  const command = useRef<{ value: ClassCommand; key: string } | undefined>(
    undefined,
  );
  useEffect(() => subscribeClassChanges(() => setRevision((n) => n + 1)), []);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setData(undefined);
    Promise.all([
      adminClassesApi.list(withListLimit(query, limit), controller.signal),
      classesApi.subjects(),
    ])
      .then(([result, taxonomy]) => {
        if (!controller.signal.aborted) {
          setData(result);
          setSubjects(taxonomy);
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setError(
            failure instanceof Error ? failure.message : "Không tải được lớp.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, revision, ready, limit]);
  useEffect(
    () => () => {
      openingRound.current++;
    },
    [],
  );
  // Mở hộp Công bố thì kiểm tra lịch bận của PT ngay, để báo trước khi bấm xác nhận.
  useEffect(() => {
    setPublishConflicts([]);
    if (selected?.action !== "publish") return;
    let active = true;
    const { id, title, trainerId, subjectCode, location, startAt, endAt } =
      selected.row;
    const vietnamIso = (value: string) =>
      toVietnamIso(vietnamDate(new Date(value)), vietnamTime(value));
    adminClassesApi
      .preview({
        sessionId: id,
        title,
        trainerId,
        subjectCode,
        location,
        startAt: vietnamIso(startAt),
        endAt: vietnamIso(endAt),
      })
      .then((result) => {
        if (active) setPublishConflicts(result.conflictCodes);
      })
      .catch(() => {
        /* Không kiểm tra trước được thì backend vẫn kiểm lại khi công bố. */
      });
    return () => {
      active = false;
    };
  }, [selected]);
  function saved() {
    command.current = undefined;
    setUnknown(false);
    setEditing(undefined);
    setSelected(undefined);
    setReason("");
    setCommandError(undefined);
    setNotice("Đã lưu lớp. Lịch công khai và giờ trống sẽ được tải lại.");
    invalidateClasses();
  }
  async function send(next: { value: ClassCommand; key: string }) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setCommandError(undefined);
    try {
      await adminClassesApi.send(next.value, next.key);
      saved();
    } catch (failure) {
      const issue =
        failure instanceof ApiError
          ? failure
          : new ApiError(
              failure instanceof Error ? failure.message : "Không thể lưu lớp.",
            );
      setCommandError(issue);
      const uncertain = issue.status === undefined || issue.status >= 500;
      setUnknown(uncertain);
      if (!uncertain) command.current = undefined;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  function submit(value: ClassCommand) {
    if (busy.current || unknown) return;
    const next = { value, key: crypto.randomUUID() };
    command.current = next;
    void send(next);
  }
  async function lookup() {
    if (!command.current || busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      await adminClassesApi.lookup(
        command.current.value.operation,
        command.current.key,
      );
      saved();
    } catch (failure) {
      setCommandError(
        failure instanceof ApiError
          ? failure
          : new ApiError("Chưa tra cứu được kết quả."),
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function open(
    id: string,
    action: "edit" | "publish" | "cancel" | "detail",
  ) {
    if (busy.current || unknown) return;
    busy.current = true;
    setPending(true);
    setCommandError(undefined);
    setNotice("");
    const round = ++openingRound.current;
    try {
      const row = await adminClassesApi.detail(id);
      if (round !== openingRound.current) return;
      if (action === "edit") setEditing(row);
      else {
        setSelected({ row, action });
        setReason("");
      }
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Không tải được chi tiết lớp.",
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  const blocked = pending || unknown;
  return (
    <section className="auth-card classes-page">
      <h2>Quản lý lớp miễn phí</h2>
      {notice && <p role="status">{notice}</p>}
      {commandError && (
        <div role="alert">
          <p>
            {classConflictLabels[commandError.code ?? ""] ??
              commandError.message}
          </p>
          {commandError.requestId && (
            <small>Mã tra cứu: {commandError.requestId}</small>
          )}
          {commandError.code === "VERSION_CONFLICT" && (
            <button
              disabled={blocked}
              onClick={() => {
                setEditing(undefined);
                setSelected(undefined);
                setCommandError(undefined);
                setRevision((n) => n + 1);
              }}
            >
              Tải lại lớp để đối chiếu
            </button>
          )}
        </div>
      )}
      {unknown && (
        <div role="status">
          <p>
            Chưa xác định kết quả. Giữ nguyên yêu cầu để tra cứu hoặc gửi lại
            cùng khóa.
          </p>
          <button
            disabled={pending}
            onClick={() => command.current && void send(command.current)}
          >
            Gửi lại cùng yêu cầu
          </button>
          <button disabled={pending} onClick={() => void lookup()}>
            Tra cứu kết quả
          </button>
        </div>
      )}
      {pending && (
        <p className="sr-only" role="status">
          Đang xử lý…
        </p>
      )}
      {editing && (
        <WorkspaceDialog
          title={
            editing === "new"
              ? "Tạo lớp nháp"
              : `Chỉnh sửa lớp · ${editing.title}`
          }
          busy={pending}
          onClose={() => {
            setEditing(undefined);
            setCommandError(undefined);
          }}
        >
          <ClassForm
            key={editing === "new" ? "new" : editing.id}
            initial={editing === "new" ? undefined : editing}
            subjects={subjects}
            disabled={blocked || commandError?.code === "VERSION_CONFLICT"}
            onSubmit={submit}
            onClose={() => {
              setEditing(undefined);
              setCommandError(undefined);
            }}
          />
        </WorkspaceDialog>
      )}
      <div className="gm-desk-list">
        <FilterBar
          disabled={blocked || Boolean(selected)}
          onOpen={() => setDraft(query)}
          onSubmit={(_, fromDialog) =>
            setQuery((current) => ({
              ...(fromDialog ? draft : current),
              q: q.trim() || undefined,
              page: 1,
            }))
          }
          search={
            <SearchField
              label="Tìm lớp học"
              placeholder="Tên lớp, bộ môn, HLV hoặc địa điểm"
              maxLength={120}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          }
          actions={
            <>
              <button
                type="button"
                className="secondary"
                disabled={blocked}
                onClick={() => setRevision((n) => n + 1)}
              >
                <Icon name="retry" label="Tải lại lịch lớp" />
              </button>
              <button
                type="button"
                className="gm-primary"
                disabled={blocked || Boolean(selected) || !subjects.length}
                onClick={() => {
                  setEditing("new");
                  setCommandError(undefined);
                  setNotice("");
                }}
              >
                <Icon name="plus" />
                Tạo lớp nháp
              </button>
            </>
          }
        >
          <div>
            <label htmlFor="admin-class-from">Từ ngày</label>
            <input
              id="admin-class-from"
              type="date"
              value={draft.fromDate}
              onChange={(e) => setDraft({ ...draft, fromDate: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="admin-class-to">Đến ngày</label>
            <input
              id="admin-class-to"
              type="date"
              value={draft.toDate}
              onChange={(e) => setDraft({ ...draft, toDate: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="admin-class-subject">Lọc bộ môn</label>
            <select
              id="admin-class-subject"
              value={draft.subjectCode ?? ""}
              onChange={(e) =>
                setDraft({ ...draft, subjectCode: e.target.value })
              }
            >
              <option value="">Tất cả bộ môn</option>
              {subjects.map((subject) => (
                <option key={subject.code} value={subject.code}>
                  {subject.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="admin-class-status">Lọc trạng thái lớp</label>
            <select
              id="admin-class-status"
              value={draft.status ?? ""}
              onChange={(e) => setDraft({ ...draft, status: e.target.value })}
            >
              <option value="">Tất cả trạng thái</option>
              {Object.entries(statuses).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <ClassTrainerPicker
            value={draft.trainerId ?? ""}
            onChange={(trainerId) => setDraft({ ...draft, trainerId })}
          />
        </FilterBar>
        <div
          className="gm-viewport-list"
          ref={listRef}
          aria-busy={loading || undefined}
        >
          {loading && (
            <p className="sr-only" role="status">
              Đang tải lớp…
            </p>
          )}
          {error && (
            <div role="alert">
              {error}{" "}
              <button
                disabled={blocked}
                onClick={() => setRevision((n) => n + 1)}
              >
                Thử lại
              </button>
            </div>
          )}
          {!error && (
            <>
              <div className="puzzler-scroll">
                {!loading && data?.items.length === 0 && (
                  <PuzzlerEmpty>
                    <p>Không có lớp nào trong khoảng này.</p>
                  </PuzzlerEmpty>
                )}
                <table
                  className="puzzler-table puzzler-rows-56"
                  aria-label="Lớp quản trị"
                >
                  <PuzzlerColGroup
                    widths={[
                      "15%",
                      "10%",
                      "13%",
                      "9%",
                      "10%",
                      "12%",
                      "14%",
                      "17%",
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
                      <th>Trạng thái</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data?.items.map((row) => (
                      <tr key={row.id}>
                        <td>{row.title}</td>
                        <td>{row.subjectLabel}</td>
                        <td>{row.trainerName ?? "Chưa có tên"}</td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {formatDay(vietnamDate(new Date(row.startAt)))}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {vietnamTime(row.startAt)} – {vietnamTime(row.endAt)}
                        </td>
                        <td>{row.location}</td>
                        <td>
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 6,
                              whiteSpace: "nowrap",
                            }}
                          >
                            <StatusChip
                              tone={
                                row.status === "PUBLISHED"
                                  ? "good"
                                  : row.status === "CANCELLED"
                                    ? "bad"
                                    : "warn"
                              }
                            >
                              {statuses[row.status]}
                            </StatusChip>
                            {row.ended && (
                              <StatusChip tone="neutral">
                                Đã kết thúc
                              </StatusChip>
                            )}
                          </span>
                        </td>
                        <td>
                          <div className="gm-row-actions">
                            <button
                              type="button"
                              className="gm-row-link"
                              aria-label={`Chi tiết ${row.title}`}
                              disabled={blocked || Boolean(selected)}
                              onClick={() => void open(row.id, "detail")}
                            >
                              Xem <Icon name="next" />
                            </button>
                            {row.status !== "CANCELLED" &&
                              new Date(row.startAt) > new Date() && (
                                <>
                                  <button
                                    type="button"
                                    className="gm-row-link"
                                    aria-label={`Sửa ${row.title}`}
                                    disabled={blocked || Boolean(selected)}
                                    onClick={() => void open(row.id, "edit")}
                                  >
                                    Sửa <Icon name="next" />
                                  </button>
                                  {row.status === "DRAFT" && (
                                    <button
                                      type="button"
                                      className="gm-row-link"
                                      aria-label={`Công bố ${row.title}`}
                                      disabled={blocked || Boolean(selected)}
                                      onClick={() =>
                                        void open(row.id, "publish")
                                      }
                                    >
                                      Công bố <Icon name="next" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="gm-row-link"
                                    aria-label={`Hủy ${row.title}`}
                                    disabled={blocked || Boolean(selected)}
                                    onClick={() => void open(row.id, "cancel")}
                                  >
                                    Hủy <Icon name="next" />
                                  </button>
                                </>
                              )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    <PuzzlerBlanks
                      columns={8}
                      count={(limit ?? 5) - (data?.items.length ?? 0)}
                      loading={loading && !data}
                    />
                  </tbody>
                </table>
              </div>
              <PuzzlerPagination
                page={data?.page ?? query.page ?? 1}
                totalPages={data?.totalPages ?? 1}
                label="Phân trang lớp quản trị"
                busy={loading || !data || blocked || Boolean(selected)}
                onPage={(page) => setQuery({ ...query, page })}
              />
            </>
          )}
        </div>
      </div>
      {selected && (
        <WorkspaceDialog
          title={
            selected.action === "publish"
              ? "Công bố lớp học"
              : selected.action === "cancel"
                ? "Hủy lớp học"
                : "Chi tiết lớp học"
          }
          busy={blocked}
          onClose={() => {
            setSelected(undefined);
            setCommandError(undefined);
          }}
        >
          <dl className="gm-facts">
            <div className="gm-facts-wide">
              <dt>Tên lớp</dt>
              <dd>{selected.row.title}</dd>
            </div>
            <div>
              <dt>Trạng thái</dt>
              <dd>
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    flexWrap: "wrap",
                  }}
                >
                  <StatusChip
                    tone={
                      selected.row.status === "PUBLISHED"
                        ? "good"
                        : selected.row.status === "CANCELLED"
                          ? "bad"
                          : "warn"
                    }
                  >
                    {statuses[selected.row.status]}
                  </StatusChip>
                  {selected.row.ended && (
                    <StatusChip tone="neutral">Đã kết thúc</StatusChip>
                  )}
                </span>
              </dd>
            </div>
            <div>
              <dt>Bộ môn</dt>
              <dd>{selected.row.subjectLabel}</dd>
            </div>
            <div>
              <dt>Huấn luyện viên</dt>
              <dd>{selected.row.trainerName ?? "Chưa có tên"}</dd>
            </div>
            <div>
              <dt>Địa điểm</dt>
              <dd>{selected.row.location}</dd>
            </div>
            <div className="gm-facts-wide">
              <dt>Thời gian (VN)</dt>
              <dd>
                {time(selected.row.startAt)} – {time(selected.row.endAt)}
              </dd>
            </div>
            <div>
              <dt>Phiên bản</dt>
              <dd>{selected.row.version}</dd>
            </div>
            <div>
              <dt>Tạo lúc</dt>
              <dd>{time(selected.row.createdAt)}</dd>
            </div>
            {selected.row.publishedAt && (
              <div>
                <dt>Công bố lúc</dt>
                <dd>{time(selected.row.publishedAt)}</dd>
              </div>
            )}
            {selected.row.cancelledAt && (
              <div className="gm-facts-wide">
                <dt>Hủy lúc / lý do</dt>
                <dd>
                  {time(selected.row.cancelledAt)} ·{" "}
                  {selected.row.cancellationReason}
                </dd>
              </div>
            )}
          </dl>
          {selected.action === "publish" && (
            <p style={{ marginTop: 12 }}>
              Công bố lớp này cho mọi người và chặn giờ PT tương ứng.{" "}
              {selected.row.subjectCode === "OTHER" &&
                "Hãy kiểm tra bộ môn Khác trước khi công bố."}
            </p>
          )}
          {selected.action === "publish" && publishConflicts.length > 0 && (
            <div
              role="alert"
              className="gm-form-alert"
              style={{ marginTop: 12 }}
            >
              {publishConflicts.map((code) => (
                <p key={code}>{classConflictLabels[code] ?? code}</p>
              ))}
              <p>
                Chưa công bố được lớp này. Hãy đóng hộp rồi bấm Sửa để đổi giờ
                hoặc đổi huấn luyện viên.
              </p>
            </div>
          )}
          {selected.action === "cancel" && (
            <div style={{ marginTop: 12 }}>
              <label htmlFor="class-cancel-reason">
                Lý do hủy (10–500 ký tự)
              </label>
              <textarea
                id="class-cancel-reason"
                style={{ width: "100%", marginTop: 4 }}
                disabled={blocked}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
          )}
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              disabled={blocked}
              onClick={() => {
                setSelected(undefined);
                setCommandError(undefined);
              }}
            >
              Đóng
            </button>
            {selected.action === "publish" && (
              <button
                type="button"
                className="gm-primary"
                disabled={blocked || publishConflicts.length > 0}
                onClick={() =>
                  submit({
                    operation: "PUBLIC_SESSION_PUBLISH",
                    id: selected.row.id,
                    input: { version: selected.row.version },
                  })
                }
              >
                Xác nhận công bố
              </button>
            )}
            {selected.action === "cancel" && (
              <button
                type="button"
                className="danger"
                disabled={blocked || reason.trim().length < 10}
                onClick={() =>
                  submit({
                    operation: "PUBLIC_SESSION_CANCEL",
                    id: selected.row.id,
                    input: {
                      version: selected.row.version,
                      reason: reason.trim(),
                    },
                  })
                }
              >
                Xác nhận hủy lớp
              </button>
            )}
          </div>
        </WorkspaceDialog>
      )}
    </section>
  );
}
