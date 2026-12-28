// Tầng giao diện – trang (US-24 bước 3, US-25 bước 3): trang /trainer/shifts cho PT xem lịch tuần, tạo/sửa ca nháp, công bố và hủy ca.
// Không tự kiểm luật ca (60 phút, nửa đêm, chồng ca, BOOKED): backend kiểm và trả lỗi, trang chỉ hiển thị dễ hiểu (US-24-F05, TC12).
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { addDays, dayLabel, mondayOf, previewSlots, toVietnamIso, vietnamDate, vietnamTime } from './shift-time';
import { shiftsApi, type Shift, type ShiftDetail, type ShiftPage, type ShiftStatus } from './shifts.api';
import { Icon } from '../../components/Icon';
import { LocalPuzzlerTable } from '../../components/LocalPuzzlerTable';
import { StatusChip } from '../../components/StatusChip';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';

// US-24-TC12: nhãn trạng thái rõ ràng cho PT.
const STATUS_LABELS: Record<ShiftStatus, string> = {
  SCHEDULED: "Nháp",
  CONFIRMED: "Đã công bố",
  COMPLETED: "Hoàn tất",
  CANCELLED: "Đã hủy",
};

// Số ca tối đa một lần tải (tối đa của API theo mục 2 spec). Mặc định server chỉ trả 20, không đủ cho một tuần.
const WEEK_LIMIT = 100;

// Các khu vực có sẵn trong phòng tập, hiện thành danh sách gợi ý ở ô "Địa điểm".
// Chỉ là gợi ý cho nhanh: PT vẫn gõ được địa điểm khác (server nhận chuỗi tự do, tối đa 120 ký tự).
const LOCATION_SUGGESTIONS = [
  "Khu tạ tầng 1",
  "Khu tập chức năng",
  "Phòng PT 1",
  "Phòng PT 2",
  "Phòng Yoga tầng 2",
  "Phòng nhóm tầng 2",
];

// Dữ liệu form: shift = null là tạo mới, có shift là đang sửa ca đó.
interface ShiftForm {
  shift: Shift | null;
  date: string;
  from: string;
  to: string;
  location: string;
}

// Câu báo khi để trống từng ô. Chỉ kiểm ô trống; luật giờ và chồng ca vẫn do server kiểm (US-24-F05).
type ShiftField = "date" | "from" | "to" | "location";
const EMPTY_MESSAGES: Record<ShiftField, string> = {
  date: "Hãy chọn ngày.",
  from: "Hãy chọn giờ bắt đầu.",
  to: "Hãy chọn giờ kết thúc.",
  location: "Hãy nhập địa điểm.",
};
function findEmptyFields(form: ShiftForm): Partial<Record<ShiftField, string>> {
  const errors: Partial<Record<ShiftField, string>> = {};
  for (const field of ["date", "from", "to", "location"] as const) {
    if (!form[field].trim()) errors[field] = EMPTY_MESSAGES[field];
  }
  return errors;
}

// Chỉ ca nháp chưa bắt đầu mới sửa được (US-24-F04); ca đã công bố muốn đổi phải hủy theo US-25.
const canEdit = (shift: Shift) =>
  shift.status === "SCHEDULED" && Date.parse(shift.startAt) > Date.now();

// US-25-TC01: chỉ ca nháp chưa bắt đầu mới công bố được (giống điều kiện sửa).
const canConfirm = canEdit;
// US-25-TC07: chỉ ca Nháp/Công bố chưa bắt đầu mới hủy được.
const canCancel = (shift: Shift) =>
  (shift.status === "SCHEDULED" || shift.status === "CONFIRMED") &&
  Date.parse(shift.startAt) > Date.now();

// US-25-F02: lý do hủy sau trim dài 10–500 ký tự (server kiểm lại).
const MIN_REASON_LENGTH = 10;
const MAX_REASON_LENGTH = 500;

