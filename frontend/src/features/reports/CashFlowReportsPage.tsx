// Tầng giao diện – trang: báo cáo dòng tiền.
import { formatDay } from '../../utils/day';
import { FilterBar } from '../../components/FilterBar';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { Icon } from '../../components/Icon';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useViewportList, withListLimit } from '../../components/useViewportList';
import { LocalViewportList } from '../../components/LocalViewportList';
import { ApiError, apiClient } from '../../api/client';
import { OperationsRecordLink } from '../auth/OperationsRecordLink';
import { reportChoice, reportPage, useReportQuery } from './report-query';
import { ReportMetrics } from './ReportMetrics';
import { cashFlowApi, type CashEvent, type CashFlowDetail, type CashFlowFilter, type CashFlowPage, type CashMetrics } from './cash-flow.api';

const methods = ["ALL", "CASH", "TRANSFER"] as const;
const views = [
  { id: "overview", label: "Tổng quan" },
  { id: "analysis", label: "Phân tích" },
  { id: "events", label: "Giao dịch" },
] as const;
// Đọc bộ lọc từ địa chỉ trang, để tải lại hoặc gửi link vẫn giữ bộ lọc.
function readFilter(search: URLSearchParams): CashFlowFilter {
  return {
    fromDate: search.get("fromDate") ?? "",
    toDate: search.get("toDate") ?? "",
    q: (search.get("q") ?? "").slice(0, 120),
    kind: reportChoice(search, "kind", ["ALL", "GYM", "PT", "RETAIL"], "ALL"),
    paymentMethod: reportChoice(search, "paymentMethod", methods, "ALL"),
    payoutMethod: reportChoice(search, "payoutMethod", methods, "ALL"),
    eventType: reportChoice(
      search,
      "eventType",
      ["ALL", "RECEIPT", "REFUND"],
      "ALL",
    ),
    page: reportPage(search),
  };
}
// Hiện thời gian theo giờ Việt Nam.
const timestamp = (value: string | null) =>
  value
    ? `${new Intl.DateTimeFormat("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        dateStyle: "short",
        timeStyle: "medium",
        hour12: false,
      }).format(new Date(value))} (VN)`
    : "Không xác định";
// Format the exact integer string; never coerce report totals through Number.
// US-68-TC19: nhãn hiển thị của phương thức; VNPAY hiện là "VNPay".
const methodLabels: Record<string, string> = {
  CASH: "Tiền mặt",
  TRANSFER: "Chuyển khoản",
  VNPAY: "VNPay",
  UNKNOWN: "Chưa xác định",
  ALL: "Tất cả",
};
const kindLabels: Record<string, string> = {
  GYM: "Gym",
  PT: "PT",
  RETAIL: "Bán lẻ",
  UNKNOWN: "Chưa xác định",
  ALL: "Tất cả",
};
const methodLabel = (method: string) => methodLabels[method] ?? method;
const kindLabel = (kind: string) => kindLabels[kind] ?? kind;
const money = (value: string | null) =>
  value === null
    ? "Không xác định"
    : `${value.replace(/\B(?=(\d{3})+(?!\d))/g, ".")} ₫`;
