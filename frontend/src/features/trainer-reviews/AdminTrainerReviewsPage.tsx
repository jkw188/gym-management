// Tầng giao diện – trang: Admin xem đánh giá PT.
import { shortId } from '../../utils/labels';
import { FilterBar } from '../../components/FilterBar';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { Icon } from '../../components/Icon';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { ReportMetrics } from '../reports/ReportMetrics';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useViewportList, withListLimit } from '../../components/useViewportList';
import { ApiError, apiClient } from '../../api/client';
import { formatAsOf } from '../pt-bookings/pt-booking-format';
import { adminTrainerReviewsApi as api, type AdminReview, type AdminReviewFilter, type AdminReviewPage, type AdminTrainerSummary, type ReviewMetrics } from './admin-trainer-reviews.api';

const INITIAL: AdminReviewFilter = {
  q: "",
  trainerId: "",
  fromDate: "",
  toDate: "",
  rating: "",
};
const errorText = (error: unknown) =>
  error instanceof ApiError
    ? error.details?.map((item) => item.message).join(" ") || error.message
    : "Không tải được dữ liệu. Vui lòng thử lại.";

// Vỏ ngoài: chỉ hiện nội dung khi đã đăng nhập.
export function AdminTrainerReviewsPage() {
  const auth = useSyncExternalStore(apiClient.subscribe, apiClient.getSnapshot);
  return (
    <section className="auth-card trainer-reviews gm-report">
      <h2>Tổng hợp đánh giá PT</h2>
      {auth.status === "authenticated" && auth.user?.roleCode === "ADMIN" ? (
        <ReviewContent key={auth.user.id} />
      ) : (
        <p>Không có quyền truy cập.</p>
      )}
    </section>
  );
}

// Số lượt, điểm trung bình và phân bố số sao.
function Metrics({ value }: { value: ReviewMetrics }) {
  return (
    <>
      <p>Số lượt: {value.reviewCount}</p>
      <p>
        Điểm trung bình:{" "}
        {value.averageRating === null
          ? "— (Chưa có đánh giá)"
          : value.averageRating.toFixed(2)}
      </p>
      <p>
        Phân bố:{" "}
        {[1, 2, 3, 4, 5]
          .map((star) => `${star} sao: ${value.distribution[String(star)]}`)
          .join(" · ")}
      </p>
    </>
  );
}
// Nút chuyển trang cho các bảng đánh giá.
function Pagination({
  data,
  change,
}: {
  data: AdminReviewPage<unknown>;
  change: (page: number) => void;
}) {
  return (
    <PuzzlerPagination
      page={data.page}
      totalPages={data.totalPages}
      label="Phân trang đánh giá PT"
      onPage={change}
    />
  );
}
// Thông tin gốc của một đánh giá.
function ReviewSource({ review }: { review: AdminReview }) {
  return (
    <dl className="gm-facts">
      {/* US-33-TC10: chi tiết nguồn ghi rõ mã đánh giá và tên PT chụp lúc gửi (snapshot), không phải tên hiện tại. */}
      <div>
        <dt>Mã đánh giá</dt>
        <dd>{review.id}</dd>
      </div>
      <div>
        <dt>PT lúc gửi</dt>
        <dd>{review.trainerNameSnapshot || "Chưa có tên snapshot"}</dd>
      </div>
      <div>
        <dt>Học viên</dt>
        <dd>{review.memberDisplayName || "Chưa có tên snapshot"}</dd>
      </div>
      <div>
        <dt>Điểm đánh giá</dt>
        <dd>{review.rating} / 5</dd>
      </div>
      <div>
        <dt>Gửi lúc</dt>
        <dd>{formatAsOf(review.createdAt)}</dd>
      </div>
      <div>
        <dt>Mã buổi</dt>
        <dd>{review.booking.id}</dd>
      </div>
      <div>
        <dt>Thời gian buổi tập</dt>
        <dd>
          {formatAsOf(review.booking.startAt)} –{" "}
          {formatAsOf(review.booking.endAt)}
        </dd>
      </div>
      <div className="gm-facts-wide">
        <dt>Nhận xét</dt>
        <dd style={{ whiteSpace: "pre-wrap", fontWeight: 500 }}>
          {review.comment || "Không có nhận xét."}
        </dd>
      </div>
    </dl>
  );
}