// US-25-TC12: PT không hủy lịch thay hội viên; hướng dẫn xử lý từng lịch theo US-29, không có "hủy tất cả".
const BOOKING_GUIDE =
  "Bạn không thể hủy lịch thay hội viên. Hãy đề nghị hội viên tự hủy hoặc nhờ nhân viên, quản trị viên hủy từng lịch, sau đó thử hủy ca lại.";

// US-25-TC03, TC10: ca đã bị đổi ở nơi khác, PT cần tải lại để thấy trạng thái/version mới.
const needsReload = (error: ApiError) =>
  error.code === "VERSION_CONFLICT" || error.code === "INVALID_SHIFT_STATE";

// Chưa biết server đã ghi hay chưa nên giữ key để gửi lại đúng yêu cầu (EN-02, US-25-TC11):
// lỗi mạng (không có mã HTTP) hoặc server trả 503 OPERATION_OUTCOME_UNKNOWN. 409/400 là kết quả rõ ràng, bỏ key.
const isOutcomeUnknown = (error: ApiError) =>
  error.status === undefined || error.code === "OPERATION_OUTCOME_UNKNOWN";

const asApiError = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error : new ApiError(fallback);

// Dữ liệu dialog hủy ca: detail = null khi đang tải chi tiết ca (bookedCount).
interface CancelState {
  shift: Shift;
  detail: ShiftDetail | null;
  loadError: string;
}