const message = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : "Không tải được báo cáo. Vui lòng thử lại.";
// Ba ô tiền của một dòng: đã thu, đã hoàn, còn lại.
function MoneyCells({ metrics }: { metrics: CashMetrics }) {
  return (
    <>
      <td className="gm-num">{money(metrics.totals.grossReceipts)}</td>
      <td className="gm-num">{money(metrics.totals.refundPaid)}</td>
      <td className="gm-num">{money(metrics.totals.netCash)}</td>
    </>
  );
}
// Biểu đồ thu và hoàn của 14 ngày cuối trong kỳ.
function CashFlowChart({
  days,
  rangeLabel,
}: {
  days: CashFlowPage["byDate"];
  rangeLabel: string;
}) {
  const recent = days.slice(-14);
  const series = [
    { key: "grossReceipts", label: "Khoản thu" },
    { key: "refundPaid", label: "Khoản hoàn" },
  ] as const;
  const max = recent.reduce(
    (highest, day) =>
      series.reduce((value, { key }) => {
        const amount = BigInt(day.totals[key] ?? 0);
        return amount > value ? amount : value;
      }, highest),
    1n,
  );
  return (
    <figure className="gm-panel gm-cash-chart">
      <figcaption>
        <span>
          Thu và hoàn theo ngày<small>{rangeLabel}</small>
        </span>
        <div className="gm-chart-legend">
          {series.map(({ key, label }) => (
            <span key={key} data-series={key}>
              {label}
            </span>
          ))}
        </div>
      </figcaption>
      {recent.length === 0 ? (
        <div className="gm-chart-empty">
          Kỳ này chưa có phát sinh thu hoặc hoàn tiền.
        </div>
      ) : (
        <ul>
          {recent.map((day) => (
            <li key={day.date}>
              <div className="gm-chart-bars">
                {series.map(({ key, label }) => {
                  const value = day.totals[key];
                  const amount = BigInt(value ?? 0);
                  const height =
                    amount > 0n
                      ? Math.max(3, Number((amount * 1000n) / max) / 10)
                      : 0;
                  return (
                    <span
                      key={key}
                      data-series={key}
                      style={{ height: height + "%" }}
                      title={`${formatDay(day.date)} · ${label}: ${money(value)}`}
                    >
                      <span className="sr-only">
                        {label} {money(value)}
                      </span>
                    </span>
                  );
                })}
              </div>
              <time dateTime={day.date}>
                {day.date.slice(5).split("-").reverse().join("/")}
              </time>
            </li>
          ))}
        </ul>
      )}
    </figure>
  );
}
// Vỏ ngoài: chỉ hiện báo cáo khi đã đăng nhập.
export function CashFlowReportsPage() {
  const auth = useSyncExternalStore(apiClient.subscribe, apiClient.getSnapshot);
  return (
    <section className="gm-report">
      <h2 className="sr-only">Báo cáo khoản thu và hoàn tiền</h2>
      {auth.status === "authenticated" && auth.user?.roleCode === "ADMIN" ? (
        <CashFlowContent key={auth.user.id} />
      ) : (
        <p>Không có quyền truy cập.</p>
      )}
    </section>
  );
}
// Nội dung báo cáo: tổng quan, phân tích và danh sách từng khoản.
function CashFlowContent() {
  const [search, setSearch] = useSearchParams();
  const view = reportChoice(
    search,
    "view",
    ["overview", "analysis", "events"],
    "overview",
  );
  const [filter, setFilter] = useReportQuery(readFilter, "view");
  const [form, setForm] = useState(filter);
  const [eventSearch, setEventSearch] = useState(filter.q);
  const [eventType, setEventType] = useState(filter.eventType);
  const [data, setData] = useState<CashFlowPage | null>(null),
    [detail, setDetail] = useState<CashFlowDetail | null>(null);
  const { listRef, limit, ready } = useViewportList(
    () => {
      if (filter.page !== 1)
        setFilter({
          ...filter,
          fromDate: data?.range.fromDate ?? filter.fromDate,
          toDate: data?.range.toDate ?? filter.toDate,
          page: 1,
        });
    },
    { rowHeight: 42, headerHeight: 39, section: true },
  );
  const [selected, setSelected] = useState<CashEvent | null>(null);
  const [loading, setLoading] = useState(false),
    [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState(""),
    [detailError, setDetailError] = useState(""),
    [revision, setRevision] = useState(0);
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
    setData(null);
    setSelected(null);
    setDetail(null);
    setError("");
    cashFlowApi
      .events(withListLimit(filter, limit), controller.signal)
      .then(
        (result) => {
          if (!controller.signal.aborted) setData(result);
        },
        (err) => {
          if (!controller.signal.aborted) setError(message(err));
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
    cashFlowApi
      .detail(
        selected,
        { ...filter, fromDate: data.range.fromDate, toDate: data.range.toDate },
        controller.signal,
      )
      .then(
        (result) => {
          if (!controller.signal.aborted) setDetail(result);
        },
        (err) => {
          if (!controller.signal.aborted) setDetailError(message(err));
        },
      )
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [selected, data, filter]);
  function submit(event: FormEvent) {
    event.preventDefault();
    setFilter({
      ...filter,
      fromDate: form.fromDate,
      toDate: form.toDate,
      kind: form.kind,
      paymentMethod: form.paymentMethod,
      payoutMethod: form.payoutMethod,
      page: 1,
    });
  }
  const paginate = (page: number) =>
    data &&
    setFilter({
      ...filter,
      fromDate: data.range.fromDate,
      toDate: data.range.toDate,
      page,
    });
  return (
    <>
      {!error && (
        <p className="gm-report-range">
          <Icon name="calendar" />{" "}
          {data ? (
            <>
              Kỳ đang hiển thị:{" "}
              <strong>
                {formatDay(data.range.fromDate)} –{" "}
                {formatDay(data.range.toDate)}
              </strong>{" "}
              (VN)
              {data.filter.kind !== "ALL" && (
                <StatusChip tone="info">
                  {kindLabel(data.filter.kind)}
                </StatusChip>
              )}
              {data.range.isOngoing && (
                <StatusChip tone="info">Hôm nay chưa kết thúc</StatusChip>
              )}
            </>
          ) : (
            <span>Đang tải kỳ báo cáo…</span>
          )}
        </p>
      )}
      <div className="gm-report-toolbar">
        <div
          className="jk-desk-tabs"
          role="group"
          aria-label="Nội dung báo cáo"
        >
          {views.map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={view === tab.id}
              onClick={() => {
                const next = new URLSearchParams(search);
                if (tab.id === "overview") next.delete("view");
                else next.set("view", tab.id);
                setSearch(next, { replace: true });
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <FilterBar
          title="Bộ lọc báo cáo"
          onSubmit={submit}
          onOpen={() => setForm(filter)}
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
            Từ ngày (VN)
            <input
              type="date"
              value={form.fromDate}
              onChange={(e) => setForm({ ...form, fromDate: e.target.value })}
            />
          </label>
          <label>
            Đến ngày (VN)
            <input
              type="date"
              value={form.toDate}
              onChange={(e) => setForm({ ...form, toDate: e.target.value })}
            />
          </label>
          <label className="jk-filter-wide">
            Loại dịch vụ
            <select
              value={form.kind}
              onChange={(e) =>
                setForm({
                  ...form,
                  kind: e.target.value as CashFlowFilter["kind"],
                })
              }
            >
              {["ALL", "GYM", "PT", "RETAIL"].map((v) => (
                <option key={v} value={v}>
                  {kindLabel(v)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Phương thức thu
            <select
              value={form.paymentMethod}
              onChange={(e) =>
                setForm({
                  ...form,
                  paymentMethod: e.target
                    .value as CashFlowFilter["paymentMethod"],
                })
              }
            >
              <option value="ALL">Tất cả</option>
              <option value="CASH">Tiền mặt</option>
              <option value="TRANSFER">Chuyển khoản</option>
            </select>
          </label>
          <label>
            Phương thức chi hoàn
            <select
              value={form.payoutMethod}
              onChange={(e) =>
                setForm({
                  ...form,
                  payoutMethod: e.target
                    .value as CashFlowFilter["payoutMethod"],
                })
              }
            >
              <option value="ALL">Tất cả</option>
              <option value="CASH">Tiền mặt</option>
              <option value="TRANSFER">Chuyển khoản</option>
            </select>
          </label>
          <small>
            Để trống ngày để xem từ đầu tháng đến hôm nay (giờ Việt Nam). Tối đa
            366 ngày.
          </small>
        </FilterBar>
      </div>
      {loading && (
        <p className="sr-only" role="status">
          Đang tải báo cáo...
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          {data.dataQuality !== "COMPLETE" && (
            <div role="alert">
              <strong>Dữ liệu {data.dataQuality}</strong>
              <p>
                {data.invalidRecordCount} bản ghi cần đối chiếu:{" "}
                {data.warningCodes.join(", ")}
              </p>
              <p>
                Phần đã biết (PARTIAL), chưa phải tổng đầy đủ: Thu{" "}
                {money(data.knownTotals.grossReceipts)}; đã hoàn{" "}
                {money(data.knownTotals.refundPaid)}; thu trừ hoàn{" "}
                {money(data.knownTotals.netCash)}.
              </p>
            </div>
          )}
          {view === "overview" && (
            <>
              <ReportMetrics
                label="KPI dòng tiền"
                metrics={[
                  {
                    label: "Tổng thu",
                    value: money(data.totals.grossReceipts),
                    icon: "cash",
                  },
                  {
                    label: "Đã hoàn",
                    value: money(data.totals.refundPaid),
                    icon: "refund",
                  },
                  {
                    label: "Dòng tiền ròng",
                    value: money(data.totals.netCash),
                    icon: "chart",
                  },
                  {
                    label: "Còn phải hoàn",
                    value: money(
                      data.currentOutstandingRefunds.outstandingRefundAmount,
                    ),
                    icon: "clock",
                    note:
                      (data.currentOutstandingRefunds.count ??
                        "Không xác định") + " khoản tại thời điểm tra cứu",
                  },
                ]}
              />
              <div className="gm-cash-bento">
                <CashFlowChart
                  days={data.byDate}
                  rangeLabel={`${formatDay(data.range.fromDate)} – ${formatDay(data.range.toDate)} (VN)`}
                />
                <div className="gm-cash-side">
                  <section className="gm-panel gm-report-overview-card">
                    <header>
                      <h3>Cơ cấu theo loại dịch vụ</h3>
                      <span>Thu · Hoàn · Ròng</span>
                    </header>
                    <ul className="gm-breakdown-list">
                      {(() => {
                        const entries = Object.entries(data.byKind);
                        const totalGross = entries.reduce(
                          (sum, [, m]) =>
                            sum + BigInt(m.totals.grossReceipts ?? 0),
                          0n,
                        );
                        return entries.map(([kind, metrics]) => {
                          const gross = BigInt(
                            metrics.totals.grossReceipts ?? 0,
                          );
                          const share =
                            totalGross > 0n
                              ? Math.round(
                                  Number((gross * 1000n) / totalGross) / 10,
                                )
                              : 0;
                          return (
                            <li key={kind} className="gm-breakdown-item">
                              <div className="gm-breakdown-head">
                                <strong>{kindLabel(kind)}</strong>
                                <span>
                                  {money(metrics.totals.grossReceipts)} ({share}
                                  %)
                                </span>
                              </div>
                              <div className="gm-breakdown-track">
                                <div
                                  className="gm-breakdown-fill"
                                  style={{ width: `${share}%` }}
                                />
                              </div>
                              <div className="gm-breakdown-sub">
                                <span>
                                  Hoàn: {money(metrics.totals.refundPaid)}
                                </span>
                                <span>
                                  Ròng: {money(metrics.totals.netCash)}
                                </span>
                              </div>
                            </li>
                          );
                        });
                      })()}
                    </ul>
                  </section>
                  <section className="gm-panel gm-report-overview-card">
                    <header>
                      <h3>Phương thức & công nợ hoàn</h3>
                      <span>Thực thu / Thực chi</span>
                    </header>
                    <table aria-label="Tóm tắt theo phương thức">
                      <PuzzlerColGroup widths={["36%", "32%", "32%"]} />
                      <thead>
                        <tr>
                          <th>Phương thức</th>
                          <th className="gm-num">Thu</th>
                          <th className="gm-num">Đã hoàn</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(
                          ["CASH", "TRANSFER", "VNPAY", "UNKNOWN"] as const
                        ).map((method) => {
                          const receipts = data.byMethod.receipts[method],
                            refunds = data.byMethod.refunds[method];
                          if (!receipts || !refunds) return null;
                          if (
                            method === "UNKNOWN" &&
                            BigInt(receipts.totals.grossReceipts ?? 0) === 0n &&
                            BigInt(refunds.totals.refundPaid ?? 0) === 0n
                          )
                            return null;
                          return (
                            <tr key={method}>
                              <th>{methodLabel(method)}</th>
                              <td className="gm-num">
                                {money(receipts.totals.grossReceipts)}
                              </td>
                              <td className="gm-num">
                                {money(refunds.totals.refundPaid)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    <div className="gm-outstanding-strip">
                      <div>
                        <strong>
                          Còn phải hoàn (
                          {kindLabel(data.currentOutstandingRefunds.kind)})
                        </strong>
                        <small>
                          {data.currentOutstandingRefunds.count ??
                            "Chưa xác định"}{" "}
                          nghĩa vụ PENDING/FAILED
                        </small>
                      </div>
                      <b>
                        {money(
                          data.currentOutstandingRefunds
                            .outstandingRefundAmount,
                        )}
                      </b>
                    </div>
                    {data.unappliedReceipts &&
                      BigInt(data.unappliedReceipts.amount ?? 0) > 0n && (
                        <p className="gm-form-note" style={{ margin: 0 }}>
                          Chưa áp dụng (chờ hoàn):{" "}
                          <strong>
                            {money(data.unappliedReceipts.amount)}
                          </strong>{" "}
                          ({data.unappliedReceipts.count} khoản).
                        </p>
                      )}
                  </section>
                </div>
              </div>
            </>
          )}
          {view === "analysis" && (
            <div className="gm-report-analysis">
              <section className="gm-panel gm-report-panel">
                <h3>Theo loại dịch vụ</h3>
                <table aria-label="Theo loại dịch vụ">
                  <PuzzlerColGroup widths={["22%", "26%", "26%", "26%"]} />
                  <thead>
                    <tr>
                      <th>Loại</th>
                      <th className="gm-num">Thu</th>
                      <th className="gm-num">Đã hoàn</th>
                      <th className="gm-num">Thu trừ hoàn</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(data.byKind).map(([kind, metrics]) => (
                      <tr key={kind}>
                        <th>{kindLabel(kind)}</th>
                        <MoneyCells metrics={metrics} />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <section className="gm-panel gm-report-panel">
                <h3>Theo phương thức thực tế</h3>
                <table aria-label="Theo phương thức">
                  <PuzzlerColGroup widths={["36%", "32%", "32%"]} />
                  <thead>
                    <tr>
                      <th>Phương thức</th>
                      <th className="gm-num">Thu</th>
                      <th className="gm-num">Đã hoàn</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(["CASH", "TRANSFER", "VNPAY", "UNKNOWN"] as const).map(
                      (method) => {
                        const receipts = data.byMethod.receipts[method],
                          refunds = data.byMethod.refunds[method];
                        // Server cũ chưa có nhóm VNPAY thì bỏ qua hàng đó.
                        if (!receipts || !refunds) return null;
                        return (
                          <tr key={method}>
                            <th>{methodLabel(method)}</th>
                            <td className="gm-num">
                              {money(receipts.totals.grossReceipts)}
                            </td>
                            <td className="gm-num">
                              {money(refunds.totals.refundPaid)}
                            </td>
                          </tr>
                        );
                      },
                    )}
                  </tbody>
                </table>
              </section>
              <section className="gm-panel gm-report-panel">
                <h3>Theo ngày Việt Nam</h3>
                <LocalViewportList
                  items={data.byDate}
                  label="dòng tiền theo ngày"
                  rowHeight={42}
                  headerHeight={39}
                >
                  {(days, slotCount, currentPage) => (
                    <div className="puzzler-scroll">
                      <table className="puzzler-table" aria-label="Theo ngày">
                        <PuzzlerColGroup
                          widths={["28%", "24%", "24%", "24%"]}
                        />
                        <thead>
                          <tr>
                            <th>Ngày</th>
                            <th className="gm-num">Thu</th>
                            <th className="gm-num">Đã hoàn</th>
                            <th className="gm-num">Thu trừ hoàn</th>
                          </tr>
                        </thead>
                        <tbody key={currentPage}>
                          {days.map((row) => (
                            <tr key={row.date}>
                              <th>
                                {formatDay(row.date)}
                                {!row.isComplete && " (chưa kết thúc)"}
                              </th>
                              <MoneyCells metrics={row} />
                            </tr>
                          ))}
                          <PuzzlerBlanks
                            columns={4}
                            count={slotCount - days.length}
                          />
                        </tbody>
                      </table>
                    </div>
                  )}
                </LocalViewportList>
              </section>
              <section
                className="gm-panel gm-report-panel"
                aria-label="Còn phải hoàn hiện tại"
              >
                <h3>Còn phải hoàn hiện tại</h3>
                <dl className="gm-facts" style={{ marginBottom: 10 }}>
                  <div>
                    <dt>Số tiền còn phải hoàn</dt>
                    <dd>
                      {money(
                        data.currentOutstandingRefunds.outstandingRefundAmount,
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Số nghĩa vụ</dt>
                    <dd>
                      {data.currentOutstandingRefunds.count ?? "Không xác định"}{" "}
                      nghĩa vụ
                    </dd>
                  </div>
                  <div>
                    <dt>Phạm vi loại</dt>
                    <dd>{kindLabel(data.currentOutstandingRefunds.kind)}</dd>
                  </div>
                  <div>
                    <dt>Thời điểm tra cứu</dt>
                    <dd>
                      {timestamp(data.currentOutstandingRefunds.observedAt)}
                    </dd>
                  </div>
                </dl>
                <p className="gm-form-note" style={{ margin: 0 }}>
                  Tổng nghĩa vụ PENDING/FAILED hiện hành, không áp dụng kỳ ngày
                  hoặc phương thức thu/chi.
                </p>
                {data.currentOutstandingRefunds.dataQuality !== "COMPLETE" && (
                  <p className="gm-form-note" style={{ marginTop: 6 }}>
                    Phần đã biết (PARTIAL):{" "}
                    {money(data.currentOutstandingRefunds.knownAmount)} /{" "}
                    {data.currentOutstandingRefunds.knownCount} nghĩa vụ.
                  </p>
                )}
                {/* US-68-TC19: tiền cổng muộn/thừa chưa áp dụng (chờ hoàn) – đã nằm trong Thu, hiện riêng để không nhầm là doanh thu. */}
                {data.unappliedReceipts && (
                  <p
                    className="gm-form-note"
                    style={{ marginTop: 6 }}
                    aria-label="Khoản thu chưa áp dụng"
                  >
                    Khoản thu chưa áp dụng (đã tính trong Thu, chờ hoàn):{" "}
                    <strong>{money(data.unappliedReceipts.amount)}</strong> /{" "}
                    {data.unappliedReceipts.count} khoản.
                  </p>
                )}
              </section>
            </div>
          )}
          {infoOpen && (
            <WorkspaceDialog
              title="Dữ liệu và bộ lọc áp dụng"
              onClose={() => setInfoOpen(false)}
            >
              <dl className="gm-facts">
                <div>
                  <dt>Đọc dữ liệu (observedAt)</dt>
                  <dd>{timestamp(data.observedAt)}</dd>
                </div>
                <div>
                  <dt>Phiên bản chỉ số</dt>
                  <dd>{data.metricVersion}</dd>
                </div>
                <div>
                  <dt>Loại dịch vụ</dt>
                  <dd>{kindLabel(data.filter.kind)}</dd>
                </div>
                <div>
                  <dt>Phương thức thu / chi</dt>
                  <dd>
                    {data.filter.paymentMethod} / {data.filter.payoutMethod}
                  </dd>
                </div>
              </dl>
              <p
                className="gm-form-note"
                style={{ marginTop: 12, marginBottom: 0 }}
              >
                Dòng tiền ghi nhận các khoản thực nhận và thực chi (thu trừ hoàn
                có thể âm). Xác minh muộn có thể làm thay đổi kỳ cũ khi tải lại.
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
        </>
      )}
      {view === "events" && (
        <form
          className="gm-filters gm-report-event-filters"
          role="search"
          aria-label="Lọc sự kiện nguồn"
          onSubmit={(event) => {
            event.preventDefault();
            setFilter({ ...filter, q: eventSearch.trim(), eventType, page: 1 });
          }}
        >
          <SearchField
            id="cash-event-search"
            label="Tìm mã hoặc ID nguồn"
            placeholder="Mã chứng từ, giao dịch hoặc đơn"
            value={eventSearch}
            maxLength={120}
            onChange={(event) => setEventSearch(event.target.value)}
          />
          <div>
            <label htmlFor="cash-event-type">Loại sự kiện</label>
            <select
              id="cash-event-type"
              value={eventType}
              onChange={(event) =>
                setEventType(event.target.value as CashFlowFilter["eventType"])
              }
            >
              <option value="ALL">Tất cả</option>
              <option value="RECEIPT">Thu</option>
              <option value="REFUND">Hoàn</option>
            </select>
          </div>
          <button type="submit" className="secondary">
            Tìm
          </button>
        </form>
      )}
      <div
        className={
          view === "events"
            ? "gm-viewport-list gm-desk-list gm-report-events"
            : undefined
        }
        ref={listRef}
        aria-busy={
          (view === "events" && (loading || (!data && !error))) || undefined
        }
      >
        {view === "events" && !error && (
          <>
            <div className="puzzler-scroll">
              {data && data.items.length === 0 && (
                <PuzzlerEmpty>
                  <p>Chưa có giao dịch trong kỳ.</p>
                </PuzzlerEmpty>
              )}
              <table className="puzzler-table" aria-label="Sự kiện nguồn">
                <PuzzlerColGroup widths={["28%", "21%", "17%", "24%", "10%"]} />
                <thead>
                  <tr>
                    <th>Loại</th>
                    <th>Ngày thực tế (VN)</th>
                    <th className="gm-num">Số tiền</th>
                    <th>Nguồn</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {data?.items.map((event) => (
                    <tr key={event.eventId}>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <StatusChip
                          tone={event.eventType === "RECEIPT" ? "good" : "warn"}
                        >
                          {event.eventType === "RECEIPT" ? "Thu" : "Hoàn"}
                        </StatusChip>{" "}
                        {kindLabel(event.kind)} ·{" "}
                        <span>{methodLabel(event.method)}</span>
                        {event.allocationStatus === "UNAPPLIED" && (
                          <>
                            {" "}
                            <StatusChip tone="warn">Chưa áp dụng</StatusChip>
                          </>
                        )}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {timestamp(event.occurredAt)}
                      </td>
                      <td className="gm-num">{money(event.amount)}</td>
                      <td>
                        {event.transactionCode ?? event.eventId}
                        {event.lateReceipt && " (thu muộn đơn hủy)"}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="gm-row-link"
                          aria-label={`Xem nguồn ${event.eventId}`}
                          onClick={() => setSelected(event)}
                        >
                          Xem <Icon name="next" />
                        </button>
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
              label="Phân trang sự kiện"
              onPage={paginate}
            />
          </>
        )}
      </div>
      {view === "events" && selected && (
        <WorkspaceDialog
          title={
            detail
              ? `Chi tiết · ${detail.event.transactionCode ?? detail.event.eventId}`
              : "Chi tiết sự kiện nguồn"
          }
          onClose={() => setSelected(null)}
        >
          {detailLoading && <p role="status">Đang tải nguồn…</p>}
          {detailError && (
            <p role="alert" className="gm-form-alert">
              {detailError}
            </p>
          )}
          {detail && (
            <>
              <dl className="gm-facts">
                <div>
                  <dt>Loại / Trạng thái</dt>
                  <dd>
                    {kindLabel(detail.event.kind)} · {detail.event.status}
                  </dd>
                </div>
                <div>
                  <dt>Số tiền</dt>
                  <dd>{money(detail.event.amount)}</dd>
                </div>
                <div>
                  <dt>Phương thức</dt>
                  <dd>{methodLabel(detail.event.method)}</dd>
                </div>
                <div>
                  <dt>Ngày thực tế (VN)</dt>
                  <dd>{timestamp(detail.event.occurredAt)}</dd>
                </div>
                <div>
                  <dt>Giao dịch</dt>
                  <dd>
                    {detail.event.transactionCode ??
                      detail.event.transactionId ??
                      "—"}
                  </dd>
                </div>
                <div>
                  <dt>Chứng từ</dt>
                  <dd>
                    {detail.event.invoiceCode ??
                      detail.event.invoiceId ??
                      "Chưa có"}
                  </dd>
                </div>
                <div>
                  <dt>Đơn hàng</dt>
                  <dd>
                    {detail.event.orderCode ?? detail.event.orderId ?? "—"}
                  </dd>
                </div>
                <div>
                  <dt>Phiếu trả</dt>
                  <dd>{detail.event.returnId ?? "—"}</dd>
                </div>
                {detail.event.paymentId && (
                  <div>
                    <dt>Mã khoản thu</dt>
                    <dd>{detail.event.paymentId}</dd>
                  </div>
                )}
                {detail.event.refundId && (
                  <div>
                    <dt>Mã khoản hoàn</dt>
                    <dd>{detail.event.refundId}</dd>
                  </div>
                )}
              </dl>
              {/* US-51: chi tiết nguồn là một lần đọc riêng, ghi rõ thời điểm quan sát, không coi là cùng snapshot với báo cáo. */}
              <p
                className="gm-form-note"
                style={{ marginTop: 12, marginBottom: 0 }}
              >
                Chi tiết đọc bằng request riêng, có snapshot riêng, observedAt:{" "}
                {timestamp(detail.observedAt)}.
              </p>
              {detail.event.lateReceipt && (
                <p
                  className="gm-form-note"
                  style={{ marginTop: 12, marginBottom: 0 }}
                >
                  Khoản thu muộn của đơn hủy.
                </p>
              )}
              {!!detail.event.warningCodes.length && (
                <p role="alert" className="gm-form-alert">
                  Nguồn cần đối chiếu: {detail.event.warningCodes.join(", ")}
                </p>
              )}
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 10,
                  marginTop: 14,
                }}
              >
                <OperationsRecordLink
                  record="transaction"
                  id={detail.event.transactionId}
                >
                  Mở giao dịch
                </OperationsRecordLink>
                <OperationsRecordLink
                  record="invoice"
                  id={detail.event.invoiceId}
                >
                  Xem chứng từ
                </OperationsRecordLink>
                <OperationsRecordLink record="order" id={detail.event.orderId}>
                  Mở đơn hàng
                </OperationsRecordLink>
                <OperationsRecordLink
                  record="return"
                  id={detail.event.returnId}
                >
                  Mở phiếu trả
                </OperationsRecordLink>
                <OperationsRecordLink
                  record="refund"
                  id={detail.event.refundId}
                >
                  Mở nghĩa vụ hoàn tiền
                </OperationsRecordLink>
              </div>
            </>
          )}
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => setSelected(null)}
            >
              Đóng
            </button>
          </div>
        </WorkspaceDialog>
      )}
    </>
  );
}
