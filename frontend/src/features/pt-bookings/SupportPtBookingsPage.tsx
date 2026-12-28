// Tầng giao diện – trang: Admin/Nhân viên tra cứu và hỗ trợ các buổi PT.
import { shortId } from '../../utils/labels';
import { FilterBar } from '../../components/FilterBar';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
// Tầng giao diện – trang (US-29 bước 3): trang /staff/pt-bookings – Staff/Admin tra cứu lịch PT theo ngày/trạng thái, xem chi tiết
// và hủy hỗ trợ có lý do (kể cả sát giờ hoặc đã qua giờ). Không có nút hoàn tất buổi trong S04. Luật hủy do server kiểm.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useViewportList, withListLimit } from '../../components/useViewportList';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { ApiError } from '../../api/client';
import { formatDate, formatRange, STATUS_LABELS } from './pt-booking-format';
import { isValidCancelReason, ptBookingsApi, type CancelBookingInput, type PtBookingStatus, type SupportFilter, type SupportPtBooking, type SupportPtBookingPage } from './pt-bookings.api';
import { OperationsRecordLink, useRecordId } from '../auth/OperationsRecordLink';
import { MemberTrainerFilters } from './MemberTrainerFilters';
import { Icon } from '../../components/Icon';

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.message ? error.message : fallback;

// US-64-F03: buổi vẫn "Đã đặt" mà đã hết giờ học → PT chưa xác nhận, Staff/Admin cần xử lý (hủy hỗ trợ hoặc xác nhận thay).
// Chỉ dùng để HIỂN THỊ nhắc nhở; quyết định hủy/xác nhận vẫn do server kiểm.
const isOverdue = (booking: { status: PtBookingStatus; endAt: string }) =>
  booking.status === "BOOKED" && Date.parse(booking.endAt) <= Date.now();

// Vỏ ngoài: đọc mã buổi, hội viên, PT trên địa chỉ rồi dựng nội dung.
export function SupportPtBookingsPage() {
  const bookingId = useRecordId("bookingId");
  const memberId = useRecordId("memberId");
  const trainerId = useRecordId("trainerId");
  return (
    <SupportBookingsContent
      key={`${bookingId}:${memberId}:${trainerId}`}
      bookingId={bookingId}
      memberId={memberId}
      trainerId={trainerId}
    />
  );
}

