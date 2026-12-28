// Tầng giao diện – trang (US-30 bước 3): trang /trainer/trainees – PT tìm học viên của mình, xem lịch với mình và gói liên quan.
// Chỉ hiển thị số liệu server trả (quota, đã dùng, giữ chỗ, còn lại); không có nút hoàn tất buổi hay nhận xét (thuộc S07).
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from "../../components/Puzzler";
import { SearchField } from "../../components/SearchField";
import { useViewportList } from "../../components/useViewportList";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { ApiError, apiClient } from '../../api/client';
import { formatAsOf, formatDate, formatRange, STATUS_LABELS } from '../pt-bookings/pt-booking-format';
import { traineesApi, type MembershipStoredStatus, type TraineeBooking, type TraineeDetail, type TraineeListPage, type TraineeMembershipPage } from './trainees.api';
import { addDays, mondayOf } from '../shifts/shift-time';
import { Icon } from '../../components/Icon';

// US-30 mục 2 (UI): gói cũ và gói hiện tại có nhãn trạng thái riêng.
const MEMBERSHIP_STATUS_LABELS: Record<MembershipStoredStatus, string> = {
  ACTIVE: "Đang hiệu lực",
  SUPERSEDED: "Đã được thay thế",
  CANCELLED: "Đã hủy",
};

// Các trang của PT đều ghi "Đã hoàn tất" (giống trang Buổi dạy); trang hội viên và nhân viên vẫn dùng STATUS_LABELS gốc.
const BOOKING_LABELS = { ...STATUS_LABELS, COMPLETED: "Đã hoàn tất" };

// "2026-10-01" → "01/10/2026" (ngày gói là ngày VN, không cần đổi múi giờ).
const formatDay = (day: string) => day.split("-").reverse().join("/");
// Mã thật có dạng "HV-" + 24 ký tự, quá dài cho bảng: chỉ hiện 6 ký tự cuối (gõ 6 ký tự này vào ô tìm vẫn ra). Mã ngắn thì giữ nguyên.
const shortCode = (code: string) =>
  code.length > 12 ? `HV-…${code.slice(-6)}` : code;
const errorMessage = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.message ? error.message : fallback;

// Điều kiện tải danh sách: đổi object này (kể cả cùng giá trị) là tải lại.
type ListParams = { q: string; page: number };
// Ba phần chi tiết của một học viên, tải cùng lúc.
type DetailData = {
  detail: TraineeDetail;
  bookings: TraineeBooking[];
  memberships: TraineeMembershipPage;
};
// Lỗi tải chi tiết: retryMemberId có khi lỗi tạm thời (mạng/503) để "Thử lại" đúng học viên đó; 404 thì không có.
type DetailError = { text: string; retryMemberId?: string } | null;

// Vỏ ngoài: dựng nội dung theo tài khoản đang đăng nhập.
export function TraineesPage() {
  // US-30-TC12: đổi account/đăng xuất → key đổi → React bỏ toàn bộ state của account cũ (danh sách, chi tiết) và dựng lại từ đầu.
  const auth = useSyncExternalStore(apiClient.subscribe, apiClient.getSnapshot);
  const accountId = auth.status === "authenticated" ? auth.user?.id : undefined;
  return (
    <section className="auth-card trainees">
      <h2 className="sr-only">Học viên của tôi</h2>
      {accountId ? (
        <TraineesContent key={accountId} />
      ) : (
        <p>Vui lòng đăng nhập để xem học viên.</p>
      )}
    </section>
  );
}

