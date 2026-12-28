import {
  PuzzlerBlanks,
  PuzzlerColGroup,
  PuzzlerEmpty,
  PuzzlerPagination,
} from "../../components/Puzzler";
import { FilterBar } from "../../components/FilterBar";
import { WorkspaceDialog } from "../../components/WorkspaceDialog";
import { SearchField } from "../../components/SearchField";
import { StatusChip } from "../../components/StatusChip";
import { Icon } from "../../components/Icon";
import { useEffect, useRef, useState } from "react";
import {
  useViewportList,
  withListLimit,
} from "../../components/useViewportList";
import { TrainerForm } from "./TrainerForm";
import {
  trainersApi,
  type Trainer,
  type TrainerPage,
  type TrainerQuery,
  type TrainerSummary,
} from "./trainers.api";

export function TrainersPage() {
  const [query, setQuery] = useState<TrainerQuery>({ page: 1, limit: 20 });
  const [q, setQ] = useState("");
  const [draftStatus, setDraftStatus] = useState("");
  const [data, setData] = useState<TrainerPage<TrainerSummary>>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<Trainer | "new">();
  const [opening, setOpening] = useState(false);
  const [notice, setNotice] = useState("");
  const detailRequest = useRef<AbortController | null>(null);
  useEffect(() => () => detailRequest.current?.abort(), []);
  const { listRef, limit, ready } = useViewportList(
    () =>
      setQuery((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      ),
    { rowHeight: 42 },
  );
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    trainersApi
      .list(withListLimit(query, limit), controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setError(
            failure instanceof Error
              ? failure.message
              : "Không tải được hồ sơ PT.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, revision, ready, limit]);
  async function open(id: string) {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setOpening(true);
    setError("");
    setNotice("");
    try {
      const result = await trainersApi.detail(id, controller.signal);
      if (!controller.signal.aborted) setEditing(result);
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(
          failure instanceof Error ? failure.message : "Không tải được hồ sơ.",
        );
    } finally {
      if (!controller.signal.aborted) setOpening(false);
    }
  }
  return (
    <section className="auth-card">
      <h2>Quản lý huấn luyện viên</h2>
      {notice && <p role="status">{notice}</p>}
      {editing && (
        <WorkspaceDialog
          title={
            editing === "new"
              ? "Tạo hồ sơ PT"
              : `Chỉnh sửa hồ sơ PT · ${editing.fullName}`
          }
          onClose={() => setEditing(undefined)}
        >
          <TrainerForm
            key={editing === "new" ? "new" : editing.id}
            initial={editing === "new" ? undefined : editing}
            onClose={() => setEditing(undefined)}
            onSaved={() => {
              setEditing(undefined);
              setNotice("Đã lưu hồ sơ PT.");
              setRevision((value) => value + 1);
            }}
          />
        </WorkspaceDialog>
      )}
      <div className="gm-desk-list">
        <FilterBar
          onOpen={() => setDraftStatus(query.status ?? "")}
          onSubmit={(_, fromDialog) =>
            setQuery({
              ...query,
              q,
              status: fromDialog ? draftStatus : query.status,
              page: 1,
            })
          }
          search={
            <SearchField
              id="trainer-search"
              label="Tìm tên, số điện thoại hoặc chuyên môn"
              placeholder="Tên, SĐT hoặc chuyên môn"
              maxLength={120}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          }
          actions={
            <button
              type="button"
              className="gm-primary"
              disabled={opening}
              onClick={() => {
                setNotice("");
                setEditing("new");
              }}
            >
              Tạo hồ sơ PT
            </button>
          }
        >
          <div>
            <label htmlFor="trainer-filter-status">Lọc trạng thái PT</label>
            <select
              id="trainer-filter-status"
              value={draftStatus}
              onChange={(e) => setDraftStatus(e.target.value)}
            >
              <option value="">Tất cả</option>
              <option value="ACTIVE">Hoạt động</option>
              <option value="INACTIVE">Ngừng hoạt động</option>
            </select>
          </div>
        </FilterBar>
        <div
          className="gm-viewport-list"
          ref={listRef}
          aria-busy={loading || opening || undefined}
        >
          {(loading || opening) && (
            <p className="sr-only" role="status">
              Đang tải hồ sơ PT…
            </p>
          )}
          {error && (
            <>
              <p role="alert">{error}</p>
              <button onClick={() => setRevision((value) => value + 1)}>
                Thử lại
              </button>
            </>
          )}
          {!error && (
            <>
              <div className="puzzler-scroll">
                {!loading && data?.items.length === 0 && (
                  <PuzzlerEmpty>
                    <p>Chưa có hồ sơ PT phù hợp.</p>
                  </PuzzlerEmpty>
                )}
                <table className="puzzler-table">
                  <PuzzlerColGroup
                    widths={["24%", "30%", "20%", "13%", "13%"]}
                  />
                  <thead>
                    <tr>
                      <th>PT</th>
                      <th>Chuyên môn</th>
                      <th>Trạng thái</th>
                      <th>Phiên bản</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data?.items.map((trainer) => (
                      <tr key={trainer.id}>
                        <td>{trainer.fullName}</td>
                        <td>{trainer.specialty}</td>
                        <td>
                          <StatusChip
                            tone={
                              trainer.status === "ACTIVE" ? "good" : "neutral"
                            }
                          >
                            {trainer.status === "ACTIVE"
                              ? "Hoạt động"
                              : "Ngừng hoạt động"}
                          </StatusChip>
                        </td>
                        <td>{trainer.version}</td>
                        <td>
                          <button
                            type="button"
                            className="gm-row-link"
                            aria-label={`Xem / sửa ${trainer.fullName}`}
                            disabled={opening}
                            onClick={() => void open(trainer.id)}
                          >
                            Xem <Icon name="next" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    <PuzzlerBlanks
                      columns={5}
                      count={(limit ?? 5) - (data?.items.length ?? 0)}
                      loading={loading && !data}
                    />
                  </tbody>
                </table>
              </div>
              <PuzzlerPagination
                page={query.page}
                totalPages={data?.totalPages ?? 1}
                busy={loading || opening || !data}
                label="Phân trang huấn luyện viên"
                onPage={(page) => setQuery((current) => ({ ...current, page }))}
              />
            </>
          )}
        </div>
      </div>
    </section>
  );
}