// Nội dung trang hỗ trợ: tìm buổi PT, xem chi tiết và hủy giúp khách.
function SupportBookingsContent({
  bookingId,
  memberId,
  trainerId,
}: {
  bookingId: string;
  memberId: string;
  trainerId: string;
}) {
  // Bộ lọc đang gõ trên form và bộ lọc đã bấm "Tìm" (dùng để tải lại sau khi hủy).
  const [form, setForm] = useState<SupportFilter>({
    q: "",
    fromDate: "",
    toDate: "",
    status: "",
    page: 1,
    memberId,
    trainerId,
  });
  const [applied, setApplied] = useState<SupportFilter>({
    q: "",
    fromDate: "",
    toDate: "",
    status: "",
    page: 1,
    memberId,
    trainerId,
  });
  const { listRef, limit, ready } = useViewportList(
    () =>
      setApplied((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      ),
    { rowHeight: 56, headerHeight: 39 },
  );
  const [results, setResults] = useState<SupportPtBookingPage | null>(null);
  const [resultsLoading, setResultsLoading] = useState(true);
  const [resultsError, setResultsError] = useState("");
  const [resultsRevision, setResultsRevision] = useState(0);

  // Chi tiết buổi đang xem.
  const [detailId, setDetailId] = useState(bookingId);
  const [detail, setDetail] = useState<SupportPtBooking | null>(null);
  const [detailError, setDetailError] = useState("");

  // US-29: form hủy hỗ trợ, trạng thái gửi và kết quả.
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelSuccess, setCancelSuccess] = useState("");
  const [cancelError, setCancelError] = useState("");
  const cancellingNow = useRef(false);
  // US-29-TC12: mất phản hồi/503 rồi bấm lại cùng dữ liệu → dùng LẠI key cũ; xong hoặc bị 409 → bỏ key.
  const pendingKey = useRef<{ payload: string; key: string } | null>(null);

  // Kết quả cũ về muộn (đã bấm tìm lần khác) thì bỏ qua.
  const latestResults = useRef(0);
  const latestDetail = useRef(0);

  // US-29-TC05: GET /pt-bookings theo bộ lọc đã áp dụng; để trống ngày thì server lấy tuần hiện tại.
  const loadResults = useCallback(async () => {
    if (!ready) return;
    const loadNumber = ++latestResults.current;
    setResultsLoading(true);
    setResults(null);
    setResultsError("");
    try {
      const page = await ptBookingsApi.listSupportBookings(
        withListLimit(applied, limit),
      );
      if (loadNumber === latestResults.current) setResults(page);
    } catch (error) {
      if (loadNumber === latestResults.current)
        setResultsError(
          errorMessage(error, "Không tải được danh sách lịch PT."),
        );
    } finally {
      if (loadNumber === latestResults.current) setResultsLoading(false);
    }
  }, [applied, ready, limit]);

  // US-29-TC05: GET /pt-bookings/:id – lấy version hiện tại để hủy.
  const loadDetail = useCallback(async () => {
    const loadNumber = ++latestDetail.current;
    setDetailError("");
    if (!detailId) {
      setDetail(null);
      return;
    }
    try {
      const booking = await ptBookingsApi.supportBooking(detailId);
      if (loadNumber === latestDetail.current) setDetail(booking);
    } catch (error) {
      if (loadNumber === latestDetail.current)
        setDetailError(errorMessage(error, "Không tải được chi tiết lịch PT."));
    }
  }, [detailId]);

  useEffect(() => {
    void loadResults();
    return () => {
      latestResults.current++;
    };
  }, [loadResults, resultsRevision]);
  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  // Bấm "Tìm": áp dụng bộ lọc trên form, về trang 1.
  function search() {
    setApplied({ ...form, q: form.q?.trim() ?? "", page: 1 });
  }

  function openDetail(id: string) {
    setCancelOpen(false);
    setCancelSuccess("");
    setCancelError("");
    if (detailId !== id) {
      setDetail(null);
      setDetailId(id);
    } else void loadDetail();
  }

  function openCancel() {
    setReason("");
    setCancelSuccess("");
    setCancelError("");
    setCancelOpen(true);
  }

  // US-29-TC05, TC06, TC09, TC12: gửi hủy hỗ trợ cho buổi đang xem chi tiết.
  async function submitCancel() {
    if (!detail || cancellingNow.current || !isValidCancelReason(reason))
      return;
    cancellingNow.current = true;
    setCancelling(true);
    setCancelSuccess("");
    setCancelError("");

    // Body CHỈ {version, reason}: version của chi tiết đang xem, lý do đã bỏ khoảng trắng hai đầu.
    const input: CancelBookingInput = {
      version: detail.version,
      reason: reason.trim(),
    };
    const payload = JSON.stringify({ id: detail.id, ...input });
    if (pendingKey.current?.payload !== payload)
      pendingKey.current = { payload, key: crypto.randomUUID() };

    try {
      await ptBookingsApi.cancelSupportBooking(
        detail.id,
        input,
        pendingKey.current.key,
      );
      pendingKey.current = null;
      setCancelOpen(false);
      setCancelSuccess(
        `Đã hủy lịch của ${detail.memberCode} – ${detail.memberName}.`,
      );
      setResultsRevision((value) => value + 1);
      await loadDetail();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        // US-29-TC12: buổi vừa đổi (version) hoặc không còn BOOKED → tải lại chi tiết để thấy dữ liệu mới, lần sau là ý định mới.
        pendingKey.current = null;
        setCancelOpen(false);
        setCancelError(
          `${errorMessage(error, "Không hủy được buổi này.")} Chi tiết đã được tải lại, vui lòng kiểm tra rồi hủy lại nếu cần.`,
        );
        await loadDetail();
        setResultsRevision((value) => value + 1);
      } else {
        // US-29-TC06 (403), TC12 (mất phản hồi/503): báo lỗi, giữ ô lý do và key, KHÔNG tự gửi lại.
        setCancelError(
          `${errorMessage(error, "Không gửi được yêu cầu hủy.")} Bấm "Xác nhận hủy" để thử lại.`,
        );
      }
    } finally {
      cancellingNow.current = false;
      setCancelling(false);
    }
  }

  return (
    <section className="auth-card pt-bookings">
      <h2>Tra cứu lịch PT</h2>

      {/* Thanh tra cứu một hàng: từ ngày, đến ngày, trạng thái, nút tìm; dòng gợi ý nằm dưới. */}
      {bookingId && bookingDetail()}
      <div className="gm-desk-list">
        <FilterBar
          onSubmit={(event) => {
            event.preventDefault();
            search();
          }}
          onCancel={() => setForm((current) => ({ ...applied, q: current.q }))}
          disabled={cancelling}
          search={
            <SearchField
              label="Tìm lịch PT"
              placeholder="Mã booking, hội viên hoặc PT"
              maxLength={120}
              value={form.q ?? ""}
              onChange={(event) => setForm({ ...form, q: event.target.value })}
            />
          }
        >
          <label>
            Từ ngày{" "}
            <input
              type="date"
              value={form.fromDate}
              onChange={(event) =>
                setForm({ ...form, fromDate: event.target.value })
              }
            />
          </label>
          <label>
            Đến ngày{" "}
            <input
              type="date"
              value={form.toDate}
              onChange={(event) =>
                setForm({ ...form, toDate: event.target.value })
              }
            />
          </label>
          <label>
            Trạng thái{" "}
            <select
              value={form.status}
              onChange={(event) =>
                setForm({
                  ...form,
                  status: event.target.value as PtBookingStatus | "",
                })
              }
            >
              <option value="">Tất cả</option>
              <option value="BOOKED">Đã đặt</option>
              <option value="COMPLETED">Đã hoàn thành</option>
              <option value="CANCELLED">Đã hủy</option>
            </select>
          </label>
          <MemberTrainerFilters
            memberId={form.memberId ?? ""}
            trainerId={form.trainerId ?? ""}
            onMember={(memberId) =>
              setForm((current) => ({ ...current, memberId }))
            }
            onTrainer={(trainerId) =>
              setForm((current) => ({ ...current, trainerId }))
            }
          />

          <p className="hint">
            Để trống ngày thì xem tuần hiện tại (từ thứ Hai). Tối đa 31 ngày mỗi
            lần.
          </p>
        </FilterBar>

        <section aria-labelledby="support-results">
          <h3 id="support-results" className="sr-only">
            Kết quả
          </h3>
          <div
            className="gm-viewport-list"
            ref={listRef}
            aria-busy={resultsLoading || undefined}
          >
            {resultsLoading && (
              <p className="sr-only" role="status">
                Đang tải…
              </p>
            )}
            {resultsError ? (
              <div role="alert">
                <p>{resultsError}</p>
                <button type="button" onClick={() => void loadResults()}>
                  <Icon name="retry" label="Thử lại" />
                </button>
              </div>
            ) : (
              <>
                <div className="puzzler-scroll">
                  {!resultsLoading && results?.items.length === 0 && (
                    <PuzzlerEmpty>
                      <p>Không có buổi PT nào trong khoảng này.</p>
                    </PuzzlerEmpty>
                  )}
                  <table className="puzzler-table puzzler-rows-56">
                    <PuzzlerColGroup
                      widths={["15%", "16%", "18%", "11%", "12%", "19%", "9%"]}
                    />
                    <thead>
                      <tr>
                        <th scope="col">Mã buổi</th>
                        <th scope="col">Huấn luyện viên</th>
                        <th scope="col">Hội viên</th>
                        <th scope="col">Ngày</th>
                        <th scope="col">Giờ tập</th>
                        <th scope="col">Trạng thái</th>
                        <th scope="col">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {results?.items.map((item) => (
                        <tr
                          key={item.id}
                          aria-label={`Buổi PT · ${item.memberCode} · ${formatDate(item.startAt)} ${formatRange(item.startAt, item.endAt)}`}
                        >
                          <td>
                            <span className="gm-table-code" title={item.id}>
                              {shortId(item.id)}
                            </span>
                          </td>
                          <td>{item.trainerName}</td>
                          <td>
                            {item.memberName}
                            <small
                              className="jk-table-date gm-table-code"
                              title={item.memberCode}
                            >
                              {item.memberCode}
                            </small>
                          </td>
                          <td>{formatDate(item.startAt)}</td>
                          <td>{formatRange(item.startAt, item.endAt)}</td>
                          <td>
                            <StatusChip
                              tone={
                                item.status === "COMPLETED"
                                  ? "good"
                                  : item.status === "CANCELLED"
                                    ? "bad"
                                    : "info"
                              }
                            >
                              {STATUS_LABELS[item.status]}
                            </StatusChip>
                            {isOverdue(item) && (
                              <div className="review-warning">
                                Quá giờ chưa xác nhận
                              </div>
                            )}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="gm-row-link"
                              aria-label={`Chi tiết buổi PT ${item.id}`}
                              aria-haspopup="dialog"
                              disabled={cancelling}
                              onClick={() => openDetail(item.id)}
                            >
                              Xem <Icon name="next" />
                            </button>
                          </td>
                        </tr>
                      ))}
                      <PuzzlerBlanks
                        columns={7}
                        count={(limit ?? 5) - (results?.items.length ?? 0)}
                        loading={resultsLoading && !results}
                      />
                    </tbody>
                  </table>
                </div>
                <PuzzlerPagination
                  page={applied.page}
                  totalPages={results?.totalPages ?? 1}
                  busy={cancelling || resultsLoading || !results}
                  label="Phân trang tra cứu lịch PT"
                  onPage={(page) =>
                    setApplied((current) => ({ ...current, page }))
                  }
                />
              </>
            )}
          </div>
        </section>
      </div>

      {!bookingId && detailId && (
        <WorkspaceDialog
          title={
            detail
              ? `Chi tiết buổi PT · ${detail.memberName}`
              : "Thông tin buổi PT"
          }
          busy={cancelling}
          onClose={() => {
            setDetailId("");
            setCancelOpen(false);
            setCancelError("");
          }}
        >
          {bookingDetail()}
          {cancelError && (
            <p role="alert" className="gm-form-alert">
              {cancelError}
            </p>
          )}
        </WorkspaceDialog>
      )}
      {cancelSuccess && <p role="status">{cancelSuccess}</p>}
      {cancelError && (bookingId || !detailId) && (
        <p role="alert">{cancelError}</p>
      )}
    </section>
  );

  function bookingDetail() {
    if (!detailId) return null;
    return (
      <section aria-labelledby="support-detail">
        <h3 id="support-detail" className={bookingId ? undefined : "sr-only"}>
          Chi tiết lịch PT
        </h3>
        {detailError ? (
          <div role="alert" className="gm-form-alert">
            <p>{detailError}</p>
            <button
              type="button"
              className="secondary"
              onClick={() => void loadDetail()}
            >
              <Icon name="retry" label="Thử lại" />
            </button>
          </div>
        ) : !detail ? (
          <p role="status">Đang tải chi tiết…</p>
        ) : (
          <>
            <dl className="gm-facts">
              <div>
                <dt>Mã buổi</dt>
                <dd>{detail.id}</dd>
              </div>
              <div>
                <dt>Trạng thái</dt>
                <dd>
                  <StatusChip
                    tone={
                      detail.status === "COMPLETED"
                        ? "good"
                        : detail.status === "CANCELLED"
                          ? "bad"
                          : "info"
                    }
                  >
                    {STATUS_LABELS[detail.status]}
                  </StatusChip>
                </dd>
              </div>
              <div>
                <dt>Hội viên</dt>
                <dd>
                  {detail.memberName} ({detail.memberCode})
                </dd>
              </div>
              <div>
                <dt>Huấn luyện viên</dt>
                <dd>{detail.trainerName}</dd>
              </div>
              <div>
                <dt>Ngày tập</dt>
                <dd>{formatDate(detail.startAt)}</dd>
              </div>
              <div>
                <dt>Giờ tập</dt>
                <dd>{formatRange(detail.startAt, detail.endAt)}</dd>
              </div>
              <div className="gm-facts-wide">
                <dt>Địa điểm</dt>
                <dd>{detail.location}</dd>
              </div>
            </dl>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 10,
                marginTop: 14,
              }}
            >
              <OperationsRecordLink record="member" id={detail.memberId}>
                Mở hồ sơ hội viên
              </OperationsRecordLink>
              {(detail.status === "COMPLETED" || isOverdue(detail)) && (
                <OperationsRecordLink record="bookingCorrection" id={detail.id}>
                  Mở đối chiếu xác nhận buổi PT
                </OperationsRecordLink>
              )}
            </div>
            {/* US-29-F02, TC05: buổi BOOKED được hủy hỗ trợ kể cả sát giờ hoặc đã qua giờ; S04 không có nút hoàn tất buổi. */}
            {detail.status === "BOOKED" && cancelOpen && (
              <div
                className="gm-form-meta"
                style={{ marginTop: 14, marginBottom: 0 }}
              >
                <div className="gm-form-field">
                  <label htmlFor="support-cancel-reason">
                    Lý do hủy (10–500 ký tự) *
                  </label>
                  <textarea
                    id="support-cancel-reason"
                    style={{ width: "100%" }}
                    value={reason}
                    disabled={cancelling}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </div>
                <p
                  className="gm-form-note"
                  style={{ marginTop: 8, marginBottom: 0 }}
                >
                  Lý do được lưu vào lịch sử thao tác hỗ trợ.
                </p>
                <div className="jk-dialog-actions">
                  <button
                    type="button"
                    className="secondary"
                    disabled={cancelling}
                    onClick={() => setCancelOpen(false)}
                  >
                    Quay lại
                  </button>
                  <button
                    type="button"
                    className="danger"
                    disabled={cancelling || !isValidCancelReason(reason)}
                    onClick={() => void submitCancel()}
                  >
                    Xác nhận hủy
                  </button>
                </div>
              </div>
            )}
            {!cancelOpen && (
              <div className="jk-dialog-actions">
                {!bookingId && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={cancelling}
                    onClick={() => {
                      setDetailId("");
                      setCancelOpen(false);
                      setCancelError("");
                    }}
                  >
                    Đóng
                  </button>
                )}
                {detail.status === "BOOKED" && (
                  <button type="button" className="danger" onClick={openCancel}>
                    Hủy hỗ trợ
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </section>
    );
  }
}
