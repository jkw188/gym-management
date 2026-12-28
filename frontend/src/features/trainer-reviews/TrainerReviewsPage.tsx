// Tầng giao diện – trang (US-31 bước 3): trang /trainer/reviews – PT xem điểm và nhận xét học viên gửi cho các buổi mình dạy.
// Chỉ đọc (US-31-F04): không có nút sửa/xóa/ẩn/trả lời. Số lượt và điểm trung bình lấy NGUYÊN từ server, không tự tính.
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from "../../components/Puzzler";
import { useViewportList } from "../../components/useViewportList";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { ApiError, apiClient } from '../../api/client';
import { Icon } from '../../components/Icon';
import { FilterBar } from '../../components/FilterBar';
import { SearchField } from '../../components/SearchField';
import { formatAsOf, formatDate, formatRange } from '../pt-bookings/pt-booking-format';
import { trainerReviewsApi, type TrainerReview, type TrainerReviewFilter, type TrainerReviewPage } from './trainer-reviews.api';

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.message ? error.message : fallback;

// Giờ buổi tập theo giờ Việt Nam: "09:00–10:00 18/11/2026".
const sessionTime = (review: TrainerReview) =>
  `${formatRange(review.booking.startAt, review.booking.endAt)} ${formatDate(review.booking.startAt)}`;

// US-31-TC08 (spec 1.4): lỗi 400 của bộ lọc → hiện đúng message trong details (vd "Chỉ xem tối đa 366 ngày mỗi lần").
// Không có details thì dùng message chung của server.
function filterErrorText(error: ApiError): string {
  const details = error.details ?? [];
  if (details.length === 0) return error.message || "Bộ lọc không hợp lệ.";
  return details.map((detail) => detail.message).join(" ");
}

// Lỗi tải chi tiết: retryReviewId có khi lỗi tạm thời (mạng/503) để "Thử lại" đúng review đó; 404 thì không có.
type DetailError = { text: string; retryReviewId?: string } | null;

// Lần đầu không gửi ngày/điểm: server mặc định 30 ngày gần nhất, mọi điểm.
const INITIAL_FILTER: TrainerReviewFilter = {
  fromDate: "",
  toDate: "",
  rating: "",
  page: 1,
};

// Vỏ ngoài: dựng nội dung theo tài khoản đang đăng nhập.
export function TrainerReviewsPage() {
  // US-31-TC11: đổi account/đăng xuất → key đổi → React bỏ toàn bộ state của account cũ (danh sách, tổng quan, chi tiết)
  // ngay lập tức rồi dựng lại và tải theo account mới.
  const auth = useSyncExternalStore(apiClient.subscribe, apiClient.getSnapshot);
  const accountId = auth.status === "authenticated" ? auth.user?.id : undefined;
  return (
    <section className="auth-card trainer-reviews">
      <h2 className="sr-only">Đánh giá của học viên</h2>
      {accountId ? (
        <TrainerReviewsContent key={accountId} />
      ) : (
        <p>Vui lòng đăng nhập để xem đánh giá.</p>
      )}
    </section>
  );
}