// Nội dung trang: xem tổng hợp theo PT hoặc xem từng đánh giá.
function ReviewContent() {
  const [draft, setDraft] = useState<AdminReviewFilter>(INITIAL);
  const [filter, setFilter] = useState<AdminReviewFilter>(INITIAL);
  const [view, setView] = useState<"trainers" | "reviews">("trainers");
  const [summaryPage, setSummaryPage] = useState(1);
  const [reviewPage, setReviewPage] = useState(1);
  const summaryViewport = useViewportList(() => setSummaryPage(1), {
    rowHeight: 56,
    headerHeight: 39,
  });
  const reviewViewport = useViewportList(() => setReviewPage(1), {
    rowHeight: 42,
    headerHeight: 39,
  });
  const [reload, setReload] = useState(0);
  const [summary, setSummary] =
    useState<AdminReviewPage<AdminTrainerSummary> | null>(null);
  const [list, setList] = useState<AdminReviewPage<AdminReview> | null>(null);
  const [summaryError, setSummaryError] = useState("");
  const [listError, setListError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailReload, setDetailReload] = useState(0);
  const [detail, setDetail] = useState<AdminReview | null>(null);
  const [detailError, setDetailError] = useState("");
  const [infoOpen, setInfoOpen] = useState(false);

  useEffect(() => {
    if (!summaryViewport.ready) return;
    const controller = new AbortController();
    setSummary(null);
    setSummaryError("");
    api
      .summary(
        withListLimit(filter, summaryViewport.limit),
        summaryPage,
        controller.signal,
      )
      .then(
        (data) => {
          if (!controller.signal.aborted) setSummary(data);
        },
        (error) => {
          if (!controller.signal.aborted) setSummaryError(errorText(error));
        },
      );
    return () => controller.abort();
  }, [
    filter,
    summaryPage,
    reload,
    summaryViewport.ready,
    summaryViewport.limit,
  ]);

  useEffect(() => {
    if (view !== "reviews" || !reviewViewport.ready) return;
    const controller = new AbortController();
    setList(null);
    setListError("");
    api
      .list(
        withListLimit(filter, reviewViewport.limit),
        reviewPage,
        controller.signal,
      )
      .then(
        (data) => {
          if (!controller.signal.aborted) setList(data);
        },
        (error) => {
          if (!controller.signal.aborted) setListError(errorText(error));
        },
      );
    return () => controller.abort();
  }, [
    view,
    filter,
    reviewPage,
    reload,
    reviewViewport.ready,
    reviewViewport.limit,
  ]);

  useEffect(() => {
    const refresh = () => {
      setReload((value) => value + 1);
      setDetailReload((value) => value + 1);
    };
    window.addEventListener("online", refresh);
    return () => window.removeEventListener("online", refresh);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setDetail(null);
    setDetailError("");
    if (selectedId)
      api.detail(selectedId, controller.signal).then(
        (data) => {
          if (!controller.signal.aborted) setDetail(data);
        },
        (error) => {
          if (!controller.signal.aborted) setDetailError(errorText(error));
        },
      );
    return () => controller.abort();
  }, [selectedId, detailReload]);

  function apply(event: FormEvent) {
    event.preventDefault();
    setFilter({ ...draft, q: draft.q?.trim() ?? "" });
    setSummaryPage(1);
    setReviewPage(1);
    setSelectedId(null);
    setDetail(null);
  }
  function selectTrainer(trainerId: string) {
    setDraft((current) => ({ ...current, trainerId }));
    setFilter((current) => ({ ...current, trainerId }));
    setSummaryPage(1);
    setReviewPage(1);
    setSelectedId(null);
    setDetail(null);
    setView("reviews");
  }

  return (
    <>
      <div className="gm-report-toolbar">
        <div
          className="jk-desk-tabs"
          role="group"
          aria-label="Nội dung đánh giá"
        >
          <button
            type="button"
            aria-pressed={view === "trainers"}
            onClick={() => setView("trainers")}
          >
            Theo PT
          </button>
          <button
            type="button"
            aria-pressed={view === "reviews"}
            onClick={() => setView("reviews")}
          >
            Đánh giá
          </button>
        </div>
        <FilterBar
          onSubmit={apply}
          onOpen={() => setDraft((current) => ({ ...filter, q: current.q }))}
          search={
            <SearchField
              label="Tìm đánh giá / PT"
              placeholder="Tên PT, học viên hoặc nhận xét"
              maxLength={120}
              value={draft.q ?? ""}
              onChange={(event) =>
                setDraft({ ...draft, q: event.target.value })
              }
            />
          }
          actions={
            <>
              <button
                type="button"
                className="secondary"
                disabled={!summary}
                onClick={() => setInfoOpen(true)}
              >
                <Icon name="document" />
                Phân bố điểm
              </button>
              <button
                type="button"
                className="secondary"
                title="Tải lại"
                onClick={() => {
                  setReload((value) => value + 1);
                  setDetailReload((value) => value + 1);
                }}
              >
                <Icon name="retry" label="Tải lại" />
              </button>
            </>
          }
        >
          <label>
            Mã PT (để trống xem toàn phòng)
            <input
              value={draft.trainerId}
              maxLength={24}
              onChange={(event) =>
                setDraft({ ...draft, trainerId: event.target.value })
              }
            />
          </label>
          <label>
            Từ ngày gửi
            <input
              type="date"
              value={draft.fromDate}
              onChange={(event) =>
                setDraft({ ...draft, fromDate: event.target.value })
              }
            />
          </label>
          <label>
            Đến ngày gửi
            <input
              type="date"
              value={draft.toDate}
              onChange={(event) =>
                setDraft({ ...draft, toDate: event.target.value })
              }
            />
          </label>
          <label>
            Điểm
            <select
              value={draft.rating}
              onChange={(event) =>
                setDraft({ ...draft, rating: event.target.value })
              }
            >
              <option value="">Tất cả</option>
              {[1, 2, 3, 4, 5].map((star) => (
                <option key={star} value={star}>
                  {star} sao
                </option>
              ))}
            </select>
          </label>
        </FilterBar>
      </div>

      {view === "trainers" && (
        <section aria-labelledby="admin-review-summary">
          <h3 id="admin-review-summary" className="sr-only">
            Tổng hợp theo PT
          </h3>
          {summaryError && (
            <p role="alert">
              {summaryError}{" "}
              <button onClick={() => setReload((value) => value + 1)}>
                Thử lại
              </button>
            </p>
          )}
          {!summary && !summaryError && (
            <p className="sr-only" role="status">
              Đang tải tổng hợp...
            </p>
          )}
          {!summaryError && (
            <>
              <ReportMetrics
                loading={!summary}
                label="Tổng toàn tập lọc"
                metrics={[
                  {
                    label: "Huấn luyện viên",
                    value: summary?.total ?? "—",
                    icon: "users",
                  },
                  {
                    label: "Lượt đánh giá",
                    value: summary?.totals.reviewCount ?? "—",
                    icon: "document",
                  },
                  {
                    label: "Điểm trung bình",
                    value:
                      !summary || summary.totals.averageRating === null
                        ? "Chưa có đánh giá"
                        : summary.totals.averageRating.toFixed(2),
                    icon: "star",
                  },
                ]}
              />
              {summary && summary.invalidReviewCount > 0 && (
                <p role="status">
                  Có {summary.invalidReviewCount} đánh giá không hợp lệ đã loại
                  khỏi điểm; xem log ID để đối soát.
                </p>
              )}
            </>
          )}
          <div
            ref={summaryViewport.listRef}
            className="gm-viewport-list gm-desk-list"
            aria-busy={(!summary && !summaryError) || undefined}
          >
            {!summaryError && (
              <>
                <div className="puzzler-scroll">
                  {summary && summary.items.length === 0 && (
                    <PuzzlerEmpty>
                      <p>Không có PT trong trang này.</p>
                    </PuzzlerEmpty>
                  )}
                  <table className="puzzler-table puzzler-rows-56">
                    <PuzzlerColGroup
                      widths={["32%", "20%", "14%", "20%", "14%"]}
                    />
                    <thead>
                      <tr>
                        <th>Huấn luyện viên</th>
                        <th>Trạng thái</th>
                        <th>Số lượt</th>
                        <th>Điểm</th>
                        <th>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary?.items.map((trainer) => (
                        <tr
                          key={trainer.trainerId}
                          aria-label={`PT ${trainer.trainerId}`}
                        >
                          <td>
                            {trainer.currentTrainerName ||
                              "Chưa có tên PT hiện tại"}
                            <small
                              className="gm-table-code"
                              title={trainer.trainerId}
                            >
                              Mã {shortId(trainer.trainerId)}
                            </small>
                          </td>
                          <td>
                            <StatusChip
                              tone={
                                trainer.status === "ACTIVE" ? "good" : "neutral"
                              }
                            >
                              {trainer.status === "INACTIVE"
                                ? "Ngừng hoạt động"
                                : trainer.status === "ACTIVE"
                                  ? "Đang hoạt động"
                                  : "Chưa có trạng thái"}
                            </StatusChip>
                          </td>
                          <td>{trainer.reviewCount}</td>
                          <td>
                            {trainer.averageRating?.toFixed(2) ??
                              "Chưa có đánh giá"}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="gm-row-link"
                              aria-label={`Xem nhận xét của PT ${trainer.currentTrainerName || trainer.trainerId}`}
                              onClick={() => selectTrainer(trainer.trainerId)}
                            >
                              Xem <Icon name="next" />
                            </button>
                          </td>
                        </tr>
                      ))}
                      <PuzzlerBlanks
                        columns={5}
                        count={
                          (summaryViewport.limit ?? 5) -
                          (summary?.items.length ?? 0)
                        }
                        loading={!summary}
                      />
                    </tbody>
                  </table>
                </div>
                <PuzzlerPagination
                  page={summary?.page ?? summaryPage}
                  totalPages={summary?.totalPages ?? 1}
                  busy={!summary}
                  label="Phân trang đánh giá PT"
                  onPage={setSummaryPage}
                />
              </>
            )}
          </div>
        </section>
      )}

      {view === "reviews" && (
        <section aria-labelledby="admin-review-list">
          <h3 id="admin-review-list" className="sr-only">
            Nhận xét gốc
          </h3>
          {listError && (
            <p role="alert">
              {listError}{" "}
              <button onClick={() => setReload((value) => value + 1)}>
                Thử lại
              </button>
            </p>
          )}
          {!list && !listError && (
            <p className="sr-only" role="status">
              Đang tải nhận xét...
            </p>
          )}
          <div
            ref={reviewViewport.listRef}
            className="gm-viewport-list gm-desk-list"
            aria-busy={(!list && !listError) || undefined}
          >
            {!listError && (
              <>
                <div className="puzzler-scroll">
                  {list && list.items.length === 0 && (
                    <PuzzlerEmpty>
                      <p>Chưa có đánh giá trong trang này.</p>
                    </PuzzlerEmpty>
                  )}
                  <table className="puzzler-table">
                    <PuzzlerColGroup
                      widths={["26%", "26%", "12%", "24%", "12%"]}
                    />
                    <thead>
                      <tr>
                        <th>Huấn luyện viên</th>
                        <th>Học viên</th>
                        <th>Điểm</th>
                        <th>Gửi lúc</th>
                        <th>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list?.items.map((review) => (
                        <tr
                          key={review.id}
                          aria-label={`Đánh giá ${review.id}`}
                        >
                          <td>
                            {review.trainerNameSnapshot ||
                              "Chưa có tên snapshot"}
                          </td>
                          <td>
                            {review.memberDisplayName || "Chưa có tên snapshot"}
                          </td>
                          <td>{review.rating}/5</td>
                          <td>{formatAsOf(review.createdAt)}</td>
                          <td>
                            <button
                              type="button"
                              className="gm-row-link"
                              aria-label={`Mở đánh giá gốc ${review.id}`}
                              onClick={() => {
                                setSelectedId(review.id);
                                setDetail(null);
                                setDetailReload((value) => value + 1);
                              }}
                            >
                              Xem <Icon name="next" />
                            </button>
                          </td>
                        </tr>
                      ))}
                      <PuzzlerBlanks
                        columns={5}
                        count={
                          (reviewViewport.limit ?? 5) -
                          (list?.items.length ?? 0)
                        }
                        loading={!list}
                      />
                    </tbody>
                  </table>
                </div>
                <PuzzlerPagination
                  page={list?.page ?? reviewPage}
                  totalPages={list?.totalPages ?? 1}
                  busy={!list}
                  label="Phân trang đánh giá PT"
                  onPage={setReviewPage}
                />
              </>
            )}
          </div>
        </section>
      )}

      {infoOpen && summary && (
        <WorkspaceDialog
          title="Kỳ gửi và phân bố điểm"
          onClose={() => setInfoOpen(false)}
        >
          <dl className="gm-facts">
            <div>
              <dt>Kỳ gửi (VN)</dt>
              <dd>
                {summary.range.fromDate} – {summary.range.toDate}
              </dd>
            </div>
            <div>
              <dt>Đọc lúc</dt>
              <dd>{formatAsOf(summary.asOf)}</dd>
            </div>
            <div>
              <dt>Bộ lọc PT / Điểm</dt>
              <dd>
                {filter.trainerId || "Toàn phòng"} ·{" "}
                {filter.rating ? `${filter.rating} sao` : "Tất cả"}
              </dd>
            </div>
            <div>
              <dt>Tổng lượt / Trung bình</dt>
              <dd>
                {summary.totals.reviewCount} lượt ·{" "}
                {summary.totals.averageRating === null
                  ? "—"
                  : summary.totals.averageRating.toFixed(2)}
                /5
              </dd>
            </div>
          </dl>
          <div
            className="gm-form-meta"
            style={{ marginTop: 12, marginBottom: 0 }}
          >
            <dl className="gm-facts gm-facts-3">
              {[5, 4, 3, 2, 1].map((star) => (
                <div key={star}>
                  <dt>{star} sao</dt>
                  <dd>{summary.totals.distribution[String(star)]} lượt</dd>
                </div>
              ))}
            </dl>
          </div>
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
      {selectedId && (
        <WorkspaceDialog
          title={detail ? `Đánh giá · ${detail.id}` : "Chi tiết đánh giá"}
          onClose={() => setSelectedId(null)}
        >
          {detailError && (
            <div role="alert" className="gm-form-alert">
              <p>{detailError}</p>
              <button
                type="button"
                className="secondary"
                onClick={() => setDetailReload((value) => value + 1)}
              >
                Thử lại
              </button>
            </div>
          )}
          {!detail && !detailError && <p role="status">Đang tải chi tiết…</p>}
          {detail && <ReviewSource review={detail} />}
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => setSelectedId(null)}
            >
              Đóng
            </button>
          </div>
        </WorkspaceDialog>
      )}
    </>
  );
}
