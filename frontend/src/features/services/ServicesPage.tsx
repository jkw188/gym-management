// Tầng giao diện – trang (US-13 bước 2): /services – Guest/Member xem gói GYM/PT đang bán, lọc loại/giá, tìm kiếm, xem chi tiết.
// Trang này không gửi request ghi nào. Nút "Đăng ký" trong chi tiết chuyển sang trang đăng ký gói online của hội viên
// (/member/service-registrations?plan=<id>); Guest chưa đăng nhập sẽ được đưa tới trang đăng nhập trước.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useViewportList } from '../../components/useViewportList';
import { ApiError } from '../../api/client';
import { FilterBar } from '../../components/FilterBar';
import { Icon } from '../../components/Icon';
import { PuzzlerPagination } from '../../components/Puzzler';
import { SearchField } from '../../components/SearchField';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { formatVnd } from '../../utils/money';
import { comparePlans } from './plan-order';
import { servicesApi, type PublicPlan } from './services.api';
import { PlanImage } from './PlanImage';

// US-13-TC06: lỗi 400 để câu chung "Dữ liệu không hợp lệ" ở message, lý do cụ thể nằm trong details
// (vd "minPrice không được lớn hơn maxPrice") – có details thì hiện details.
function errorText(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  if (error.details && error.details.length > 0)
    return error.details.map((detail) => detail.message).join(". ");
  return error.message;
}

// US-13-TC11: chỉ lỗi mạng (không có status) và lỗi server 5xx (vd 503) mới nên "Thử lại".
// Lỗi 4xx là dữ liệu gửi lên sai, gửi lại y nguyên vẫn sai.
function canRetry(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return error.status === undefined || error.status >= 500;
}

// Ô giá chỉ giữ chữ số, để luôn gửi chuỗi số nguyên VND (EN-02).
const digitsOnly = (text: string) => text.replace(/\D/g, "");

// US-13-F05: gói PT hiện số buổi; gói GYM có quota 0 thì KHÔNG hiện "0 buổi tập".
const sessionsText = (plan: PublicPlan) =>
  plan.kind === "PT" ? `${plan.sessionsQuota} buổi tập` : "";

// Backend xếp gói theo tên ("12 tháng" đứng trước "3 tháng"), nên trang tải hết gói (tối đa 100) rồi tự xếp và chia trang.
const MAX_PLANS = 100;
const DEFAULT_PAGE_SIZE = 20;