// Nội dung trang đánh giá PT nhận được: tổng quan, bộ lọc và danh sách.
function TrainerReviewsContent() {
  // Giá trị đang gõ trong bộ lọc; chỉ áp dụng khi bấm "Lọc".
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [rating, setRating] = useState("");
  // Điều kiện tải danh sách: đổi object này (kể cả cùng giá trị) là tải lại. Lần đầu không gửi ngày/điểm (server mặc định 30 ngày).
  const [filter, setFilter] = useState<TrainerReviewFilter>(INITIAL_FILTER);
  const [search, setSearch] = useState("");
  const { listRef, limit, ready } = useViewportList(
    () =>
      setFilter((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      ),
    { rowHeight: 42, headerHeight: 39 },
  );
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const q = search.trim();
      setFilter((current) =>
        (current.q ?? "") === q ? current : { ...current, q, page: 1 },
      );
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const [list, setList] = useState<TrainerReviewPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  // US-31-TC08: lỗi do bộ lọc người dùng nhập (400) – hiện cạnh bộ lọc, KHÔNG có "Thử lại" vì gửi lại vẫn sai.
  const [filterError, setFilterError] = useState("");
  // Bộ lọc đã tạo ra danh sách đang hiển thị. Bộ lọc mới bị 400 thì danh sách cũ vẫn giữ, nên nút trang và
  // tải lại khi có mạng phải dùng bộ lọc này, không dùng bộ lọc sai.
  const shownFilter = useRef<TrainerReviewFilter>(INITIAL_FILTER);
  // true khi lần tải gần nhất bị 400 (bộ lọc sai); false khi tải được hoặc lỗi mạng/503 (bộ lọc vẫn đúng).
  const lastFilterRejected = useRef(false);

  const [detail, setDetail] = useState<TrainerReview | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<DetailError>(null);
  // Kết quả tải cũ về muộn (đã lọc/mở review khác) thì bỏ qua.
  const latestList = useRef(0);
  const latestDetail = useRef(0);

  // US-31-TC05, TC06: GET /me/trainer-reviews theo bộ lọc và trang đang chọn.
  useEffect(() => {
    if (!ready) return;
    const loadNumber = ++latestList.current;
    // Danh sách cũ vẫn hiện trong lúc tải; chỉ thay khi có kết quả mới.
    setLoading(true);
    setListError("");
    setFilterError("");
    trainerReviewsApi.list({ ...filter, limit }).then(
      (page) => {
        if (loadNumber !== latestList.current) return;
        setList(page);
        shownFilter.current = filter;
        lastFilterRejected.current = false;
        setLoading(false);
      },
      (error) => {
        if (loadNumber !== latestList.current) return;
        setLoading(false);
        // US-31-TC08: 400 là bộ lọc sai (kỳ sai, quá 366 ngày…) → báo lý do cạnh bộ lọc để người dùng sửa.
        // Giữ danh sách và tổng quan của bộ lọc trước (có ghi chú), không xóa trắng màn hình.
        if (error instanceof ApiError && error.status === 400) {
          lastFilterRejected.current = true;
          setFilterError(filterErrorText(error));
          return;
        }
        // US-31-TC11: lỗi mạng/503 → bỏ dữ liệu, hiện lỗi kèm "Thử lại", KHÔNG hiện như "Chưa có đánh giá".
        lastFilterRejected.current = false;
        setList(null);
        setListError(errorMessage(error, "Không tải được danh sách đánh giá."));
      },
    );
  }, [filter, limit, ready]);

  // US-31-TC11 (spec 1.4): trình duyệt có mạng lại (sự kiện 'online') → tải lại danh sách theo bộ lọc HIỆN TẠI
  // (bộ lọc vừa bấm "Lọc", giống nút "Thử lại"). Riêng khi bộ lọc đó bị 400 thì gửi lại vẫn sai → tải lại bộ lọc đang hiển thị.
  // Tạo object mới cùng giá trị để effect ở trên chạy lại. Rời trang thì gỡ listener để không gọi API nữa.
  useEffect(() => {
    const reload = () =>
      setFilter((current) => ({
        ...(lastFilterRejected.current ? shownFilter.current : current),
      }));
    window.addEventListener("online", reload);
    return () => window.removeEventListener("online", reload);
  }, []);

  // US-31-TC05: lọc luôn quay về trang 1.
  function applyFilter(event: FormEvent) {
    event.preventDefault();
    setFilter({ fromDate, toDate, rating, q: search.trim(), page: 1 });
  }

  // US-31-TC12: mỗi lần mở đều hỏi lại server (server kiểm owner), không dùng dữ liệu của thẻ trong danh sách.
  async function openDetail(reviewId: string) {
    const loadNumber = ++latestDetail.current;
    // Xóa ngay chi tiết cũ để không hiện nhầm buổi khác.
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const review = await trainerReviewsApi.detail(reviewId);
      if (loadNumber === latestDetail.current) setDetail(review);
    } catch (error) {
      if (loadNumber !== latestDetail.current) return;
      if (error instanceof ApiError && error.status === 404) {
        // US-31-TC12: review không còn thuộc PT này → thử lại cũng không ra nên không có nút "Thử lại".
        setDetailError({ text: "Không tìm thấy đánh giá." });
      } else {
        setDetailError({
          text: errorMessage(error, "Không tải được chi tiết đánh giá."),
          retryReviewId: reviewId,
        });
      }
    } finally {
      if (loadNumber === latestDetail.current) setDetailLoading(false);
    }
  }

  function retryDetail() {
    if (detailError?.retryReviewId) void openDetail(detailError.retryReviewId);
  }

  // Cửa sổ chi tiết đang mở khi đang tải, đã có chi tiết hoặc có lỗi tải chi tiết.
  const detailOpen = detailLoading || detail !== null || detailError !== null;

  // Đóng cửa sổ chi tiết: tăng số lần tải để kết quả đang tải về muộn bị bỏ qua, rồi xóa hết state chi tiết.
  function closeDetail() {
    latestDetail.current++;
    setDetail(null);
    setDetailError(null);
    setDetailLoading(false);
  }

  // Bấm phím Esc khi cửa sổ chi tiết đang mở thì đóng. Cửa sổ đóng thì gỡ listener.
  useEffect(() => {
    if (!detailOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeDetail();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [detailOpen]);

  return (
    <>
      <FilterBar
        onSubmit={applyFilter}
        onCancel={() => {
          setFromDate(filter.fromDate ?? "");
          setToDate(filter.toDate ?? "");
          setRating(filter.rating ?? "");
        }}
      >
        <div className="review-field">
          <label htmlFor="review-from-date">Từ ngày</label>
          <input
            id="review-from-date"
            type="date"
            value={fromDate}
            onChange={(event) => setFromDate(event.target.value)}
          />
        </div>
        <div className="review-field">
          <label htmlFor="review-to-date">Đến ngày</label>
          <input
            id="review-to-date"
            type="date"
            value={toDate}
            onChange={(event) => setToDate(event.target.value)}
          />
        </div>
        <div className="review-field">
          <label htmlFor="review-rating">Điểm</label>
          <select
            id="review-rating"
            value={rating}
            onChange={(event) => setRating(event.target.value)}
          >
            <option value="">Tất cả</option>
            {["1", "2", "3", "4", "5"].map((value) => (
              <option key={value} value={value}>
                {value} sao
              </option>
            ))}
          </select>
        </div>
      </FilterBar>
      {filterError && (
        <p role="alert" className="review-filter-note">
          {filterError}
        </p>
      )}
      {filterError && list && (
        <p className="review-filter-note">
          Đang hiển thị kết quả của bộ lọc trước.
        </p>
      )}

      {list && !list.profileLinked && (
        <p>
          Tài khoản của bạn chưa được liên kết hồ sơ PT nên chưa có đánh giá.
        </p>
      )}

      <div className="jk-work-columns jk-review-columns">
        <section
          className="jk-glass-panel"
          aria-labelledby="review-summary-title"
        >
          <h3 id="review-summary-title" className="sr-only">
            Tổng quan đánh giá
          </h3>
          {list?.profileLinked && (
            <>
              <strong className="jk-review-score">
                <span className="sr-only">Điểm trung bình: </span>
                {list.summary.averageRating === null
                  ? "Chưa có điểm"
                  : list.summary.averageRating.toFixed(2) + " / 5"}
              </strong>
              <p>
                <span className="sr-only">Số lượt: </span>
                {list.summary.reviewCount} lượt đánh giá
              </p>
            </>
          )}
        </section>
        <section className="jk-glass-panel" aria-labelledby="review-list-title">
          <h3 id="review-list-title" className="sr-only">
            Danh sách đánh giá
          </h3>
          <div className="jk-screen-bar jk-trainees-search">
            <SearchField
              hideLabel
              id="review-search"
              label="Tìm học viên"
              placeholder="Tìm học viên"
              maxLength={120}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          {listError && (
            <div role="alert">
              <p>{listError}</p>
              <button type="button" onClick={() => setFilter({ ...filter })}>
                <Icon name="retry" label="Thử lại" />
              </button>
            </div>
          )}
          {loading && (
            <p className="sr-only" role="status">
              Đang tải danh sách đánh giá...
            </p>
          )}
          {!listError && (
            <div
              className="puzzler-shell"
              ref={listRef}
              aria-busy={loading || undefined}
            >
              <div className="puzzler-scroll">
                {!loading && list?.profileLinked && list.items.length === 0 && (
                  <PuzzlerEmpty>
                    <p>Chưa có đánh giá</p>
                  </PuzzlerEmpty>
                )}
                <table
                  className="puzzler-table"
                  aria-label="Đánh giá của học viên"
                >
                  <PuzzlerColGroup widths={["36%", "16%", "30%", "18%"]} />
                  <thead>
                    <tr>
                      <th scope="col">Học viên</th>
                      <th scope="col">Điểm</th>
                      <th scope="col">Ngày gửi</th>
                      <th scope="col">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list?.items.map((review) => (
                      <tr key={review.id} aria-label={`Đánh giá ${review.id}`}>
                        <td className="jk-wrap-cell">
                          <strong>{review.memberDisplayName}</strong>
                        </td>
                        <td>{review.rating} / 5</td>
                        <td>{formatAsOf(review.createdAt)}</td>
                        <td>
                          <button
                            type="button"
                            className="gm-row-link"
                            aria-label={`Xem chi tiết đánh giá ${review.id}`}
                            onClick={() => void openDetail(review.id)}
                          >
                            Xem <Icon name="next" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    <PuzzlerBlanks
                      columns={4}
                      count={(limit ?? 5) - (list?.items.length ?? 0)}
                      loading={loading && !list}
                    />
                  </tbody>
                </table>
              </div>
              <PuzzlerPagination
                page={list?.page ?? filter.page}
                totalPages={list?.totalPages ?? 1}
                busy={loading || !list}
                label="Phân trang đánh giá"
                onPage={(page) => setFilter({ ...shownFilter.current, page })}
              />
            </div>
          )}
        </section>
      </div>
      {/* Cửa sổ chi tiết nổi giữa màn hình; bấm nền tối, nút "Đóng" hoặc phím Esc để đóng.
        Đang tải, lỗi và nội dung chi tiết đều hiện trong cùng cửa sổ này. */}
      {detailOpen && (
        <div className="modal-backdrop" onClick={closeDetail}>
          <section
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="review-detail-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <h3 id="review-detail-title">Chi tiết đánh giá</h3>
              <button type="button" className="close-x" onClick={closeDetail}>
                <Icon name="close" label="Đóng" />
              </button>
            </div>
            {detailLoading && <p>Đang tải chi tiết đánh giá...</p>}
            {detailError && (
              <div role="alert">
                <p>{detailError.text}</p>
                {detailError.retryReviewId && (
                  <button type="button" onClick={retryDetail}>
                    <Icon name="retry" label="Thử lại" />
                  </button>
                )}
              </div>
            )}
            {detail && <ReviewDetailView review={detail} />}
          </section>
        </div>
      )}
    </>
  );
}

// US-31-TC12: chi tiết một đánh giá – mã buổi và giờ buổi lấy từ API đích (đã kiểm owner). Chỉ hiển thị, không có nút ghi.
// Vùng có tên "Chi tiết đánh giá" (dùng chung tiêu đề của cửa sổ) để trình đọc màn hình và test tìm được.
function ReviewDetailView({ review }: { review: TrainerReview }) {
  return (
    <section aria-labelledby="review-detail-title" className="review-detail">
      <div className="review-card-head">
        <strong>{review.memberDisplayName}</strong>
        <span>Điểm: {review.rating}/5</span>
      </div>
      {review.comment && <p className="review-comment">{review.comment}</p>}
      <div className="review-detail-list review-muted">
        <p>Gửi lúc {formatAsOf(review.createdAt)}</p>
        <p>Buổi tập: {sessionTime(review)}</p>
        <p>Mã buổi: {review.booking.id}</p>
      </div>
    </section>
  );
}
