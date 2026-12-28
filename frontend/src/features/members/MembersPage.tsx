// Tầng giao diện – trang: danh sách và tìm kiếm hội viên.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { membersApi, type MemberListItem, type MemberPage, type MembershipState } from './members.api';
import { EntitlementChips, MemberReadTime, membershipStateNames } from './MemberEntitlements';
import { NewMemberPage } from "./NewMemberPage";
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from "../../components/Puzzler";
import { Icon } from '../../components/Icon';
import { localPhone } from '../../utils/phone';

// Trang danh sách hội viên, có tìm kiếm, lọc và hộp tạo mới.
export function MembersPage() {
  const { pathname, search, key, state } = useLocation();
  const dialog = useRef<HTMLDialogElement>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const [createOpen, setCreateOpen] = useState(Boolean(state?.createMember));
  useLayoutEffect(() => {
    if (!createOpen || !dialog.current || dialog.current.open) return;
    if (typeof dialog.current.showModal === "function")
      dialog.current.showModal();
    else dialog.current.open = true;
  }, [createOpen]);
  const base = pathname.toLowerCase().startsWith("/admin")
    ? "/admin/members"
    : "/staff/members";
  const [params, setParams] = useSearchParams();
  const nextParams = useRef(params);
  const q = (params.get("q") ?? "").slice(0, 120);
  // Ô tìm giữ chữ đang gõ trong state riêng. Nếu lấy thẳng từ URL thì gõ nhanh hoặc dán sẽ rơi ký tự, vì URL cập nhật chậm hơn.
  const [searchText, setSearchText] = useState(q);
  const navigationType = useNavigationType();
  const kindParam = params.get("kind");
  const kind = kindParam === "GYM" || kindParam === "PT" ? kindParam : "";
  const stateParam = params.get("membershipState");
  const membershipState =
    stateParam && Object.hasOwn(membershipStateNames, stateParam)
      ? (stateParam as MembershipState)
      : "";
  const pageParam = Number(params.get("page"));
  const page = Number.isSafeInteger(pageParam) && pageParam > 0 ? pageParam : 1;
  const listViewport = useRef<HTMLDivElement>(null);
  const measuredLimit = useRef<number | null>(null);
  const [limit, setLimit] = useState<number | null>(null);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<MemberPage<MemberListItem> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const round = useRef(0);

  useLayoutEffect(() => {
    nextParams.current = params;
  }, [params, key]);
  // Trang này tự ghi URL bằng REPLACE. Kiểu khác (bấm menu, nút Quay lại của trình duyệt) thì lấy lại từ khóa từ URL.
  useEffect(() => {
    if (navigationType !== "REPLACE") setSearchText(q);
  }, [key, navigationType, q]);
  // Invalidate ngay khi nhập, kể cả trong khoảng debounce, không chờ request mới được gửi.
  const change = useCallback((update: () => void) => {
    round.current += 1;
    setData(null);
    setError("");
    setLoading(true);
    update();
  }, []);

  useLayoutEffect(() => {
    const viewport = listViewport.current;
    if (!viewport) return;

    const measure = () => {
      const styles = getComputedStyle(viewport);
      const rowHeight = parseFloat(
        styles.getPropertyValue("--gm-member-row-height"),
      );
      const headerHeight =
        parseFloat(styles.getPropertyValue("--gm-member-header-height")) || 0;
      const availableHeight =
        viewport.getBoundingClientRect().height - headerHeight;
      const fittingRows =
        rowHeight > 0 ? Math.floor(availableHeight / rowHeight) : 1;
      const nextLimit = Math.min(100, Math.max(1, fittingRows));
      if (measuredLimit.current === nextLimit) return;

      const previousLimit = measuredLimit.current;
      measuredLimit.current = nextLimit;
      change(() => {
        setLimit(nextLimit);
        if (previousLimit === null || !nextParams.current.has("page")) return;
        const next = new URLSearchParams(nextParams.current);
        next.delete("page");
        nextParams.current = next;
        setParams(next, { replace: true });
      });
    };

    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [change, setParams]);

  function applyParams(next: URLSearchParams) {
    // Gộp các thay đổi trước khi React Router render URL mới.
    nextParams.current = next;
    change(() => setParams(next, { replace: true }));
  }
  function setFilter(name: "q" | "kind" | "membershipState", value: string) {
    const next = new URLSearchParams(nextParams.current);
    if (value) next.set(name, value);
    else next.delete(name);
    next.delete("page");
    applyParams(next);
  }
  function setPage(nextPage: number) {
    const next = new URLSearchParams(nextParams.current);
    if (nextPage > 1) next.set("page", String(nextPage));
    else next.delete("page");
    applyParams(next);
  }
  const hasFilters = !!(q || kind || membershipState);
  useEffect(() => {
    if (limit === null) return;
    const current = ++round.current;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setData(null);
    const timer = setTimeout(() => {
      membersApi
        .list({ q, kind, membershipState, page, limit }, controller.signal)
        .then((result) => {
          if (round.current === current && !controller.signal.aborted)
            setData(result);
        })
        .catch((cause) => {
          if (round.current === current && !controller.signal.aborted)
            setError(
              cause instanceof ApiError
                ? cause.message
                : "Không tải được hội viên.",
            );
        })
        .finally(() => {
          if (round.current === current && !controller.signal.aborted)
            setLoading(false);
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, kind, membershipState, page, limit, reload, key]);

  return (
    <section className="gm-members">
      <h1 className="sr-only">Tra cứu hội viên</h1>
      <div className="gm-member-metrics" aria-live="polite">
        <div className="gm-member-total gm-panel">
          <span className="gm-icon-tile">
            <Icon name="users" />
          </span>
          <span>
            Tổng hồ sơ<strong>{data?.total ?? "—"}</strong>
          </span>
        </div>
        <div className="gm-member-total gm-panel">
          <span className="gm-icon-tile">
            <Icon name="weights" />
          </span>
          <span>
            Có gói hiệu lực<strong>{data?.activeTotal ?? "—"}</strong>
          </span>
        </div>
        <div className="gm-member-total gm-panel">
          <span className="gm-icon-tile">
            <Icon name="user" />
          </span>
          <span>
            Đã liên kết tài khoản<strong>{data?.linkedTotal ?? "—"}</strong>
          </span>
        </div>
      </div>
      <section
        className="gm-panel gm-member-results"
        aria-label="Kết quả tra cứu hội viên"
      >
        <div className="gm-filters" role="search" aria-label="Bộ lọc hội viên">
          <div className="gm-member-search">
            <label htmlFor="member-search">Tìm hội viên</label>
            <div>
              <Icon name="search" />
              <input
                id="member-search"
                aria-label="Mã, tên hoặc số điện thoại"
                value={searchText}
                maxLength={120}
                placeholder="Mã, tên hoặc số điện thoại"
                onChange={(event) => {
                  setSearchText(event.target.value);
                  setFilter("q", event.target.value);
                }}
              />
            </div>
          </div>
          <div>
            <label htmlFor="member-kind">Loại dịch vụ</label>
            <select
              id="member-kind"
              value={kind}
              onChange={(event) => setFilter("kind", event.target.value)}
            >
              <option value="">Tất cả loại</option>
              <option value="GYM">GYM</option>
              <option value="PT">PT</option>
            </select>
          </div>
          <div>
            <label htmlFor="member-state">Trạng thái gói</label>
            <select
              id="member-state"
              value={membershipState}
              onChange={(event) =>
                setFilter("membershipState", event.target.value)
              }
            >
              <option value="">Tất cả trạng thái</option>
              {Object.entries(membershipStateNames).map(([value, label]) => (
                <option key={value} value={value}>
                  {value === "NONE" ? "Không có gói" : label}
                </option>
              ))}
            </select>
          </div>
          <div className="gm-member-filter-actions">
            <button
              type="button"
              className="secondary"
              disabled={!hasFilters && page === 1}
              onClick={() => {
                setSearchText("");
                applyParams(new URLSearchParams());
              }}
            >
              Xóa lọc
            </button>
            <button
              ref={createButton}
              type="button"
              className="gm-primary"
              aria-label="Tạo hồ sơ hội viên"
              onClick={() => setCreateOpen(true)}
            >
              <Icon name="plus" />
              Tạo hồ sơ
            </button>
          </div>
        </div>
        <div
          className="gm-table-wrap"
          ref={listViewport}
          aria-busy={loading || undefined}
        >
          {loading && (
            <p className="sr-only" role="status">
              Đang tải hội viên…
            </p>
          )}
          {error && (
            <PuzzlerEmpty>
              <div role="alert">
                <p>{error}</p>
                <button
                  type="button"
                  onClick={() => change(() => setReload((value) => value + 1))}
                >
                  <Icon name="retry" label="Thử lại" showLabel />
                </button>
              </div>
            </PuzzlerEmpty>
          )}
          {!loading && !error && data?.items.length === 0 && (
            <PuzzlerEmpty>
              <p>
                {hasFilters
                  ? "Không tìm thấy hội viên phù hợp."
                  : page > 1
                    ? "Trang này không có hội viên."
                    : "Chưa có hồ sơ hội viên."}
              </p>
              {hasFilters ? (
                <p>Sửa từ khóa hoặc chọn Xóa lọc.</p>
              ) : (
                page === 1 && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setCreateOpen(true)}
                  >
                    Tạo hồ sơ đầu tiên
                  </button>
                )
              )}
            </PuzzlerEmpty>
          )}
          <table className="gm-member-table" aria-label="Danh sách hội viên">
            <PuzzlerColGroup
              widths={["11%", "20%", "12%", "18%", "14%", "14%", "11%"]}
            />
            <thead>
              <tr>
                <th scope="col">Mã hội viên</th>
                <th scope="col">Họ tên</th>
                <th scope="col">Điện thoại</th>
                <th scope="col">Tài khoản</th>
                <th scope="col">Gói GYM</th>
                <th scope="col">Gói PT</th>
                <th scope="col">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {data?.items.map((member) => (
                <tr key={member.id}>
                  <td className="gm-member-code" title={member.memberCode}>
                    {member.memberCode}
                  </td>
                  <td className="gm-member-name">
                    <Link
                      to={`${base}/${member.id}`}
                      state={{ memberListSearch: search }}
                      aria-label={`${member.memberCode} — ${member.fullName}`}
                    >
                      <span className="gm-avatar" aria-hidden="true">
                        {member.fullName
                          .trim()
                          .split(/\s+/)
                          .pop()
                          ?.charAt(0)
                          .toUpperCase()}
                      </span>
                      <strong title={member.fullName}>{member.fullName}</strong>
                    </Link>
                  </td>
                  <td
                    className="gm-member-phone"
                    title={localPhone(member.phone)}
                  >
                    {localPhone(member.phone)}
                  </td>
                  <td className="gm-member-link-state">
                    <span
                      className="gm-chip"
                      data-state={member.accountLinked ? "LINKED" : "NONE"}
                    >
                      {member.accountLinked
                        ? "Đã liên kết tài khoản"
                        : "Chưa liên kết tài khoản"}
                    </span>
                  </td>
                  <td>
                    <EntitlementChips
                      kind="GYM"
                      states={member.entitlementSummary.GYM}
                    />
                  </td>
                  <td>
                    <EntitlementChips
                      kind="PT"
                      states={member.entitlementSummary.PT}
                    />
                  </td>
                  <td className="gm-member-open">
                    <Link
                      to={`${base}/${member.id}`}
                      state={{ memberListSearch: search }}
                    >
                      Xem hồ sơ <Icon name="next" />
                    </Link>
                  </td>
                </tr>
              ))}
              <PuzzlerBlanks
                count={(limit ?? 5) - (data?.items.length ?? 0)}
                columns={7}
                loading={loading && !data}
              />
            </tbody>
          </table>
        </div>
        {data && (
          <div className="sr-only">
            <MemberReadTime time={data} />
          </div>
        )}
        <PuzzlerPagination
          page={page}
          totalPages={data?.totalPages ?? 1}
          busy={!data || loading}
          onPage={setPage}
          label="Phân trang hội viên"
        />
      </section>
      {createOpen && (
        <dialog
          ref={dialog}
          className="gm-dialog gm-member-create-dialog"
          aria-labelledby="member-create-title"
          onClose={() => {
            setCreateOpen(false);
            createButton.current?.focus();
          }}
        >
          <button
            type="button"
            className="secondary gm-member-dialog-close"
            onClick={() => {
              dialog.current?.close?.();
              setCreateOpen(false);
              createButton.current?.focus();
            }}
          >
            <Icon name="close" label="Đóng" />
          </button>
          <NewMemberPage
            base={base}
            onCreated={() => setReload((value) => value + 1)}
            onCancel={() => {
              dialog.current?.close?.();
              setCreateOpen(false);
              createButton.current?.focus();
            }}
          />
        </dialog>
      )}
    </section>
  );
}