// Trang gói dịch vụ công khai: danh sách, bộ lọc và chi tiết gói.
export function ServicesPage() {
  // Giá trị đang gõ trong các ô lọc.
  const [kind, setKind] = useState("");
  const [searchText, setSearchText] = useState("");
  const [minText, setMinText] = useState("");
  const [maxText, setMaxText] = useState("");
  // Giá trị đã "chốt" sau 300ms ngừng gõ – chỉ các giá trị này mới được gửi lên server.
  const [q, setQ] = useState("");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [page, setPage] = useState(1);
  // Tăng số này để tải lại danh sách với đúng bộ lọc hiện tại (nút "Thử lại", detail 404).
  const { listRef, limit } = useViewportList(() => setPage(1), {
    rowHeight: 244,
    grid: { minWidth: 205, gap: 12 },
  });
  const [reloadCount, setReloadCount] = useState(0);

  const [data, setData] = useState<PublicPlan[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  // Lỗi hiện tại có nên cho bấm "Thử lại" không.
  const [listRetry, setListRetry] = useState(false);
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<PublicPlan | null>(null);
  // Đang chờ GET chi tiết: hiện "Đang tải chi tiết..." để người dùng biết đã bấm.
  const [detailLoading, setDetailLoading] = useState(false);

  // Số lượt mở chi tiết: tăng mỗi lần mở/đóng/đổi bộ lọc để bỏ kết quả chi tiết về muộn.
  const detailRound = useRef(0);
  // Nút "Xem chi tiết" của từng gói, để trả focus về đúng nút khi đóng chi tiết (US-13-TC12).
  const detailButtons = useRef(new Map<string, HTMLButtonElement>());
  const detailHeading = useRef<HTMLHeadingElement>(null);

  // Bộ lọc nháp trong popup Bộ lọc.
  const [draftKind, setDraftKind] = useState("");
  const [draftMin, setDraftMin] = useState("");
  const [draftMax, setDraftMax] = useState("");

  // US-13-TC12: debounce 300ms – gõ nhanh "Gym" chỉ gửi một request q=Gym.
  useEffect(() => {
    const timer = setTimeout(() => {
      const nextQ = searchText.trim();
      if (nextQ === q) return;
      startNewFilter();
      setQ(nextQ);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchText, q]);

  // Tải danh sách mỗi khi bộ lọc đã chốt đổi hoặc bấm tải lại; đổi trang thì không tải lại.
  useEffect(() => {
    // US-13-TC12: ignore = true khi bộ lọc đã đổi tiếp, để response cũ về muộn không ghi đè kết quả mới.
    let ignore = false;
    setLoading(true);
    setListError("");
    // US-13-TC11: đang tải hoặc lỗi thì không hiện danh sách cũ như thể vẫn đúng.
    setData(null);
    servicesApi
      .list({ kind, q, minPrice, maxPrice, page: 1, limit: MAX_PLANS })
      .then((result) => {
        if (!ignore) setData([...result.items].sort(comparePlans));
      })
      .catch((error) => {
        if (ignore) return;
        setListError(errorText(error, "Không tải được danh mục dịch vụ."));
        setListRetry(canRetry(error));
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [kind, q, minPrice, maxPrice, reloadCount]);

  // Mở chi tiết thì đưa focus vào tiêu đề vùng chi tiết (US-13-TC12).
  useEffect(() => {
    if (selected) detailHeading.current?.focus();
  }, [selected]);

  // Đóng chi tiết đang mở hoặc đang tải; tăng số lượt để kết quả chi tiết về sau bị bỏ.
  function stopDetail() {
    detailRound.current += 1;
    setSelected(null);
    setDetailLoading(false);
  }

  // US-13-TC07: đổi bộ lọc thì về trang 1, đóng chi tiết và xóa thông báo cũ.
  function startNewFilter() {
    stopDetail();
    setPage(1);
    setNotice("");
  }

  function changeKind(value: string) {
    startNewFilter();
    setKind(value);
  }

  function changePage(nextPage: number) {
    stopDetail();
    setPage(nextPage);
  }

  // US-13-TC09: "Xem chi tiết" luôn hỏi lại server, không dùng bản trong danh sách hay bản đã xem trước.
  async function openDetail(id: string) {
    // Không giữ chi tiết gói cũ trong lúc chờ gói mới.
    stopDetail();
    const round = detailRound.current;
    setNotice("");
    setDetailLoading(true);
    try {
      const plan = await servicesApi.detail(id);
      if (round !== detailRound.current) return;
      setSelected(plan);
    } catch (error) {
      if (round !== detailRound.current) return;
      // US-13-TC09: gói vừa ngừng bán → báo, đóng chi tiết và tải lại danh mục.
      if (error instanceof ApiError && error.code === "PLAN_NOT_FOUND") {
        setNotice("Dịch vụ này không còn khả dụng. Danh mục đã được tải lại.");
        setReloadCount((count) => count + 1);
      } else {
        setNotice(errorText(error, "Không tải được chi tiết dịch vụ."));
      }
    } finally {
      // Chỉ tắt "Đang tải chi tiết..." nếu đây vẫn là lượt mới nhất.
      if (round === detailRound.current) setDetailLoading(false);
    }
  }

  // US-13-TC12: đóng chi tiết thì focus về nút "Xem chi tiết" của gói vừa xem.
  function closeDetail() {
    const planId = selected?.id;
    stopDetail();
    if (planId) detailButtons.current.get(planId)?.focus();
  }

  // Chia trang ngay trên danh sách đã xếp. limit là số gói vừa khung nhìn (undefined ở trang công khai).
  const pageSize = limit ?? DEFAULT_PAGE_SIZE;
  const totalPages = Math.ceil((data?.length ?? 0) / pageSize);
  // Tải lại mà số gói ít đi thì không đứng ở trang không còn tồn tại.
  const currentPage = Math.min(page, Math.max(1, totalPages));
  const visiblePlans =
    data?.slice((currentPage - 1) * pageSize, currentPage * pageSize) ?? [];

  return (
    <section className="auth-card classes-page jk-catalog-page">
      <h1>Gói dịch vụ</h1>
      <p>Chọn gói phù hợp với mục tiêu tập luyện của bạn.</p>

      {notice && (
        <p className="form-error" role="alert">
          {notice}
        </p>
      )}

      <div className="gm-desk-list">
        <FilterBar
          title="Bộ lọc gói dịch vụ"
          onOpen={() => {
            setDraftKind(kind);
            setDraftMin(minText);
            setDraftMax(maxText);
          }}
          onSubmit={(event, fromDialog) => {
            event.preventDefault();
            startNewFilter();
            setQ(searchText.trim());
            if (fromDialog) {
              setKind(draftKind);
              setMinText(draftMin);
              setMaxText(draftMax);
              setMinPrice(draftMin);
              setMaxPrice(draftMax);
            }
          }}
          search={
            <SearchField
              label="Tìm dịch vụ"
              placeholder="Nhập tên gói tập"
              maxLength={120}
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
            />
          }
        >
          <label className="jk-filter-wide">
            Loại gói
            <select
              value={draftKind}
              onChange={(event) => setDraftKind(event.target.value)}
            >
              <option value="">Tất cả</option>
              <option value="GYM">Gym</option>
              <option value="PT">PT</option>
            </select>
          </label>
          <label>
            Giá từ (VND)
            <input
              inputMode="numeric"
              maxLength={12}
              placeholder="0"
              value={draftMin}
              onChange={(event) => setDraftMin(digitsOnly(event.target.value))}
            />
          </label>
          <label>
            Giá đến (VND)
            <input
              inputMode="numeric"
              maxLength={12}
              placeholder="Không giới hạn"
              value={draftMax}
              onChange={(event) => setDraftMax(digitsOnly(event.target.value))}
            />
          </label>
        </FilterBar>

        <div className="gm-viewport-list" ref={listRef}>
          {loading && <p>Đang tải danh mục...</p>}
          {listError && (
            <div className="form-error" role="alert">
              <p>{listError}</p>
              {listRetry && (
                <button
                  type="button"
                  onClick={() => setReloadCount((count) => count + 1)}
                >
                  <Icon name="retry" label="Thử lại" />
                </button>
              )}
            </div>
          )}

          {data && data.length === 0 && <p>Không tìm thấy dịch vụ phù hợp.</p>}

          {visiblePlans.length > 0 && (
            <ul aria-label="Danh sách dịch vụ" className="jk-catalog-grid">
              {visiblePlans.map((plan) => (
                <li
                  data-list-row
                  key={plan.id}
                  className="jk-program jk-catalog-plan"
                >
                  <PlanImage kind={plan.kind} />
                  <h3>{plan.name}</h3>
                  <p>
                    {plan.durationDays} ngày
                    {plan.kind === "PT" && <> · {sessionsText(plan)}</>}
                  </p>
                  <strong>{formatVnd(plan.price)}</strong>
                  <div>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => openDetail(plan.id)}
                      ref={(node) => {
                        if (node) detailButtons.current.set(plan.id, node);
                        else detailButtons.current.delete(plan.id);
                      }}
                    >
                      Xem chi tiết
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {totalPages > 1 && (
            <PuzzlerPagination
              page={currentPage}
              totalPages={totalPages}
              label="Phân trang dịch vụ"
              onPage={changePage}
            />
          )}
        </div>
      </div>

      {detailLoading && (
        <p className="sr-only" role="status">
          Đang tải chi tiết...
        </p>
      )}

      {selected && (
        <WorkspaceDialog wide title={selected.name} onClose={closeDetail}>
          <div className="gm-dialog-split">
            <div className="gm-dialog-col" style={{ maxWidth: 260 }}>
              <PlanImage kind={selected.kind} />
            </div>
            <div className="gm-dialog-col">
              <h3 ref={detailHeading} tabIndex={-1} className="sr-only">
                {selected.name}
              </h3>
              <dl className="gm-facts">
                <div>
                  <dt>Giá</dt>
                  <dd>{formatVnd(selected.price)}</dd>
                </div>
                <div>
                  <dt>Thời hạn</dt>
                  <dd>{selected.durationDays} ngày</dd>
                </div>
                {selected.kind === "PT" && (
                  <div>
                    <dt>Số buổi</dt>
                    <dd>{sessionsText(selected)}</dd>
                  </div>
                )}
                <div className="gm-facts-wide">
                  <dt>Quyền lợi</dt>
                  <dd
                    className="plan-benefits"
                    style={{ fontWeight: 500, whiteSpace: "pre-wrap" }}
                  >
                    {selected.benefits}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
          <div className="jk-dialog-actions">
            {/* Đăng ký online: mở trang đăng ký gói và chọn sẵn gói đang xem. */}
            <Link
              className="gm-primary"
              to={`/member/service-registrations?plan=${selected.id}`}
            >
              Đăng ký
            </Link>
            <button type="button" className="secondary" onClick={closeDetail}>
              Đóng
            </button>
          </div>
        </WorkspaceDialog>
      )}
    </section>
  );
}
