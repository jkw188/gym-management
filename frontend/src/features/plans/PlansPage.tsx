// Tầng giao diện – trang: Admin quản lý gói tập và chính sách chuyển đổi gói.
import { FilterBar } from '../../components/FilterBar';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { useEffect, useState } from 'react';
import { useViewportList } from '../../components/useViewportList';
import { ApiError } from '../../api/client';
import { CatalogError, catalogError, PlanForm } from './PlanForm';
import { PlanPicker, PolicyForm } from './PolicyForm';
import { loadSortedPlans, plansApi, type CatalogPage, type Plan, type PlanPolicy, type PlansQuery } from './plans.api';
import { formatVnd } from '../../utils/money';
import { shortId } from '../../utils/labels';
import { ruleLabel, usePlanNames } from './plan-names';
import { Icon } from '../../components/Icon';

// Trang danh mục gói, gồm hai tab: gói tập và chính sách chuyển đổi.
export function PlansPage() {
  const [tab, setTab] = useState<"plans" | "policies">("plans");
  const [query, setQuery] = useState<PlansQuery>({ page: 1, limit: 20 });
  const [q, setQ] = useState("");
  const [planFilters, setPlanFilters] = useState({ kind: "", status: "" });
  const [from, setFrom] = useState("");
  const [policyPage, setPolicyPage] = useState(1);
  const { listRef, limit, ready } = useViewportList(
    () => {
      setQuery((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      );
      setPolicyPage(1);
    },
    { rowHeight: 56, headerHeight: 39 },
  );
  const [allPlans, setAllPlans] = useState<Plan[]>();
  const [policies, setPolicies] = useState<CatalogPage<PlanPolicy>>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [revision, setRevision] = useState(0);
  const [editingPlan, setEditingPlan] = useState<Plan | "new">();
  const [editingPolicy, setEditingPolicy] = useState<PlanPolicy | "new">();
  const [notice, setNotice] = useState("");
  // Danh sách đã xếp sẵn; mỗi trang chỉ cắt ra đúng số dòng vừa màn hình.
  const pageSize = limit ?? query.limit;
  const planPages = Math.max(1, Math.ceil((allPlans?.length ?? 0) / pageSize));
  const planPage = Math.min(query.page, planPages);
  const visiblePlans = allPlans?.slice(
    (planPage - 1) * pageSize,
    planPage * pageSize,
  );
  const planName = usePlanNames(tab === "policies");
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const task =
      tab === "plans"
        ? loadSortedPlans(query, controller.signal).then((data) => {
            if (!controller.signal.aborted) setAllPlans(data);
          })
        : plansApi
            .policies(
              {
                page: policyPage,
                limit: limit ?? 20,
                fromPlanId: from || undefined,
              },
              controller.signal,
            )
            .then((data) => {
              if (!controller.signal.aborted) setPolicies(data);
            });
    task
      .catch((failure) => {
        if (!controller.signal.aborted) setError(catalogError(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [tab, query, policyPage, from, revision, ready, limit]);
  function saved() {
    setEditingPlan(undefined);
    setEditingPolicy(undefined);
    setNotice("Đã lưu danh mục.");
    setRevision((value) => value + 1);
  }
  const formOpen = Boolean(editingPlan || editingPolicy);
  const totalPages = tab === "plans" ? planPages : (policies?.totalPages ?? 1);
  const page = tab === "plans" ? planPage : policyPage;
  function go(next: number) {
    if (tab === "plans") setQuery({ ...query, page: next });
    else setPolicyPage(next);
  }
  return (
    <section className="auth-card plans-page">
      <h2>Danh mục gói tập và PT</h2>
      <div
        className="jk-desk-tabs"
        role="tablist"
        aria-label="Danh mục dịch vụ"
      >
        <button
          role="tab"
          aria-selected={tab === "plans"}
          disabled={formOpen}
          onClick={() => setTab("plans")}
        >
          Gói tập
        </button>
        <button
          role="tab"
          aria-selected={tab === "policies"}
          disabled={formOpen}
          onClick={() => setTab("policies")}
        >
          Chuyển đổi
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {editingPlan && (
        <WorkspaceDialog
          title={
            editingPlan === "new"
              ? "Tạo gói dịch vụ"
              : `Chỉnh sửa gói · ${editingPlan.code}`
          }
          onClose={() => setEditingPlan(undefined)}
        >
          <PlanForm
            key={editingPlan === "new" ? "new" : editingPlan.id}
            initial={editingPlan === "new" ? undefined : editingPlan}
            onClose={() => setEditingPlan(undefined)}
            onSaved={saved}
          />
        </WorkspaceDialog>
      )}
      {editingPolicy && (
        <WorkspaceDialog
          title={
            editingPolicy === "new"
              ? "Tạo chính sách chuyển đổi"
              : "Chỉnh sửa chính sách chuyển đổi"
          }
          onClose={() => setEditingPolicy(undefined)}
        >
          <PolicyForm
            key={editingPolicy === "new" ? "new-policy" : editingPolicy.id}
            initial={editingPolicy === "new" ? undefined : editingPolicy}
            onClose={() => setEditingPolicy(undefined)}
            onSaved={saved}
          />
        </WorkspaceDialog>
      )}
      <div className="gm-desk-list gm-plan-catalog">
        {tab === "plans" ? (
          <FilterBar
            onOpen={() =>
              setPlanFilters({
                kind: query.kind ?? "",
                status: query.status ?? "",
              })
            }
            onSubmit={(_, fromDialog) =>
              setQuery({
                ...query,
                ...(fromDialog ? planFilters : {}),
                q,
                page: 1,
              })
            }
            search={
              <SearchField
                id="plans-search"
                label="Tìm mã hoặc tên gói"
                placeholder="Mã hoặc tên gói"
                maxLength={120}
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            }
            actions={
              <>
                <button
                  type="button"
                  className="secondary"
                  title="Tải lại danh sách"
                  disabled={loading}
                  onClick={() => setRevision((value) => value + 1)}
                >
                  <Icon name="retry" label="Tải lại danh sách" />
                </button>
                <button
                  type="button"
                  className="gm-primary"
                  onClick={() => {
                    setNotice("");
                    setEditingPlan("new");
                  }}
                >
                  <Icon name="plus" />
                  Tạo gói
                </button>
              </>
            }
          >
            <div>
              <label htmlFor="plans-kind">Lọc loại gói</label>
              <select
                id="plans-kind"
                value={planFilters.kind}
                onChange={(e) =>
                  setPlanFilters({ ...planFilters, kind: e.target.value })
                }
              >
                <option value="">Tất cả</option>
                <option value="GYM">GYM</option>
                <option value="PT">PT</option>
              </select>
            </div>
            <div>
              <label htmlFor="plans-status">Lọc trạng thái</label>
              <select
                id="plans-status"
                value={planFilters.status}
                onChange={(e) =>
                  setPlanFilters({ ...planFilters, status: e.target.value })
                }
              >
                <option value="">Tất cả</option>
                <option value="ACTIVE">Đang bán</option>
                <option value="INACTIVE">Ngừng bán</option>
              </select>
            </div>
          </FilterBar>
        ) : (
          <FilterBar
            onSubmit={(event) => {
              event.preventDefault();
              setPolicyPage(1);
            }}
            actions={
              <>
                <button
                  type="button"
                  className="secondary"
                  title="Tải lại chính sách"
                  disabled={loading}
                  onClick={() => setRevision((value) => value + 1)}
                >
                  <Icon name="retry" label="Tải lại chính sách" />
                </button>
                <button
                  type="button"
                  className="gm-primary"
                  onClick={() => {
                    setNotice("");
                    setEditingPolicy("new");
                  }}
                >
                  <Icon name="plus" />
                  Tạo chính sách
                </button>
              </>
            }
          >
            <PlanPicker
              label="Lọc gói nguồn"
              value={from}
              onChange={(id) => {
                setFrom(id);
                setPolicyPage(1);
              }}
            />
            {from && (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setFrom("");
                  setPolicyPage(1);
                }}
              >
                Tất cả chính sách
              </button>
            )}
          </FilterBar>
        )}
        <div
          className="gm-viewport-list"
          ref={listRef}
          aria-busy={loading || undefined}
        >
          {loading && (
            <p className="sr-only" role="status">
              Đang tải danh mục…
            </p>
          )}
          <CatalogError error={error} />
          {error && (
            <button
              type="button"
              className="secondary"
              onClick={() => setRevision((value) => value + 1)}
            >
              <Icon name="retry" label="Thử lại" />
            </button>
          )}
          {!error && (
            <>
              {tab === "plans" && (
                <div className="puzzler-scroll">
                  {!loading && allPlans?.length === 0 && (
                    <PuzzlerEmpty>
                      <p>Chưa có dữ liệu phù hợp.</p>
                    </PuzzlerEmpty>
                  )}
                  <table className="puzzler-table puzzler-rows-56">
                    <caption className="sr-only">Danh sách gói</caption>
                    <PuzzlerColGroup
                      widths={["21%", "8%", "14%", "13%", "23%", "12%", "9%"]}
                    />
                    <thead>
                      <tr>
                        <th>Mã / tên</th>
                        <th>Loại</th>
                        <th>Thời hạn / quota</th>
                        <th>Giá VND</th>
                        <th>Quyền lợi</th>
                        <th>Trạng thái</th>
                        <th>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visiblePlans?.map((plan) => (
                        <tr key={plan.id}>
                          <td>
                            <strong>{plan.code}</strong>
                            <small className="jk-table-date">{plan.name}</small>
                          </td>
                          <td>{plan.kind}</td>
                          <td>
                            {plan.durationDays} ngày
                            {plan.kind === "PT"
                              ? ` / ${plan.sessionsQuota} buổi`
                              : ""}
                          </td>
                          <td>{formatVnd(plan.price)}</td>
                          <td className="plan-benefits" title={plan.benefits}>
                            {plan.benefits}
                          </td>
                          <td>
                            <StatusChip
                              tone={
                                plan.status === "ACTIVE" ? "good" : "neutral"
                              }
                            >
                              {plan.status === "ACTIVE"
                                ? "Đang bán"
                                : "Ngừng bán"}
                            </StatusChip>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="gm-row-link"
                              aria-label={`Sửa / đổi trạng thái ${plan.code}`}
                              onClick={() => {
                                setNotice("");
                                setEditingPlan(plan);
                              }}
                            >
                              Sửa <Icon name="next" />
                            </button>
                          </td>
                        </tr>
                      ))}
                      <PuzzlerBlanks
                        columns={7}
                        count={(limit ?? 5) - (visiblePlans?.length ?? 0)}
                        loading={loading && !allPlans}
                      />
                    </tbody>
                  </table>
                </div>
              )}
              {tab === "policies" && (
                <div className="puzzler-scroll">
                  {!loading && policies?.items.length === 0 && (
                    <PuzzlerEmpty>
                      <p>Chưa có dữ liệu phù hợp.</p>
                    </PuzzlerEmpty>
                  )}
                  <table className="puzzler-table puzzler-rows-56">
                    <caption className="sr-only">Chính sách chuyển đổi</caption>
                    <PuzzlerColGroup widths={["36%", "32%", "18%", "14%"]} />
                    <thead>
                      <tr>
                        <th>Gói nguồn → đích</th>
                        <th>Công thức / ghi chú</th>
                        <th>Trạng thái</th>
                        <th>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {policies?.items.map((policy) => (
                        <tr key={policy.id}>
                          <td>
                            <strong>
                              {planName(policy.fromPlanId)} →{" "}
                              {planName(policy.toPlanId)}
                            </strong>
                            <small className="jk-table-date" title={policy.id}>
                              Mã {shortId(policy.id)}
                            </small>
                          </td>
                          <td>
                            {ruleLabel(policy.ruleCode)}
                            {policy.note ? (
                              <small className="jk-table-date">
                                {policy.note}
                              </small>
                            ) : null}
                          </td>
                          <td>
                            <StatusChip
                              tone={
                                policy.status === "ACTIVE" ? "good" : "neutral"
                              }
                            >
                              {policy.status === "ACTIVE"
                                ? "Đang áp dụng"
                                : "Ngừng áp dụng"}
                            </StatusChip>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="gm-row-link"
                              aria-label={`Sửa chính sách ${policy.id}`}
                              onClick={() => setEditingPolicy(policy)}
                            >
                              Sửa <Icon name="next" />
                            </button>
                          </td>
                        </tr>
                      ))}
                      <PuzzlerBlanks
                        columns={4}
                        count={(limit ?? 5) - (policies?.items.length ?? 0)}
                        loading={loading && !policies}
                      />
                    </tbody>
                  </table>
                </div>
              )}
              <PuzzlerPagination
                page={page}
                totalPages={totalPages}
                busy={loading}
                label={
                  tab === "plans"
                    ? "Phân trang gói tập"
                    : "Phân trang chính sách"
                }
                onPage={go}
              />
            </>
          )}
        </div>
      </div>
    </section>
  );
}
