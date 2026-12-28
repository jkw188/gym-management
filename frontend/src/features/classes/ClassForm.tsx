// Tầng giao diện: form tạo/sửa lớp tập, có báo trùng lịch.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { addDays, vietnamDate, vietnamTime } from '../shifts/shift-time';
import { formatDay } from '../../utils/day';
import { adminClassesApi, type AdminClass, type ClassCommand, type ClassInput } from './admin-classes.api';
import type { Subject } from './classes.api';
import { ClassTrainerPicker } from './ClassTrainerPicker';

export const classConflictLabels: Record<string, string> = {
  SESSION_OVERLAP: "PT bận lớp đã công bố.",
  BOOKING_CONFLICT: "PT bận lịch đặt riêng.",
  TRAINER_UNAVAILABLE: "PT hoặc tài khoản PT không khả dụng.",
};
// Form tạo hoặc sửa lớp. Có initial là đang sửa, không có là tạo mới.
export function ClassForm({
  initial,
  subjects,
  disabled,
  onSubmit,
  onClose,
}: {
  initial?: AdminClass;
  subjects: Subject[];
  disabled: boolean;
  onSubmit: (command: ClassCommand) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [trainerId, setTrainerId] = useState(initial?.trainerId ?? "");
  const [subjectCode, setSubjectCode] = useState(initial?.subjectCode ?? "");
  const [location, setLocation] = useState(initial?.location ?? "");
  const [day, setDay] = useState(
    initial ? vietnamDate(new Date(initial.startAt)) : vietnamDate(new Date()),
  );
  const [start, setStart] = useState(
    initial ? vietnamTime(initial.startAt) : "08:00",
  );
  const [end, setEnd] = useState(
    initial ? vietnamTime(initial.endAt) : "08:45",
  );
  const [confirmed, setConfirmed] = useState(false);
  const [preview, setPreview] = useState<string[]>([]);
  const [previewTime, setPreviewTime] = useState("");
  const [error, setError] = useState("");
  const [previewing, setPreviewing] = useState(false);
  // PT đang bận mà vẫn muốn lưu nháp thì phải tích ô này (lớp nháp chưa chiếm giờ của PT).
  const [acceptBusy, setAcceptBusy] = useState(false);
  const previewRound = useRef(0);
  const isDraft = initial?.status !== "PUBLISHED";
  function input(): ClassInput {
    return {
      title: title.trim(),
      trainerId,
      subjectCode,
      location: location.trim(),
      startAt: `${day}T${start}:00+07:00`,
      endAt: `${end === "00:00" ? addDays(day, 1) : day}T${end}:00+07:00`,
    };
  }
  function changed() {
    previewRound.current++;
    setPreview([]);
    setPreviewTime("");
    setConfirmed(false);
    setAcceptBusy(false);
  }
  // Điền đủ thông tin và ngừng gõ nửa giây thì tự kiểm tra lịch bận, không đợi người dùng bấm "Xem trước".
  const ready = Boolean(
    title.trim() &&
    trainerId &&
    subjectCode &&
    location.trim() &&
    day &&
    start &&
    end,
  );
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => void showPreview(true), 500);
    return () => clearTimeout(timer);
  }, [ready, title, trainerId, subjectCode, location, day, start, end]);
  // automatic = true: tự kiểm tra ngầm, lỗi thì im lặng (bấm nút hoặc lưu sẽ báo sau).
  async function showPreview(automatic = false) {
    const round = ++previewRound.current;
    setPreviewing(true);
    setError("");
    setPreviewTime("");
    setPreview([]);
    try {
      const result = await adminClassesApi.preview({
        ...input(),
        ...(initial ? { sessionId: initial.id } : {}),
      });
      if (round !== previewRound.current) return;
      setPreview(result.conflictCodes);
      setPreviewTime(
        `${formatDay(vietnamDate(new Date(result.startAt)))} ${vietnamTime(result.startAt)} – ${formatDay(vietnamDate(new Date(result.endAt)))} ${vietnamTime(result.endAt)} (giờ Việt Nam)`,
      );
    } catch (failure) {
      if (round === previewRound.current && !automatic)
        setError(
          failure instanceof Error ? failure.message : "Không xem trước được.",
        );
    } finally {
      setPreviewing(false);
    }
  }
  const busyDraft = isDraft && preview.length > 0;
  function submit(event: FormEvent) {
    event.preventDefault();
    if (
      disabled ||
      !title.trim() ||
      !location.trim() ||
      (initial?.status === "PUBLISHED" && !confirmed) ||
      (busyDraft && !acceptBusy)
    )
      return;
    onSubmit(
      initial
        ? {
            operation: "PUBLIC_SESSION_UPDATE",
            id: initial.id,
            input: { ...input(), version: initial.version },
          }
        : { operation: "PUBLIC_SESSION_CREATE", input: input() },
    );
  }
  return (
    <form aria-label="Thông tin lớp" onSubmit={submit}>
      <h3>{initial ? "Sửa lớp" : "Tạo lớp nháp"}</h3>
      <fieldset disabled={disabled} onChange={changed}>
        <div className="gm-form-grid">
          <div className="gm-form-field gm-form-wide">
            <label htmlFor="class-title">Tên lớp *</label>
            <input
              id="class-title"
              required
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="gm-form-field">
            <label htmlFor="class-form-subject">Bộ môn *</label>
            <select
              id="class-form-subject"
              required
              value={subjectCode}
              onChange={(e) => setSubjectCode(e.target.value)}
            >
              <option value="">Chọn bộ môn</option>
              {subjects.map((subject) => (
                <option key={subject.code} value={subject.code}>
                  {subject.label}
                </option>
              ))}
            </select>
          </div>
          <div className="gm-form-field">
            <label htmlFor="class-location">Địa điểm *</label>
            <input
              id="class-location"
              required
              maxLength={120}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
          </div>
          <div className="gm-form-field gm-form-wide">
            <ClassTrainerPicker
              value={trainerId}
              name={initial?.trainerName}
              required
              onChange={setTrainerId}
            />
          </div>
          <div className="gm-form-field gm-form-wide">
            <label htmlFor="class-day">Ngày (VN) *</label>
            <input
              id="class-day"
              type="date"
              required
              value={day}
              onChange={(e) => setDay(e.target.value)}
            />
          </div>
          <div className="gm-form-field">
            <label htmlFor="class-start">Giờ bắt đầu *</label>
            <input
              id="class-start"
              type="time"
              step="60"
              required
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </div>
          <div className="gm-form-field">
            <label htmlFor="class-end">Giờ kết thúc *</label>
            <input
              id="class-end"
              type="time"
              step="60"
              required
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </div>
        </div>
        {subjectCode === "OTHER" && (
          <p className="gm-form-note" style={{ margin: 0 }}>
            Kiểm tra lại bộ môn trước khi công bố, đặc biệt với lớp được chuyển
            từ dữ liệu cũ.
          </p>
        )}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <button
            type="button"
            className="secondary"
            disabled={previewing}
            onClick={() => void showPreview()}
          >
            Xem trước lịch bận
          </button>
          {previewing && (
            <span role="status" style={{ fontSize: 12, color: "#526783" }}>
              Đang kiểm tra lịch bận…
            </span>
          )}
        </div>
        {previewTime && (
          <div role="status" className="gm-form-note" style={{ margin: 0 }}>
            <strong>{previewTime}</strong>
            {preview.length ? (
              preview.map((code) => (
                <p key={code} style={{ margin: "4px 0 0" }}>
                  {classConflictLabels[code] ?? code}
                </p>
              ))
            ) : (
              <p style={{ margin: "4px 0 0" }}>
                Chưa phát hiện lịch bận. Kết quả sẽ được kiểm tra lại khi
                lưu/công bố.
              </p>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="gm-form-alert" style={{ margin: 0 }}>
            {error}
          </p>
        )}
      </fieldset>
      {initial?.status === "PUBLISHED" && (
        <label style={{ marginTop: 12 }}>
          <input
            type="checkbox"
            checked={confirmed}
            disabled={disabled}
            onChange={(e) => setConfirmed(e.target.checked)}
          />{" "}
          Tôi xác nhận thay đổi lớp đang công khai, bao gồm thời gian hiển thị
          cho mọi người.
        </label>
      )}
      {busyDraft && (
        <div role="alert" className="gm-form-alert" style={{ marginTop: 12 }}>
          <p>
            Khung giờ này đang vướng lịch. Lớp nháp vẫn lưu được nhưng chưa công
            bố được cho tới khi đổi giờ hoặc đổi huấn luyện viên.
          </p>
          <label>
            <input
              type="checkbox"
              checked={acceptBusy}
              disabled={disabled}
              onChange={(e) => setAcceptBusy(e.target.checked)}
            />{" "}
            Tôi vẫn muốn lưu nháp
          </label>
        </div>
      )}
      <div className="jk-dialog-actions">
        <button
          type="button"
          className="secondary"
          disabled={disabled}
          onClick={onClose}
        >
          Quay lại
        </button>
        <button
          type="submit"
          disabled={
            disabled ||
            !subjects.length ||
            (initial?.status === "PUBLISHED" && !confirmed) ||
            (busyDraft && !acceptBusy)
          }
        >
          Lưu {initial ? "thay đổi lớp" : "lớp nháp"}
        </button>
      </div>
    </form>
  );
}
