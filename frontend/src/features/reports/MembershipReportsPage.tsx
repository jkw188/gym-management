// Tầng giao diện – trang: báo cáo hội viên.
import { shortId } from '../../utils/labels';
import { FilterBar } from '../../components/FilterBar';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { Icon } from '../../components/Icon';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { ReportMetrics } from './ReportMetrics';
import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useViewportList, withListLimit } from '../../components/useViewportList';
import { LocalViewportList } from '../../components/LocalViewportList';
import { ApiError, apiClient } from '../../api/client';
import { OperationsRecordLink } from '../auth/OperationsRecordLink';
import { reportChoice, reportPage, useReportQuery } from './report-query';
import { membershipReportsApi, type MembershipReportDetail, type MembershipReportFilter, type MembershipReportPage, type MembershipReportSummary } from './membership-reports.api';

// Đọc bộ lọc từ địa chỉ trang; giá trị sai thì dùng mặc định.
function readFilter(search: URLSearchParams): MembershipReportFilter {
  const asOfAt = search.get("asOfAt") ?? "";
  return {
    asOfAt:
      /^\d{4}-\d{2}-\d{2}T.*Z$/.test(asOfAt) &&
      Number.isFinite(Date.parse(asOfAt))
        ? new Date(asOfAt).toISOString()
        : "",
    kind: reportChoice(search, "kind", ["ALL", "GYM", "PT"], "ALL"),
    activity: reportChoice(
      search,
      "activity",
      ["ALL", "ACTIVE", "INACTIVE"],
      "ALL",
    ),
    q: (search.get("q") ?? "").slice(0, 120),
    page: reportPage(search),
  };
}
const vnTimestamp = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  fractionalSecondDigits: 3,
  hour12: false,
});
const time = (value: string | null) =>
  value ? `${vnTimestamp.format(new Date(value))} (VN)` : "Không đủ dữ liệu";
const value = (number: number | null) =>
  number === null ? "Không xác định" : number.toLocaleString("vi-VN");