// Trang ca làm của PT theo tuần: tạo, sửa và hủy ca.
export function ShiftsPage() {
  // Thứ Hai của tuần đang xem, dạng YYYY-MM-DD (ngày Việt Nam).
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const [data, setData] = useState<ShiftPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [form, setForm] = useState<ShiftForm | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<ApiError | null>(null);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<ShiftField, string>>
  >({});
  const [notice, setNotice] = useState("");
  // Số thứ tự lần tải mới nhất: đổi tuần nhanh thì kết quả của tuần cũ về muộn bị bỏ qua.
  const latestLoad = useRef(0);
  // Idempotency-Key của ý định đang gửi: giữ nguyên khi gửi lại sau lỗi mạng, bỏ khi lưu xong hoặc sửa dữ liệu form (EN-02).
  const idempotencyKey = useRef<string | null>(null);
  // Chặn gửi kép ngay lập tức, kể cả khi state "submitting" chưa kịp cập nhật.
  const sending = useRef(false);

  // US-25: công bố ca. confirmingId = ca đang gửi; confirmError hiện ngoài lịch.
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<ApiError | null>(null);
  // Key của lần công bố bị lỗi mạng, gắn với đúng ca và version: bấm lại cùng ca dùng lại key này.
  const confirmKey = useRef<{
    shiftId: string;
    version: number;
    key: string;
  } | null>(null);

  // US-25: dialog hủy ca.
  const [cancelState, setCancelState] = useState<CancelState | null>(null);
  const [reason, setReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<ApiError | null>(null);
  const [reasonError, setReasonError] = useState("");
  const cancelKey = useRef<string | null>(null);

  const weekEnd = addDays(weekStart, 6);

  const loadList = useCallback(async () => {
    const loadNumber = ++latestLoad.current;
    setLoading(true);
    setListError("");
    try {
      // US-24-TC12: tải tuần đang xem từ thứ Hai đến Chủ nhật; luôn lấy dữ liệu mới từ server.
      const result = await shiftsApi.list({
        fromDate: weekStart,
        toDate: weekEnd,
        limit: WEEK_LIMIT,
      });
      if (loadNumber === latestLoad.current) setData(result);
    } catch (error) {
      if (loadNumber === latestLoad.current)
        setListError(
          error instanceof ApiError ? error.message : "Không tải được lịch ca.",
        );
    } finally {
      if (loadNumber === latestLoad.current) setLoading(false);
    }
  }, [weekStart, weekEnd]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  function openForm(next: ShiftForm) {
    idempotencyKey.current = null;
    setFormError(null);
    setFieldErrors({});
    setNotice("");
    setForm(next);
  }

  const openCreate = () =>
    openForm({ shift: null, date: "", from: "", to: "", location: "" });

  // Điền sẵn ngày/giờ theo giờ Việt Nam của ca đang sửa.
  const openEdit = (shift: Shift) =>
    openForm({
      shift,
      date: vietnamDate(new Date(shift.startAt)),
      from: vietnamTime(shift.startAt),
      to: vietnamTime(shift.endAt),
      location: shift.location,
    });

  // US-24-TC12: đóng form chưa gửi thì không tạo ca.
  function closeForm() {
    idempotencyKey.current = null;
    setFormError(null);
    setForm(null);
  }

  // Sửa dữ liệu là một ý định mới: lần gửi sau dùng key mới.
  function changeField(field: ShiftField, value: string) {
    idempotencyKey.current = null;
    setFieldErrors((current) => ({ ...current, [field]: undefined }));
    // Đã sửa ô thì bỏ lỗi của lần gửi trước; riêng "ca đã đổi" giữ lại vì còn nút "Tải lại ca".
    setFormError((current) =>
      current?.code === "VERSION_CONFLICT" ? current : null,
    );
    setForm((current) => (current ? { ...current, [field]: value } : current));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    // US-24-TC12: đang gửi thì bỏ qua các lần bấm thêm.
    if (!form || sending.current) return;
    // Còn ô trống thì báo ngay dưới từng ô, không gửi lên server.
    const emptyFields = findEmptyFields(form);
    setFieldErrors(emptyFields);
    if (Object.keys(emptyFields).length > 0) {
      setFormError(null);
      return;
    }
    sending.current = true;
    setSubmitting(true);
    setFormError(null);
    // Giữ key cũ nếu đây là lần gửi lại sau lỗi mạng; chưa có thì tạo UUID mới.
    idempotencyKey.current ??= crypto.randomUUID();
    // Giờ kết thúc 00:00 là 00:00 ngày kế tiếp.
    const endDay = form.to === "00:00" ? addDays(form.date, 1) : form.date;
    const input = {
      startAt: toVietnamIso(form.date, form.from),
      endAt: toVietnamIso(endDay, form.to),
      location: form.location,
    };
    try {
      if (form.shift)
        await shiftsApi.update(
          form.shift.id,
          { ...input, version: form.shift.version },
          idempotencyKey.current,
        );
      else await shiftsApi.create(input, idempotencyKey.current);
      // Thành công: đóng form, báo đã lưu (ca vẫn là nháp) và tải lại từ server.
      idempotencyKey.current = null;
      setForm(null);
      setNotice("Đã lưu ca nháp. Ca chưa mở đặt cho hội viên.");
      // Ca thuộc tuần khác thì chuyển sang tuần đó để thấy ca vừa lưu (đổi tuần sẽ tự tải lại).
      const savedWeek = mondayOf(new Date(input.startAt));
      if (savedWeek === weekStart) void loadList();
      else setWeekStart(savedWeek);
    } catch (error) {
      // Giữ dữ liệu form và key; không tự gửi lại.
      setFormError(
        error instanceof ApiError
          ? error
          : new ApiError("Không lưu được ca nháp."),
      );
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  // US-24-TC12: VERSION_CONFLICT chỉ tải lại khi PT bấm, để không mất dữ liệu đang nhập ngoài ý muốn.
  function reloadAfterConflict() {
    closeForm();
    void loadList();
  }

  // ---------- US-25: công bố ca ----------
  async function confirmShift(shift: Shift) {
    // US-25-TC10: đang gửi thì bỏ qua các lần bấm thêm.
    if (sending.current) return;
    sending.current = true;
    setConfirmingId(shift.id);
    setConfirmError(null);
    setNotice("");
    // Gửi lại sau lỗi mạng (cùng ca, cùng version) thì dùng key cũ; còn lại tạo key mới.
    const previous = confirmKey.current;
    const key =
      previous &&
      previous.shiftId === shift.id &&
      previous.version === shift.version
        ? previous.key
        : crypto.randomUUID();
    confirmKey.current = { shiftId: shift.id, version: shift.version, key };
    try {
      await shiftsApi.confirm(shift.id, { version: shift.version }, key);
      confirmKey.current = null;
      // US-25-TC01, TC12: trạng thái mới đọc lại từ REST, không chờ realtime.
      setNotice("Đã công bố ca. Hội viên có thể đặt lịch trong ca này.");
      void loadList();
    } catch (error) {
      const apiError = asApiError(error, "Không công bố được ca.");
      // Server đã trả lời rõ (409, 400…) thì yêu cầu này kết thúc, bỏ key; kết quả chưa rõ thì giữ key.
      if (!isOutcomeUnknown(apiError)) confirmKey.current = null;
      setConfirmError(apiError);
    } finally {
      sending.current = false;
      setConfirmingId(null);
    }
  }

  // US-25-TC03: chỉ tải lại khi PT bấm "Tải lại ca".
  function reloadAfterConfirmError() {
    setConfirmError(null);
    void loadList();
  }

  // ---------- US-25: hủy ca ----------
  // Mở dialog và tải chi tiết ca để biết bookedCount (chỉ là ảnh chụp, server kiểm lại khi hủy).
  async function openCancel(shift: Shift) {
    cancelKey.current = null;
    setReason("");
    setReasonError("");
    setCancelError(null);
    setNotice("");
    setCancelState({ shift, detail: null, loadError: "" });
    try {
      const detail = await shiftsApi.get(shift.id);
      setCancelState((current) =>
        current?.shift.id === shift.id ? { ...current, detail } : current,
      );
    } catch (error) {
      const message = asApiError(error, "Không tải được thông tin ca.").message;
      setCancelState((current) =>
        current?.shift.id === shift.id
          ? { ...current, loadError: message }
          : current,
      );
    }
  }

  // US-25-TC04: đóng dialog chưa gửi thì không hủy ca.
  function closeCancel() {
    cancelKey.current = null;
    setCancelState(null);
  }

  // Sửa lý do là một ý định mới: lần gửi sau dùng key mới.
  function changeReason(value: string) {
    cancelKey.current = null;
    setReasonError("");
    setReason(value);
  }

  async function submitCancel(event: FormEvent) {
    event.preventDefault();
    if (!cancelState || sending.current) return;
    // US-25-TC04: lý do quá ngắn thì báo ngay, không gọi API.
    const trimmed = reason.trim();
    if (trimmed.length < MIN_REASON_LENGTH) {
      setReasonError(`Lý do hủy cần ít nhất ${MIN_REASON_LENGTH} ký tự.`);
      return;
    }
    sending.current = true;
    setCancelling(true);
    setCancelError(null);
    cancelKey.current ??= crypto.randomUUID();
    try {
      await shiftsApi.cancel(
        cancelState.shift.id,
        { version: cancelState.shift.version, reason: trimmed },
        cancelKey.current,
      );
      cancelKey.current = null;
      setCancelState(null);
      setNotice("Đã hủy ca.");
      void loadList();
    } catch (error) {
      const apiError = asApiError(error, "Không hủy được ca.");
      if (!isOutcomeUnknown(apiError)) cancelKey.current = null;
      // Giữ dialog và lý do để PT đọc hướng dẫn hoặc gửi lại.
      setCancelError(apiError);
    } finally {
      sending.current = false;
      setCancelling(false);
    }
  }

  // US-25-TC10: ca đã đổi ở nơi khác → đóng dialog và tải lại khi PT bấm.
  function reloadAfterCancelError() {
    closeCancel();
    void loadList();
  }

  // Ngày hôm nay (giờ Việt Nam) để tô đậm cột của hôm nay trên lịch tuần.
  // Thẻ thống kê đầu trang: đếm ca trong tuần đang xem theo trạng thái (chỉ đếm, không đổi dữ liệu).
  const bookedCount = cancelState?.detail?.bookedCount ?? 0;
  const preview =
    form && form.date && form.from && form.to
      ? previewSlots(form.from, form.to)
      : null;
  // Gợi ý địa điểm = danh sách có sẵn + địa điểm PT đã dùng trong tuần đang xem; Set bỏ trùng.
  const locationOptions = [
    ...new Set([
      ...LOCATION_SUGGESTIONS,
      ...(data?.items ?? []).map((shift) => shift.location),
    ]),
  ];

  return (
    <section className="auth-card shifts-page">
      <h2 className="sr-only">Ca làm việc</h2>
      {notice && (
        <p role="status" className="user-notice">
          {notice}
        </p>
      )}

      <div className="jk-screen-bar">
        <h2>Lịch làm việc theo tuần</h2>
        <div className="jk-screen-actions">
          <div
            className="user-actions jk-shift-week"
            role="group"
            aria-label="Chọn tuần"
          >
            <button
              type="button"
              className="secondary"
              onClick={() => setWeekStart(addDays(weekStart, -7))}
            >
              <Icon name="prev" label="Tuần trước" />
            </button>
            <button
              type="button"
              className="secondary"
              aria-pressed={weekStart === mondayOf(new Date())}
              onClick={() => setWeekStart(mondayOf(new Date()))}
            >
              Tuần này
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setWeekStart(addDays(weekStart, 7))}
            >
              Tuần sau
            </button>
            <span className="jk-shift-range">
              {dayLabel(weekStart, 0)} – {dayLabel(weekEnd, 6)}
            </span>
          </div>
          {data?.profileLinked && !form && (
            <button
              type="button"
              className="jk-work-primary"
              onClick={openCreate}
            >
              Thêm ca nháp
            </button>
          )}
        </div>
      </div>

      {loading && (
        <p className="sr-only" role="status">
          Đang tải lịch ca…
        </p>
      )}
      {listError && (
        <div className="form-error" role="alert">
          <p>{listError}</p>
          <button type="button" onClick={() => void loadList()}>
            <Icon name="retry" label="Thử lại" />
          </button>
        </div>
      )}

      {/* US-24-TC02: account TRAINER chưa liên kết hồ sơ PT thì không cho thêm ca. */}
      {data && !data.profileLinked && (
        <p>
          Tài khoản của bạn chưa có hồ sơ PT. Hãy liên hệ quản trị viên để được
          tạo hồ sơ trước khi khai báo ca.
        </p>
      )}

      {data?.profileLinked && (
        <>
          {/* Server còn ca chưa trả về (tuần quá 100 ca): báo rõ thay vì lặng lẽ thiếu ca trên lịch. */}
          {data.total > data.items.length && (
            <p className="form-error">
              Tuần này có {data.total} ca nhưng lịch chỉ hiển thị{" "}
              {data.items.length} ca đầu tiên. Một số ca cuối tuần chưa được
              hiện.
            </p>
          )}

          {/* US-25-TC03, TC10: lỗi công bố ca; không tự tải lại hay tự gửi lại. */}
          {confirmError && (
            <div className="form-error" role="alert">
              <p>{confirmError.message}</p>
              {isOutcomeUnknown(confirmError) && (
                <p>
                  Chưa xác nhận được kết quả. Bấm "Công bố ca" lần nữa để gửi
                  lại đúng yêu cầu này.
                </p>
              )}
              {needsReload(confirmError) && (
                <>
                  <p>
                    Ca đã được thay đổi ở nơi khác. Tải lại để xem trạng thái
                    mới nhất.
                  </p>
                  <button type="button" onClick={reloadAfterConfirmError}>
                    <Icon name="retry" label="Tải lại ca" showLabel />
                  </button>
                </>
              )}
            </div>
          )}

          {/* US-25-TC04, TC12: dialog hủy ca có lý do và hướng dẫn khi ca còn lịch đặt. */}
          {/* Chưa gõ lý do thì Esc đóng hộp; đã gõ thì Esc không đóng, để khỏi mất chữ. */}
          {cancelState && (
            <WorkspaceDialog
              title="Hủy ca"
              busy={cancelling}
              ignoreEscape={reason.trim() !== ""}
              onClose={closeCancel}
            >
              <p>
                {vietnamDate(new Date(cancelState.shift.startAt))
                  .split("-")
                  .reverse()
                  .join("/")}{" "}
                · {vietnamTime(cancelState.shift.startAt)}–
                {vietnamTime(cancelState.shift.endAt)} ·{" "}
                {cancelState.shift.location}
              </p>

              {!cancelState.detail && !cancelState.loadError && (
                <p>Đang tải thông tin ca…</p>
              )}
              {cancelState.loadError && (
                <div className="form-error" role="alert">
                  <p>{cancelState.loadError}</p>
                  <button
                    type="button"
                    onClick={() => void openCancel(cancelState.shift)}
                  >
                    <Icon name="retry" label="Thử lại" />
                  </button>
                </div>
              )}

              {cancelState.detail && (
                <form onSubmit={submitCancel} noValidate aria-busy={cancelling}>
                  {/* US-25-TC12: còn lịch đặt thì ẩn ô lý do và nút xác nhận, chỉ hướng dẫn xử lý từng lịch. */}
                  {bookedCount > 0 && (
                    <div className="form-error">
                      <p>
                        Ca đang có {bookedCount} lịch đặt nên chưa hủy được.
                      </p>
                      <p>{BOOKING_GUIDE}</p>
                    </div>
                  )}

                  {bookedCount === 0 && (
                    <>
                      <label htmlFor="cancel-reason">Lý do hủy</label>
                      <textarea
                        id="cancel-reason"
                        maxLength={MAX_REASON_LENGTH}
                        value={reason}
                        disabled={cancelling}
                        onChange={(event) => changeReason(event.target.value)}
                      />
                    </>
                  )}
                  {reasonError && (
                    <p className="form-error" role="alert">
                      {reasonError}
                    </p>
                  )}

                  {/* US-25-TC05, TC10: lỗi từ server khi hủy. */}
                  {cancelError && (
                    <div className="form-error" role="alert">
                      <p>{cancelError.message}</p>
                      {cancelError.code === "SHIFT_HAS_BOOKINGS" && (
                        <p>{BOOKING_GUIDE}</p>
                      )}
                      {isOutcomeUnknown(cancelError) && (
                        <p>
                          Chưa xác nhận được kết quả. Bấm "Xác nhận hủy ca" để
                          gửi lại đúng yêu cầu này.
                        </p>
                      )}
                      {needsReload(cancelError) && (
                        <>
                          <p>
                            Ca đã được thay đổi ở nơi khác. Tải lại để xem trạng
                            thái mới nhất.
                          </p>
                          <button
                            type="button"
                            onClick={reloadAfterCancelError}
                          >
                            <Icon name="retry" label="Tải lại ca" showLabel />
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  <div className="user-actions">
                    {bookedCount === 0 && (
                      <button type="submit" disabled={cancelling}>
                        {cancelling ? "Đang hủy…" : "Xác nhận hủy ca"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="secondary"
                      onClick={closeCancel}
                      disabled={cancelling}
                    >
                      <Icon name="close" label="Đóng" />
                    </button>
                  </div>
                </form>
              )}
            </WorkspaceDialog>
          )}

          {form && (
            <WorkspaceDialog
              title="Thông tin ca nháp"
              ignoreEscape
              busy={submitting}
              onClose={closeForm}
            >
              <form
                onSubmit={submit}
                noValidate
                aria-busy={submitting}
                aria-label={form.shift ? "Sửa ca nháp" : "Thêm ca nháp"}
                className="shift-form"
              >
                {/* Bốn ô trên cùng một hàng: Ngày, Giờ bắt đầu, Giờ kết thúc hẹp; Địa điểm rộng hơn. Màn hình hẹp thì tự xuống hàng. */}
                <fieldset disabled={submitting} className="shift-form-fields">
                  <div className="shift-field">
                    <label htmlFor="shift-date">Ngày</label>
                    <input
                      id="shift-date"
                      type="date"
                      value={form.date}
                      onChange={(event) =>
                        changeField("date", event.target.value)
                      }
                      aria-invalid={Boolean(fieldErrors.date)}
                      aria-describedby={
                        fieldErrors.date ? "shift-date-error" : undefined
                      }
                    />
                    {fieldErrors.date && (
                      <p id="shift-date-error" className="field-error">
                        {fieldErrors.date}
                      </p>
                    )}
                  </div>
                  <div className="shift-field shift-field-time">
                    <label htmlFor="shift-from">Giờ bắt đầu</label>
                    <input
                      id="shift-from"
                      type="time"
                      value={form.from}
                      onChange={(event) =>
                        changeField("from", event.target.value)
                      }
                      aria-invalid={Boolean(fieldErrors.from)}
                      aria-describedby={
                        fieldErrors.from ? "shift-from-error" : undefined
                      }
                    />
                    {fieldErrors.from && (
                      <p id="shift-from-error" className="field-error">
                        {fieldErrors.from}
                      </p>
                    )}
                  </div>
                  <div className="shift-field shift-field-time">
                    <label htmlFor="shift-to">Giờ kết thúc</label>
                    <input
                      id="shift-to"
                      type="time"
                      value={form.to}
                      onChange={(event) =>
                        changeField("to", event.target.value)
                      }
                      aria-invalid={Boolean(fieldErrors.to)}
                      aria-describedby={
                        fieldErrors.to ? "shift-to-error" : undefined
                      }
                    />
                    {fieldErrors.to && (
                      <p id="shift-to-error" className="field-error">
                        {fieldErrors.to}
                      </p>
                    )}
                  </div>
                  <div className="shift-field shift-field-wide">
                    <label htmlFor="shift-location">Địa điểm</label>
                    {/* list= nối ô nhập với <datalist>: bấm vào ô sẽ hiện danh sách để chọn, gõ thì lọc theo chữ đã gõ. */}
                    <input
                      id="shift-location"
                      list="shift-location-options"
                      maxLength={120}
                      placeholder="Chọn hoặc nhập địa điểm"
                      value={form.location}
                      onChange={(event) =>
                        changeField("location", event.target.value)
                      }
                      aria-invalid={Boolean(fieldErrors.location)}
                      aria-describedby={
                        fieldErrors.location
                          ? "shift-location-error"
                          : undefined
                      }
                    />
                    {fieldErrors.location && (
                      <p id="shift-location-error" className="field-error">
                        {fieldErrors.location}
                      </p>
                    )}
                    <datalist id="shift-location-options">
                      {locationOptions.map((location) => (
                        <option key={location} value={location} />
                      ))}
                    </datalist>
                  </div>
                </fieldset>

                {/* US-24-TC01, TC12: preview slot 60 phút; phần dư không mở đặt.
            Khung xem trước: dòng tiêu đề kèm số slot, các slot xếp thành lưới ô đều nhau, phần dư ghi bên dưới. */}
                {preview && (
                  <section
                    aria-label="Xem trước slot"
                    className="shift-preview"
                  >
                    <div className="shift-preview-head">
                      <h4>Xem trước slot</h4>
                      {preview.slots.length > 0 && (
                        <span>
                          {preview.slots.length} slot × 60 phút mở cho hội viên
                          đặt
                        </span>
                      )}
                    </div>
                    {preview.slots.length > 0 ? (
                      <ul>
                        {preview.slots.map((slot) => (
                          <li key={slot.from}>
                            {slot.from}–{slot.to}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p>Ca chưa đủ 60 phút nên chưa có slot nào.</p>
                    )}
                    {preview.remainderMinutes > 0 && (
                      <p className="shift-preview-rest">
                        Dư {preview.remainderMinutes} phút cuối ca, phần này
                        không mở đặt.
                      </p>
                    )}
                  </section>
                )}

                {formError && (
                  <div className="form-error" role="alert">
                    <p>{formError.message}</p>
                    {formError.details && (
                      <ul>
                        {formError.details.map((detail) => (
                          <li key={detail.field}>{detail.message}</li>
                        ))}
                      </ul>
                    )}
                    {formError.code === "SHIFT_OVERLAP" && (
                      <p>Hãy chọn khung giờ không trùng với ca khác của bạn.</p>
                    )}
                    {/* Lỗi mạng: chưa chắc server đã lưu; bấm lưu lại sẽ gửi đúng key cũ nên không tạo trùng. */}
                    {formError.status === undefined && (
                      <p>
                        Chưa xác nhận được kết quả. Bấm "Lưu ca nháp" để gửi lại
                        đúng yêu cầu này.
                      </p>
                    )}
                    {formError.code === "VERSION_CONFLICT" && (
                      <>
                        <p>
                          Ca đã được thay đổi ở nơi khác. Tải lại để xem dữ liệu
                          mới nhất.
                        </p>
                        <button type="button" onClick={reloadAfterConflict}>
                          <Icon name="retry" label="Tải lại ca" showLabel />
                        </button>
                      </>
                    )}
                  </div>
                )}

                <div className="user-actions shift-form-actions">
                  <button
                    type="submit"
                    className="jk-work-primary"
                    disabled={submitting}
                  >
                    {submitting ? "Đang lưu…" : "Lưu ca nháp"}
                  </button>
                </div>
              </form>
            </WorkspaceDialog>
          )}
        </>
      )}
      <LocalPuzzlerTable
        resetKey={weekStart}
        items={data?.items ?? []}
        label="Lịch làm việc theo tuần"
        loading={loading && !data}
        busy={loading}
        emptyText={
          !loading &&
          !listError &&
          data?.profileLinked &&
          data.items.length === 0
            ? "Chưa có ca làm việc trong tuần này."
            : undefined
        }
        columnWidths={["15%", "16%", "25%", "16%", "28%"]}
        headers={["Ngày", "Giờ", "Địa điểm", "Trạng thái", "Thao tác"]}
        row={(shift) => (
          <tr key={shift.id}>
            <td>
              {vietnamDate(new Date(shift.startAt))
                .split("-")
                .reverse()
                .join("/")}
            </td>
            <td>
              {vietnamTime(shift.startAt)}–{vietnamTime(shift.endAt)}
            </td>
            <td>{shift.location}</td>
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
                {STATUS_LABELS[shift.status]}
              </StatusChip>
            </td>
            <td>
              <div className="gm-row-actions">
                {canEdit(shift) && (
                  <button
                    type="button"
                    className="gm-row-link"
                    onClick={() => openEdit(shift)}
                    disabled={Boolean(form)}
                  >
                    Sửa <Icon name="next" />
                  </button>
                )}
                {/* aria-label giữ tên nút đúng spec US-25 ("Công bố ca", "Hủy ca"); chữ hiện trên dòng vẫn ngắn. */}
                {canConfirm(shift) && (
                  <button
                    type="button"
                    className="gm-row-link"
                    aria-label={
                      confirmingId === shift.id ? undefined : "Công bố ca"
                    }
                    onClick={() => void confirmShift(shift)}
                    disabled={confirmingId === shift.id}
                  >
                    {confirmingId === shift.id ? (
                      "Đang công bố…"
                    ) : (
                      <>
                        Công bố <Icon name="next" />
                      </>
                    )}
                  </button>
                )}
                {canCancel(shift) && (
                  <button
                    type="button"
                    className="gm-row-link"
                    aria-label="Hủy ca"
                    onClick={() => void openCancel(shift)}
                    disabled={Boolean(cancelState)}
                  >
                    Hủy <Icon name="next" />
                  </button>
                )}
              </div>
            </td>
          </tr>
        )}
      />
    </section>
  );
}