// Nội dung trang học viên của PT: tìm kiếm, danh sách và chi tiết.
function TraineesContent() {
  const [searchText, setSearchText] = useState("");
  const [params, setParams] = useState<ListParams>({ q: "", page: 1 });
  const { listRef, limit, ready } = useViewportList(
    () =>
      setParams((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      ),
    { rowHeight: 42, headerHeight: 39 },
  );
  const [list, setList] = useState<TraineeListPage | null>(null);
  const [listError, setListError] = useState("");
  useEffect(() => {
    const timer = setTimeout(
      () =>
        setParams((current) =>
          current.q === searchText ? current : { q: searchText, page: 1 },
        ),
      280,
    );
    return () => clearTimeout(timer);
  }, [searchText]);

  const [detail, setDetail] = useState<DetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<DetailError>(null);
  // Học viên đang mở chi tiết.
  const [openMemberId, setOpenMemberId] = useState<string | null>(null);
  // Kết quả tải cũ về muộn (đã tìm/mở học viên khác) thì bỏ qua.
  const latestList = useRef(0);
  const latestDetail = useRef(0);

  // US-30-TC12: GET /me/trainees theo từ khóa và trang đang chọn.
  useEffect(() => {
    if (!ready) return;
    const loadNumber = ++latestList.current;
    setList(null);
    setListError("");
    traineesApi.list(params.q, params.page, limit).then(
      (page) => {
        if (loadNumber === latestList.current) setList(page);
      },
      // Lỗi mạng/503 hiện như lỗi kèm "Thử lại", KHÔNG hiện như danh sách trống.
      (error) => {
        if (loadNumber === latestList.current)
          setListError(
            errorMessage(error, "Không tải được danh sách học viên."),
          );
      },
    );
  }, [params, ready, limit]);

  // Tìm luôn quay về trang 1. q gửi nguyên văn, server tự trim và tìm literal.
  function search(event: FormEvent) {
    event.preventDefault();
    setParams((current) =>
      current.q === searchText && current.page === 1
        ? current
        : { q: searchText, page: 1 },
    );
  }

  // US-30-TC09: mỗi lần mở chi tiết đều hỏi lại server; quan hệ hết thì server trả 404, không dựa vào dữ liệu cũ.
  async function openDetail(memberId: string) {
    const loadNumber = ++latestDetail.current;
    setOpenMemberId(memberId);
    // Xóa ngay chi tiết của học viên trước để không hiện nhầm lịch/gói.
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const [profile, bookings, memberships] = await Promise.all([
        traineesApi.detail(memberId),
        traineesApi.bookings(memberId),
        traineesApi.memberships(memberId),
      ]);
      if (loadNumber === latestDetail.current)
        setDetail({ detail: profile, bookings: bookings.items, memberships });
    } catch (error) {
      if (loadNumber !== latestDetail.current) return;
      if (error instanceof ApiError && error.status === 404) {
        // US-30-TC09: quan hệ đã hết → báo không tìm thấy, thử lại cũng không ra nên không có nút "Thử lại".
        setDetailError({
          text: "Không tìm thấy học viên hoặc bạn không còn buổi tập với học viên này.",
        });
      } else {
        // US-30-TC12: lỗi mạng/503 là lỗi tạm thời → nhớ học viên đang mở để "Thử lại" gọi lại đúng người đó.
        setDetailError({
          text: errorMessage(error, "Không tải được chi tiết học viên."),
          retryMemberId: memberId,
        });
      }
    } finally {
      if (loadNumber === latestDetail.current) setDetailLoading(false);
    }
  }

  // US-30-TC12: "Thử lại" ở phần chi tiết tải lại đúng học viên vừa lỗi.
  function retryDetail() {
    if (detailError?.retryMemberId) void openDetail(detailError.retryMemberId);
  }

  // Đóng phần chi tiết; tăng số lần tải để kết quả đang tải về muộn bị bỏ qua.
  function closeDetail() {
    latestDetail.current++;
    setOpenMemberId(null);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(false);
  }

  const selected = list?.items.find((item) => item.memberId === openMemberId);

  return (
    <>
      <form onSubmit={search} className="jk-screen-bar jk-trainees-search">
        <SearchField
          hideLabel
          id="trainee-search"
          label="Tìm học viên"
          placeholder="Tìm theo mã hoặc tên học viên"
          value={searchText}
          maxLength={120}
          onChange={(event) => setSearchText(event.target.value)}
        />
      </form>

      <section aria-labelledby="trainee-list-title">
        <h3 id="trainee-list-title" className="sr-only">
          Danh sách học viên
        </h3>
        {listError && (
          <div role="alert">
            <p>{listError}</p>
            <button type="button" onClick={() => setParams({ ...params })}>
              <Icon name="retry" label="Thử lại" />
            </button>
          </div>
        )}
        {!list && !listError && (
          <p className="sr-only" role="status">
            Đang tải danh sách học viên...
          </p>
        )}
        {!listError && (
          <div ref={listRef}>
            <div
              className="puzzler-shell"
              aria-busy={(!list && !listError) || undefined}
            >
              <div className="puzzler-scroll">
                {/* US-30-TC04: account PT chưa có hồ sơ PT là trạng thái bình thường, không phải lỗi. */}
                {list && !list.profileLinked && (
                  <PuzzlerEmpty>
                    <p>
                      Tài khoản của bạn chưa được liên kết hồ sơ PT nên chưa có
                      học viên.
                    </p>
                  </PuzzlerEmpty>
                )}
                {list && list.profileLinked && list.items.length === 0 && (
                  <PuzzlerEmpty>
                    <p>Danh sách học viên trống</p>
                  </PuzzlerEmpty>
                )}
                <table className="puzzler-table">
                  <PuzzlerColGroup
                    widths={["20%", "14%", "21%", "20%", "15%", "10%"]}
                  />
                  <thead>
                    <tr>
                      <th scope="col">Họ tên</th>
                      <th scope="col">Mã hội viên</th>
                      <th scope="col">Buổi tới</th>
                      <th scope="col">Hoàn tất gần nhất</th>
                      <th scope="col">Buổi với tôi</th>
                      <th scope="col">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list?.items.map((item) => (
                      <tr key={item.memberId} aria-label={item.fullName}>
                        <td className="jk-wrap-cell">
                          <strong>{item.fullName}</strong>
                        </td>
                        <td title={item.memberCode}>
                          {shortCode(item.memberCode)}
                        </td>
                        <td>
                          {item.nextBookingAt
                            ? formatAsOf(item.nextBookingAt)
                            : "Chưa có buổi sắp tới"}
                        </td>
                        <td>
                          {item.lastCompletedAt
                            ? formatAsOf(item.lastCompletedAt)
                            : "—"}
                        </td>
                        <td>{item.relatedBookingCount}</td>
                        <td>
                          <button
                            type="button"
                            className="gm-row-link"
                            aria-label={`Xem chi tiết ${item.fullName}`}
                            aria-haspopup="dialog"
                            onClick={() => void openDetail(item.memberId)}
                          >
                            Xem <Icon name="next" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    <PuzzlerBlanks
                      columns={6}
                      count={(limit ?? 5) - (list?.items.length ?? 0)}
                      loading={!list && !listError}
                    />
                  </tbody>
                </table>
              </div>
              <PuzzlerPagination
                page={list?.page ?? params.page}
                totalPages={list?.totalPages ?? 1}
                busy={!list}
                label="Phân trang học viên"
                onPage={(page) =>
                  setParams((current) => ({ ...current, page }))
                }
              />
            </div>
          </div>
        )}
      </section>
      {openMemberId && (
        <WorkspaceDialog
          title={
            selected
              ? `${selected.fullName} · ${shortCode(selected.memberCode)}`
              : "Chi tiết học viên"
          }
          onClose={closeDetail}
        >
          {detailLoading && <p>Đang tải chi tiết học viên...</p>}
          {detailError && (
            <div role="alert">
              <p>{detailError.text}</p>
              {detailError.retryMemberId && (
                <button type="button" onClick={retryDetail}>
                  <Icon name="retry" label="Thử lại" />
                </button>
              )}
            </div>
          )}
          {detail && <TraineeDetailView data={detail} />}
        </WorkspaceDialog>
      )}
    </>
  );
}

// Chi tiết một học viên: hồ sơ tối thiểu, lịch với chính PT và gói liên quan. Chỉ hiển thị, không có nút ghi.
function TraineeDetailView({ data }: { data: DetailData }) {
  // range = null là tuần hiện tại (đã tải sẵn); có range là đang xem buổi cũ.
  const [range, setRange] = useState<{
    fromDate: string;
    toDate: string;
  } | null>(null);
  const [oldBookings, setOldBookings] = useState<TraineeBooking[]>([]);
  const [loadingOld, setLoadingOld] = useState(false);
  const [oldError, setOldError] = useState("");
  const bookings = range ? oldBookings : data.bookings;

  // Mỗi lần bấm lùi thêm 31 ngày, vì server chỉ cho xem tối đa 31 ngày một lần. Lỗi thì giữ nguyên khoảng đang xem.
  async function showOlder() {
    const toDate = addDays(range ? range.fromDate : mondayOf(new Date()), -1);
    const older = { fromDate: addDays(toDate, -30), toDate };
    setLoadingOld(true);
    setOldError("");
    try {
      const page = await traineesApi.bookings(data.detail.memberId, older);
      setOldBookings(page.items);
      setRange(older);
    } catch (error) {
      setOldError(errorMessage(error, "Không tải được buổi cũ hơn."));
    } finally {
      setLoadingOld(false);
    }
  }

  return (
    <section aria-labelledby="trainee-detail-title" className="trainee-detail">
      {/* Dòng đầu: tiêu đề nhỏ, tên và mã học viên trên cùng một hàng. */}
      <div className="trainee-detail-head">
        <h3 id="trainee-detail-title">Chi tiết học viên</h3>
        <strong>{data.detail.fullName}</strong>
        <span className="trainee-muted">{data.detail.memberCode}</span>
      </div>

      {/* Hai cột: lịch tuần này bên trái, gói liên quan bên phải (màn hình hẹp thì xếp dọc). */}
      <div className="trainee-detail-columns">
        <section aria-labelledby="trainee-schedule-title">
          <div className="trainee-col-head">
            <h4 id="trainee-schedule-title">Lịch với tôi</h4>
            <span className="trainee-muted">
              {range
                ? `${formatDay(range.fromDate)} – ${formatDay(range.toDate)}`
                : "Tuần hiện tại."}
            </span>
          </div>
          {bookings.length === 0 && (
            <p className="trainee-muted">
              {range
                ? "Không có buổi nào trong khoảng ngày này."
                : "Không có buổi nào trong tuần này."}
            </p>
          )}
          {/* Mỗi buổi một dòng: giờ (giờ Việt Nam, vd "09:00–10:00 25/11/2026"), nơi tập, nhãn trạng thái. */}
          {bookings.map((booking) => (
            <article key={booking.id} className="trainee-line">
              <span>
                {formatRange(booking.startAt, booking.endAt)}{" "}
                {formatDate(booking.startAt)}
              </span>
              <span className="trainee-muted">{booking.location}</span>
              <span className="trainee-badge">
                {BOOKING_LABELS[booking.status]}
              </span>
            </article>
          ))}
          {oldError && (
            <p role="alert" className="form-error">
              {oldError}
            </p>
          )}
          <div className="user-actions">
            <button
              type="button"
              className="secondary"
              disabled={loadingOld}
              onClick={() => void showOlder()}
            >
              {loadingOld ? "Đang tải…" : "Xem buổi cũ hơn"}
            </button>
            {range && (
              <button
                type="button"
                className="secondary"
                disabled={loadingOld}
                onClick={() => setRange(null)}
              >
                Về tuần này
              </button>
            )}
          </div>
        </section>

        <section aria-labelledby="trainee-packs-title">
          <div className="trainee-col-head">
            <h4 id="trainee-packs-title">Gói liên quan</h4>
            <span className="trainee-muted">
              Cập nhật lúc {formatAsOf(data.memberships.asOf)}
            </span>
          </div>
          {data.memberships.items.length === 0 && (
            <p className="trainee-muted">Không có gói liên quan.</p>
          )}
          {data.memberships.items.length > 0 && (
            <p className="trainee-muted">
              Số buổi của cả gói, gồm cả buổi với PT khác.
            </p>
          )}
          {/* US-30-TC10: mỗi gói một thẻ theo thứ tự server trả, số liệu riêng từng gói, không cộng gói cũ vào gói mới. */}
          {/* Mỗi gói 2 dòng: tên gói + thời hạn + nhãn trạng thái; rồi các con số buổi. */}
          {data.memberships.items.map((pack) => (
            <article key={pack.id} className="trainee-pack">
              <div className="trainee-line">
                <span>
                  Gói {pack.kind ?? ""} · {formatDay(pack.startDate)} –{" "}
                  {formatDay(pack.endDate)}
                </span>
                <span className="trainee-badge">
                  {MEMBERSHIP_STATUS_LABELS[pack.storedStatus]}
                </span>
              </div>
              <p className="trainee-muted">
                Tổng: {pack.quota} · Đã dùng: {pack.sessionsUsed} · Đang giữ
                chỗ: {pack.reserved} · Còn lại: {pack.available}
              </p>
              {pack.quotaInvalid && (
                <p className="trainee-warning">
                  Số liệu buổi của gói này bất thường, cần nhân viên kiểm tra
                  lại.
                </p>
              )}
            </article>
          ))}
        </section>
      </div>
    </section>
  );
}