const errorText = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : "Không tải được báo cáo. Vui lòng thử lại.";
// Cho biết mốc thời gian của báo cáo và cảnh báo nếu dữ liệu chưa đủ.
function Quality({
  data,
  showTime = true,
}: {
  data: MembershipReportSummary;
  showTime?: boolean;
}) {
  return (
    <>
      {showTime && (
        <p>
          Mốc nghiệp vụ (VN): {time(data.asOfAt)}; đọc dữ liệu (observedAt):{" "}
          {time(data.observedAt)}; {data.metricVersion}.
        </p>
      )}
      {data.dataQuality !== "COMPLETE" && (
        <div role="alert">
          <strong>
            {data.dataQuality === "PARTIAL"
              ? "Dữ liệu một phần (PARTIAL)"
              : "Chưa đủ căn cứ báo cáo (UNAVAILABLE)"}
          </strong>
          <p>
            {data.invalidRecordCount} bản ghi cần đối chiếu:{" "}
            {data.warningCodes.join(", ")}
          </p>
          <p>
            Phần đã biết, chưa phải tổng đầy đủ: {data.knownTotals.totalMembers}{" "}
            hồ sơ, {data.knownTotals.activeMembers} hội viên có gói hiệu lực,{" "}
            {data.knownTotals.activeMemberships} quyền gói.
          </p>
          <p>
            Phạm vi lịch sử đủ căn cứ:{" "}
            {data.historyCoverageFrom
              ? time(data.historyCoverageFrom)
              : "Chưa xác định"}
            .
          </p>
        </div>
      )}
    </>
  );
}
// Vỏ ngoài: chỉ hiện báo cáo khi đã đăng nhập.
export function MembershipReportsPage() {
  const auth = useSyncExternalStore(apiClient.subscribe, apiClient.getSnapshot);
  return (
    <section className="auth-card gm-report">
      <h2>Báo cáo hội viên và membership</h2>
      {auth.status === "authenticated" && auth.user?.roleCode === "ADMIN" ? (
        <ReportContent key={auth.user.id} />
      ) : (
        <p>Không có quyền truy cập.</p>
      )}
    </section>
  );
}
// Nội dung báo cáo hội viên: số tổng hợp, bộ lọc, danh sách và chi tiết.
function ReportContent() {
  const [filter, setFilter] = useReportQuery(readFilter);
  const [form, setForm] = useState(() => ({
    ...filter,
    asOfAt: filter.asOfAt
      ? new Date(Date.parse(filter.asOfAt) + 7 * 3600000)
          .toISOString()
          .slice(0, 23)
      : "",
  }));
  const [data, setData] = useState<MembershipReportPage | null>(null);
  const { listRef, limit, ready } = useViewportList(
    () => {
      if (filter.page !== 1)
        setFilter({
          ...filter,
          asOfAt: data?.asOfAt ?? filter.asOfAt,
          page: 1,
        });
    },
    { rowHeight: 42, headerHeight: 39 },
  );
  const [detail, setDetail] = useState<MembershipReportDetail | null>(null);
  const [detailPage, setDetailPage] = useState(1);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [revision, setRevision] = useState(0);
  const [infoOpen, setInfoOpen] = useState(false);
  useEffect(() => {
    const refresh = () => setRevision((v) => v + 1);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, []);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setData(null);
    setSelected("");
    setDetail(null);
    membershipReportsApi
      .members(withListLimit(filter, limit), controller.signal)
      .then(
        (result) => {
          if (!controller.signal.aborted) setData(result);
        },
        (err) => {
          if (!controller.signal.aborted) setError(errorText(err));
        },
      )
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [filter, revision, ready, limit]);
  useEffect(() => {
    setDetail(null);
    setDetailError("");
    if (!selected || !data) {
      setDetailLoading(false);
      return;
    }
    const controller = new AbortController();
    setDetailLoading(true);
    membershipReportsApi
      .detail(selected, data.asOfAt, controller.signal)
      .then(
        (result) => {
          if (!controller.signal.aborted) setDetail(result);
        },
        (err) => {
          if (!controller.signal.aborted) setDetailError(errorText(err));
        },
      )
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [selected, data]);
  function submit(event: FormEvent) {
    event.preventDefault();
    setFilter({
      ...form,
      asOfAt: form.asOfAt ? new Date(`${form.asOfAt}+07:00`).toISOString() : "",
      q: form.q.trim(),
      page: 1,
    });
  }
  return (
    <>
      {!error && (
        <ReportMetrics
          loading={loading || !data}
          label="KPI hội viên"
          metrics={[
            {
              label: "Tổng hồ sơ hội viên",
              value: data ? value(data.totalMembers) : "—",
              icon: "users",
            },
            {
              label: "Hội viên có gói hiệu lực",
              value: data ? value(data.activeMembers) : "—",
              icon: "weights",
              note: !data
                ? undefined
                : data.activeRate === null
                  ? data.totalMembers === 0
                    ? "Không áp dụng"
                    : "Không xác định"
                  : `${value(data.activeRate)}%`,
            },
            {
              label: "Hội viên không có gói hiệu lực",
              value: data ? value(data.inactiveMembers) : "—",
              icon: "user",
            },
          ]}
        />
      )}
      <div className="gm-desk-list">
        <FilterBar
          onSubmit={submit}
          search={
            <SearchField
              label="Tìm mã hoặc tên (chỉ lọc bảng)"
              placeholder="Nhập mã hoặc tên hội viên"
              value={form.q}
              maxLength={120}
              onChange={(e) => setForm({ ...form, q: e.target.value })}
            />
          }
          actions={
            <>
              <button
                type="button"
                className="secondary"
                disabled={!data}
                onClick={() => setInfoOpen(true)}
              >
                <Icon name="document" />
                Số liệu kỳ
              </button>
              <button
                type="button"
                className="secondary"
                title="Tải lại dữ liệu nguồn"
                onClick={() => setRevision((v) => v + 1)}
              >
                <Icon name="retry" label="Tải lại dữ liệu nguồn" />
              </button>
            </>
          }
        >
          <label>
            Thời điểm theo giờ Việt Nam (UTC+07:00)
            <input
              type="datetime-local"
              step="1"
              value={form.asOfAt}
              onChange={(e) => setForm({ ...form, asOfAt: e.target.value })}
            />
          </label>
          <small>Để trống để dùng giờ server hiện tại.</small>
          <label>
            Loại quyền
            <select
              value={form.kind}
              onChange={(e) =>
                setForm({
                  ...form,
                  kind: e.target.value as MembershipReportFilter["kind"],
                })
              }
            >
              <option value="ALL">Tất cả GYM và PT</option>
              <option value="GYM">GYM</option>
              <option value="PT">PT</option>
            </select>
          </label>
          <label>
            Lọc bảng hội viên
            <select
              value={form.activity}
              onChange={(e) =>
                setForm({
                  ...form,
                  activity: e.target
                    .value as MembershipReportFilter["activity"],
                })
              }
            >
              <option value="ALL">Tất cả</option>
              <option value="ACTIVE">Có gói hiệu lực</option>
              <option value="INACTIVE">Không có gói hiệu lực</option>
            </select>
          </label>
        </FilterBar>
        {loading && (
          <p className="sr-only" role="status">
            Đang tải báo cáo...
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {infoOpen && data && (
          <WorkspaceDialog
            title="Thời điểm và cách tính hội viên"
            onClose={() => setInfoOpen(false)}
          >
            <dl className="gm-facts">
              <div>
                <dt>Mốc nghiệp vụ (VN)</dt>
                <dd>{time(data.asOfAt)}</dd>
              </div>
              <div>
                <dt>Đọc dữ liệu</dt>
                <dd>{time(data.observedAt)}</dd>
              </div>
              <div>
                <dt>Loại quyền / Lọc bảng</dt>
                <dd>
                  {data.filter.kind} · {data.filter.activity}
                </dd>
              </div>
              <div>
                <dt>Phiên bản chỉ số</dt>
                <dd>{data.metricVersion}</dd>
              </div>
              <div>
                <dt>Tổng quyền gói hiệu lực</dt>
                <dd>{value(data.activeMemberships)}</dd>
              </div>
              <div>
                <dt>Hội viên GYM / Quyền GYM</dt>
                <dd>
                  {value(data.byKind.GYM.activeMembers)} /{" "}
                  {value(data.byKind.GYM.activeMemberships)}
                </dd>
              </div>
              <div className="gm-facts-wide">
                <dt>Hội viên PT / Quyền PT</dt>
                <dd>
                  {value(data.byKind.PT.activeMembers)} /{" "}
                  {value(data.byKind.PT.activeMemberships)}
                </dd>
              </div>
            </dl>
            <p
              className="gm-form-note"
              style={{ marginTop: 12, marginBottom: 0 }}
            >
              “Có gói hiệu lực” là quyền sử dụng GYM/PT, không phải số người đã
              check-in. Hai nhóm GYM/PT có thể giao nhau, không cộng để suy tổng
              hội viên.
            </p>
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
        {data && data.dataQuality !== "COMPLETE" && (
          <div className="gm-report-panel">
            <Quality data={data} showTime={false} />
          </div>
        )}
        <div
          className="gm-viewport-list"
          ref={listRef}
          aria-busy={loading || (!data && !error) || undefined}
        >
          {!error && (
            <>
              <h3 className="sr-only">Danh sách hội viên</h3>
              <div className="puzzler-scroll">
                {data && data.items.length === 0 && (
                  <PuzzlerEmpty>
                    <p>Không có hội viên phù hợp.</p>
                  </PuzzlerEmpty>
                )}
                <table className="puzzler-table">
                  <PuzzlerColGroup
                    widths={["13%", "22%", "17%", "26%", "22%"]}
                  />
                  <thead>
                    <tr>
                      <th>Mã</th>
                      <th>Họ tên</th>
                      <th>Liên kết tài khoản</th>
                      <th>Quyền hiệu lực</th>
                      <th>Chi tiết</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data?.items.map((member) => (
                      <tr key={member.memberId}>
                        <td title={member.code ?? undefined}>
                          {member.code &&
                            `HV-${shortId(member.code.replace("HV-", ""))}`}
                        </td>
                        <td>{member.displayName}</td>
                        <td>
                          <StatusChip
                            tone={member.linkedAccount ? "info" : "neutral"}
                          >
                            {member.linkedAccount ? "Có" : "Chưa liên kết"}
                          </StatusChip>
                        </td>
                        <td>
                          {value(member.qualifyingMembershipCount)}{" "}
                          <StatusChip
                            tone={
                              member.activity === "ACTIVE"
                                ? "good"
                                : member.activity === "INACTIVE"
                                  ? "neutral"
                                  : "warn"
                            }
                          >
                            {member.activity === "ACTIVE"
                              ? "Có gói hiệu lực"
                              : member.activity === "INACTIVE"
                                ? "Không có gói hiệu lực"
                                : "Chưa xác định"}
                          </StatusChip>
                        </td>
                        <td>
                          <div className="gm-row-actions">
                            <button
                              type="button"
                              className="gm-row-link"
                              aria-label={`Xem quyền nguồn ${member.displayName}`}
                              onClick={() => setSelected(member.memberId)}
                            >
                              Quyền nguồn <Icon name="next" />
                            </button>
                            <OperationsRecordLink
                              className="gm-row-link"
                              ariaLabel={`Mở hồ sơ ${member.displayName}`}
                              record="member"
                              id={member.memberId}
                            >
                              Hồ sơ <Icon name="next" />
                            </OperationsRecordLink>
                          </div>
                        </td>
                      </tr>
                    ))}
                    <PuzzlerBlanks
                      columns={5}
                      count={(limit ?? 5) - (data?.items.length ?? 0)}
                      loading={loading || !data}
                    />
                  </tbody>
                </table>
              </div>
              <PuzzlerPagination
                page={data?.page ?? filter.page}
                totalPages={data?.totalPages ?? 1}
                busy={loading || !data}
                label="Phân trang báo cáo hội viên"
                onPage={(page) =>
                  data && setFilter({ ...filter, asOfAt: data.asOfAt, page })
                }
              />
            </>
          )}
        </div>
      </div>
      {selected && (
        <WorkspaceDialog
          wide
          title={
            detail
              ? `Quyền nguồn · ${detail.member.displayName}`
              : "Quyền nguồn hội viên"
          }
          onClose={() => setSelected("")}
        >
          {detailLoading && <p role="status">Đang tải quyền nguồn…</p>}
          {detailError && (
            <p role="alert" className="gm-form-alert">
              {detailError}
            </p>
          )}
          {detail && (
            <>
              <Quality data={detail} />
              {/* US-50: chi tiết là một lần đọc riêng, không coi là cùng snapshot với bảng. */}
              <p className="gm-form-note">
                Chi tiết được đọc bằng request riêng, có observedAt riêng; không
                coi là cùng snapshot với bảng.
              </p>
              {!detail.memberships.length ? (
                <p className="gm-form-note">
                  Hội viên chưa có quyền gói được cấp.
                </p>
              ) : (
                (() => {
                  const totalDetailPages = Math.max(
                    1,
                    Math.ceil(detail.memberships.length / 5),
                  );
                  const safeDetailPage = Math.min(detailPage, totalDetailPages);
                  const visibleSources = detail.memberships.slice(
                    (safeDetailPage - 1) * 5,
                    safeDetailPage * 5,
                  );
                  return (
                    <div className="gm-dialog-table-wrap">
                      <div className="puzzler-scroll">
                        <table
                          className="puzzler-table"
                          aria-label="Quyền gói nguồn"
                        >
                          <PuzzlerColGroup
                            widths={["24%", "22%", "18%", "22%", "14%"]}
                          />
                          <thead>
                            <tr>
                              <th>Gói tập</th>
                              <th>Kỳ snapshot (VN)</th>
                              <th>Tại mốc chọn</th>
                              <th>Trạng thái nguồn</th>
                              <th>Thao tác</th>
                            </tr>
                          </thead>
                          <tbody key={safeDetailPage}>
                            {visibleSources.map((source, index) => (
                              <tr
                                key={source.membershipId ?? `missing-${index}`}
                              >
                                <td>
                                  <strong>
                                    {source.planNameSnapshot ??
                                      "Thiếu snapshot"}
                                  </strong>
                                  <small className="jk-table-date">
                                    {source.kind ?? "—"}
                                  </small>
                                </td>
                                <td>
                                  {source.startDate} – {source.endDate}
                                </td>
                                {/* US-50: ghi rõ vì sao nguồn được/không được tính tại mốc chọn (mã lý do từ server). */}
                                <td>
                                  <StatusChip
                                    tone={
                                      source.qualifies
                                        ? "good"
                                        : source.qualifies === false
                                          ? "neutral"
                                          : "warn"
                                    }
                                  >
                                    {source.qualifies === null
                                      ? "Không đủ căn cứ"
                                      : source.qualifies
                                        ? "Được tính"
                                        : "Không được tính"}
                                  </StatusChip>
                                  {source.reasonCodes.length > 0 && (
                                    <small className="jk-table-date">
                                      {source.reasonCodes.join(", ")}
                                    </small>
                                  )}
                                </td>
                                <td>
                                  {source.currentStatus ?? "Thiếu"} ·{" "}
                                  {source.currentTransactionStatus ?? "Thiếu"}
                                </td>
                                <td>
                                  {source.transactionId ? (
                                    <OperationsRecordLink
                                      className="gm-row-link"
                                      record="transaction"
                                      id={source.transactionId}
                                    >
                                      Giao dịch <Icon name="next" />
                                    </OperationsRecordLink>
                                  ) : (
                                    "—"
                                  )}
                                </td>
                              </tr>
                            ))}
                            {totalDetailPages > 1 && (
                              <PuzzlerBlanks
                                columns={5}
                                count={5 - visibleSources.length}
                              />
                            )}
                          </tbody>
                        </table>
                      </div>
                      {totalDetailPages > 1 && (
                        <PuzzlerPagination
                          page={safeDetailPage}
                          totalPages={totalDetailPages}
                          label="Phân trang quyền nguồn"
                          onPage={setDetailPage}
                        />
                      )}
                    </div>
                  );
                })()
              )}
              <div className="jk-dialog-actions">
                <OperationsRecordLink
                  record="member"
                  id={detail.member.memberId}
                >
                  Mở hồ sơ hội viên
                </OperationsRecordLink>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setSelected("")}
                >
                  Đóng
                </button>
              </div>
            </>
          )}
        </WorkspaceDialog>
      )}
    </>
  );
}
