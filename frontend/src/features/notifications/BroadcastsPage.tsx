// Tầng giao diện – trang: Admin soạn, xem trước, gửi và tra cứu thông báo chung.
import { FilterBar } from '../../components/FilterBar';
import { Icon } from '../../components/Icon';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useViewportList, withListLimit } from '../../components/useViewportList';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { useAuth } from '../auth/AuthProvider';
import { roleNames } from '../auth/auth.routes';
import type { RoleCode } from '../auth/auth.types';
import { broadcastsApi as api, pendingBroadcast, type BroadcastDetail, type BroadcastPage, type BroadcastPreview, type BroadcastSent } from './broadcasts.api';

const date = (value: string) =>
  new Date(value).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
const issue = (failure: unknown) =>
  failure instanceof Error ? failure.message : "Chưa thể thực hiện thao tác";

// Vỏ ngoài: đổi tài khoản thì dựng lại màn hình từ đầu.
export function BroadcastsPage() {
  const { user } = useAuth();
  const { id } = useParams();
  const location = useLocation();
  // Đổi account thì bỏ dữ liệu và kết quả về muộn của phiên cũ.
  return (
    <BroadcastScreen
      key={user?.id ?? ""}
      actorId={user?.id ?? ""}
      routeId={id}
      routeCreate={location.pathname.endsWith("/new")}
    />
  );
}

// Nội dung trang thông báo chung: danh sách, soạn, xem trước và gửi.
function BroadcastScreen({
  actorId,
  routeId,
  routeCreate,
}: {
  actorId: string;
  routeId?: string;
  routeCreate: boolean;
}) {
  const navigate = useNavigate();
  const [composeOpen, setComposeOpen] = useState(routeCreate);
  const [selectedId, setSelectedId] = useState<string | null>(routeId ?? null);
  const [restored, setRestored] = useState(() =>
    routeCreate ? pendingBroadcast.read(actorId) : null,
  );
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState<"ALL_ACTIVE" | "ROLES">(
    "ALL_ACTIVE",
  );
  const [roles, setRoles] = useState<RoleCode[]>([]);
  const [preview, setPreview] = useState<BroadcastPreview>();
  const [now, setNow] = useState(Date.now());
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState("");
  const [composePending, setComposePending] = useState(false);
  const [composeError, setComposeError] = useState("");
  const [unknown, setUnknown] = useState(Boolean(restored));
  const [detail, setDetail] = useState<BroadcastDetail>();
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [detailRevision, setDetailRevision] = useState(0);
  const [data, setData] = useState<BroadcastPage>();
  const [query, setQuery] = useState({
    q: "",
    status: "",
    fromDate: "",
    toDate: "",
    page: 1,
    limit: 20,
  });
  const [filters, setFilters] = useState(query);
  const { listRef, limit, ready } = useViewportList(
    () =>
      setQuery((current) =>
        current.page === 1 ? current : { ...current, page: 1 },
      ),
    { rowHeight: 42, headerHeight: 39 },
  );
  const [revision, setRevision] = useState(0);
  const busy = useRef(false);
  const alive = useRef(true);
  const command = useRef(restored);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (routeCreate) {
      const saved = pendingBroadcast.read(actorId);
      setRestored(saved);
      command.current = saved;
      setUnknown(Boolean(saved));
      setComposeOpen(true);
      setSelectedId(null);
    } else if (routeId) {
      setSelectedId(routeId);
      setComposeOpen(false);
    }
  }, [actorId, routeCreate, routeId]);

  useEffect(() => {
    if (!preview && detail?.status !== "PREVIEW") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [preview, detail]);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setListLoading(true);
    setListError("");
    api
      .list(withListLimit(query, limit), controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setListError(issue(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setListLoading(false);
      });
    return () => controller.abort();
  }, [query, revision, ready, limit]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(undefined);
      setDetailError("");
      setDetailLoading(false);
      return;
    }
    const controller = new AbortController();
    setDetail(undefined);
    setDetailError("");
    setDetailLoading(true);
    api
      .detail(selectedId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setDetail(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setDetailError(issue(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [selectedId, detailRevision]);

  function openCompose() {
    const saved = pendingBroadcast.read(actorId);
    setRestored(saved);
    command.current = saved;
    setUnknown(Boolean(saved));
    setTitle("");
    setBody("");
    setAudience("ALL_ACTIVE");
    setRoles([]);
    setPreview(undefined);
    setComposeError("");
    setSelectedId(null);
    setComposeOpen(true);
  }

  function closeCompose() {
    if (composePending || unknown) return;
    setComposeOpen(false);
    setComposeError("");
    setPreview(undefined);
    if (routeCreate) navigate("/admin/notifications", { replace: true });
  }

  function closeDetail() {
    setSelectedId(null);
    setDetail(undefined);
    setDetailError("");
    if (routeId) navigate("/admin/notifications", { replace: true });
  }

  function edit() {
    if (unknown) return;
    setPreview(undefined);
    command.current = null;
    setComposeError("");
  }

  async function showPreview(event: FormEvent) {
    event.preventDefault();
    if (busy.current || unknown) return;
    busy.current = true;
    setComposePending(true);
    setComposeError("");
    setPreview(undefined);
    try {
      const result = await api.preview({
        audience,
        ...(audience === "ROLES" ? { roles } : {}),
        title,
        body,
      });
      if (alive.current) {
        setPreview(result);
        setNow(Date.now());
      }
    } catch (failure) {
      if (alive.current) setComposeError(issue(failure));
    } finally {
      busy.current = false;
      if (alive.current) setComposePending(false);
    }
  }

  function finish(result: BroadcastSent) {
    if (!alive.current) return;
    command.current = null;
    pendingBroadcast.clear();
    setUnknown(false);
    setComposeOpen(false);
    setPreview(undefined);
    setComposeError("");
    setRevision((value) => value + 1);
    setSelectedId(result.broadcastId);
    setDetailRevision((value) => value + 1);
    if (routeCreate) navigate("/admin/notifications", { replace: true });
  }

  async function send(resolve = false) {
    if (busy.current || (!preview && !command.current)) return;
    if (!command.current) {
      if (
        !preview ||
        Date.parse(preview.expiresAt) <= Date.now() ||
        preview.recipientCount === 0
      )
        return;
      command.current = {
        id: preview.previewId,
        version: preview.version,
        key: crypto.randomUUID(),
      };
      pendingBroadcast.save(actorId, command.current);
    }
    const current = command.current;
    busy.current = true;
    setComposePending(true);
    setComposeError("");
    try {
      finish(
        resolve
          ? (await api.lookup(current.key)).responseBody
          : await api.send(current.id, current.version, current.key),
      );
    } catch (failure) {
      if (!alive.current) return;
      setComposeError(issue(failure));
      if (resolve) return; // 404 lookup chưa chứng minh request gốc thất bại.
      const uncertain =
        !(failure instanceof ApiError) ||
        failure.status === undefined ||
        failure.status >= 500;
      setUnknown(uncertain);
      if (!uncertain) {
        command.current = null;
        pendingBroadcast.clear();
        setPreview(undefined);
      }
    } finally {
      busy.current = false;
      if (alive.current) setComposePending(false);
    }
  }

  const expired = preview ? Date.parse(preview.expiresAt) <= now : false;

  return (
    <section className="auth-card gm-broadcast">
      <h2>Lịch sử thông báo nhóm</h2>
      {listError && <p role="alert">{listError}</p>}
      {listLoading && (
        <p className="sr-only" role="status">
          Đang tải…
        </p>
      )}

      <div className="gm-desk-list">
        <FilterBar
          onOpen={() => setFilters((current) => ({ ...query, q: current.q }))}
          onSubmit={() =>
            setQuery({ ...filters, q: filters.q.trim(), page: 1 })
          }
          search={
            <SearchField
              label="Tìm thông báo"
              placeholder="Tiêu đề hoặc nội dung thông báo"
              maxLength={120}
              value={filters.q}
              onChange={(event) =>
                setFilters({ ...filters, q: event.target.value })
              }
            />
          }
          actions={
            <>
              <button
                type="button"
                className="secondary"
                disabled={listLoading}
                onClick={() => setRevision((value) => value + 1)}
              >
                <Icon name="retry" label="Tải lại" />
              </button>
              <button
                type="button"
                className="gm-primary"
                onClick={openCompose}
              >
                <Icon name="plus" />
                Soạn thông báo
              </button>
            </>
          }
        >
          <label>
            Trạng thái
            <select
              value={filters.status}
              onChange={(event) =>
                setFilters({ ...filters, status: event.target.value })
              }
            >
              <option value="">Tất cả</option>
              <option value="PREVIEW">Bản xem trước</option>
              <option value="SENT">Đã gửi</option>
            </select>
          </label>
          <label>
            Từ ngày
            <input
              type="date"
              value={filters.fromDate}
              onChange={(event) =>
                setFilters({ ...filters, fromDate: event.target.value })
              }
            />
          </label>
          <label>
            Đến ngày
            <input
              type="date"
              value={filters.toDate}
              onChange={(event) =>
                setFilters({ ...filters, toDate: event.target.value })
              }
            />
          </label>
        </FilterBar>
        <div
          className="gm-viewport-list"
          ref={listRef}
          aria-busy={listLoading || undefined}
        >
          {!listError && (
            <>
              <div className="puzzler-scroll">
                {!listLoading && data?.items.length === 0 && (
                  <PuzzlerEmpty>
                    <p>Chưa có thông báo trong kỳ.</p>
                  </PuzzlerEmpty>
                )}
                <table className="puzzler-table">
                  <PuzzlerColGroup
                    widths={["32%", "22%", "16%", "19%", "11%"]}
                  />
                  <thead>
                    <tr>
                      <th>Tiêu đề</th>
                      <th>Nhóm nhận</th>
                      <th>Trạng thái</th>
                      <th>Tạo lúc</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data?.items.map((row) => (
                      <tr key={row.broadcastId}>
                        <td>{row.title}</td>
                        <td>
                          {row.audienceSummary} ({row.recipientCount})
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <StatusChip
                            tone={row.status === "SENT" ? "good" : "warn"}
                          >
                            {row.status === "SENT" ? "Đã gửi" : "Bản xem trước"}
                          </StatusChip>
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {date(row.createdAt)}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="gm-row-link"
                            aria-label={`Xem thông báo ${row.title}`}
                            onClick={() => setSelectedId(row.broadcastId)}
                          >
                            Xem <Icon name="next" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    <PuzzlerBlanks
                      columns={5}
                      count={(limit ?? 5) - (data?.items.length ?? 0)}
                      loading={listLoading && !data}
                    />
                  </tbody>
                </table>
              </div>
              <PuzzlerPagination
                page={data?.page ?? query.page}
                totalPages={data?.totalPages ?? 1}
                label="Phân trang thông báo nhóm"
                busy={listLoading || !data}
                onPage={(page) => setQuery({ ...query, page })}
              />
            </>
          )}
        </div>
      </div>

      {composeOpen && (
        <WorkspaceDialog
          wide
          title="Soạn thông báo nhóm"
          busy={composePending || unknown}
          onClose={closeCompose}
        >
          {composeError && (
            <p role="alert" className="gm-form-alert">
              {composeError}
            </p>
          )}
          <div className="gm-dialog-split">
            <form
              className="gm-dialog-col"
              onSubmit={(event) => void showPreview(event)}
            >
              <fieldset
                className="gm-form-grid"
                disabled={composePending || unknown}
              >
                <legend className="sr-only">Nội dung và nhóm nhận</legend>
                <label>
                  Nhóm nhận
                  <select
                    value={audience}
                    onChange={(event) => {
                      setAudience(event.target.value as typeof audience);
                      edit();
                    }}
                  >
                    <option value="ALL_ACTIVE">Tất cả tài khoản ACTIVE</option>
                    <option value="ROLES">Theo vai trò</option>
                  </select>
                </label>
                <label>
                  Tiêu đề
                  <input
                    required
                    maxLength={190}
                    placeholder="Nhập tiêu đề thông báo"
                    value={title}
                    onChange={(event) => {
                      setTitle(event.target.value);
                      edit();
                    }}
                  />
                </label>
                {audience === "ROLES" && (
                  <div className="gm-form-wide gm-broadcast-roles">
                    {(
                      ["ADMIN", "STAFF", "TRAINER", "MEMBER"] as RoleCode[]
                    ).map((role) => (
                      <label
                        key={role}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          fontWeight: 500,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={roles.includes(role)}
                          onChange={(event) => {
                            setRoles(
                              event.target.checked
                                ? [...roles, role]
                                : roles.filter((value) => value !== role),
                            );
                            edit();
                          }}
                        />
                        {roleNames[role]}
                      </label>
                    ))}
                  </div>
                )}
                <label className="gm-form-wide">
                  Nội dung
                  <textarea
                    required
                    rows={5}
                    maxLength={2000}
                    placeholder="Nhập nội dung gửi tới người nhận..."
                    value={body}
                    onChange={(event) => {
                      setBody(event.target.value);
                      edit();
                    }}
                  />
                </label>
              </fieldset>
              <div className="jk-dialog-actions" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="secondary"
                  disabled={composePending || unknown}
                  onClick={closeCompose}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="gm-primary"
                  disabled={
                    composePending ||
                    unknown ||
                    (audience === "ROLES" && roles.length === 0)
                  }
                >
                  {composePending && !preview
                    ? "Đang tạo xem trước…"
                    : "Xem trước"}
                </button>
              </div>
            </form>

            <div className="gm-dialog-col">
              <div
                className="gm-form-meta"
                style={{ marginBottom: 0, height: "100%" }}
              >
                <h3
                  style={{ margin: "0 0 10px", fontSize: 13, color: "#142f53" }}
                >
                  Xem trước & xác nhận gửi
                </h3>
                {!preview && !unknown && (
                  <p className="gm-form-note" style={{ margin: 0 }}>
                    Điền thông tin bên trái và nhấn <strong>Xem trước</strong>{" "}
                    để kiểm tra số lượng người nhận trước khi gửi.
                  </p>
                )}
                {preview && (
                  <>
                    <dl className="gm-facts">
                      <div>
                        <dt>Nhóm nhận</dt>
                        <dd>{preview.audienceSummary}</dd>
                      </div>
                      <div>
                        <dt>Số người nhận</dt>
                        <dd>{preview.recipientCount} tài khoản ACTIVE</dd>
                      </div>
                      <div>
                        <dt>Ảnh chụp</dt>
                        <dd>{date(preview.snapshotAt)}</dd>
                      </div>
                      <div>
                        <dt>Hết hạn xem trước</dt>
                        <dd>{date(preview.expiresAt)}</dd>
                      </div>
                    </dl>
                    <div
                      style={{
                        marginTop: 10,
                        padding: "10px 12px",
                        borderRadius: 10,
                        background: "#fff",
                        border: "1px solid #e2eaf4",
                      }}
                    >
                      <strong
                        style={{
                          display: "block",
                          marginBottom: 4,
                          fontSize: 13,
                          color: "#142f53",
                        }}
                      >
                        {preview.title}
                      </strong>
                      <p
                        style={{
                          margin: 0,
                          whiteSpace: "pre-wrap",
                          fontSize: 12.5,
                          color: "#334d6e",
                          lineHeight: 1.5,
                        }}
                      >
                        {preview.body}
                      </p>
                    </div>
                    {expired && (
                      <p
                        role="alert"
                        className="gm-form-alert"
                        style={{ marginTop: 10 }}
                      >
                        Bản xem trước đã hết hạn. Hãy nhấn Xem trước lại.
                      </p>
                    )}
                    {preview.recipientCount === 0 && (
                      <p
                        role="alert"
                        className="gm-form-alert"
                        style={{ marginTop: 10 }}
                      >
                        Nhóm nhận rỗng. Chưa thể gửi.
                      </p>
                    )}
                    {!unknown && (
                      <div
                        className="jk-dialog-actions"
                        style={{ marginTop: 12 }}
                      >
                        <button
                          type="button"
                          className="gm-primary"
                          disabled={
                            composePending || expired || !preview.recipientCount
                          }
                          onClick={() => void send()}
                        >
                          {composePending ? "Đang gửi…" : "Xác nhận gửi"}
                        </button>
                      </div>
                    )}
                  </>
                )}
                {unknown && (
                  <div
                    role="status"
                    className="gm-form-alert"
                    style={{ marginTop: 10 }}
                  >
                    <p style={{ margin: "0 0 8px" }}>
                      Chưa xác định kết quả. Giữ nguyên yêu cầu để tra cứu hoặc
                      thử lại cùng khóa.
                    </p>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="secondary"
                        disabled={composePending}
                        onClick={() => void send(true)}
                      >
                        Tra cứu kết quả
                      </button>
                      <button
                        type="button"
                        className="gm-primary"
                        disabled={composePending}
                        onClick={() => void send()}
                      >
                        Thử lại cùng khóa
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </WorkspaceDialog>
      )}

      {selectedId && (
        <WorkspaceDialog
          wide
          title={detail ? detail.title : "Chi tiết thông báo nhóm"}
          busy={detailLoading}
          onClose={closeDetail}
        >
          {detailError && (
            <div role="alert" className="gm-form-alert">
              <p>{detailError}</p>
              <button
                type="button"
                className="secondary"
                onClick={() => setDetailRevision((value) => value + 1)}
              >
                Thử lại
              </button>
            </div>
          )}
          {detailLoading && !detail && (
            <p role="status">Đang tải chi tiết thông báo…</p>
          )}
          {detail && (
            <>
              <dl className="gm-facts gm-facts-3">
                <div>
                  <dt>Trạng thái</dt>
                  <dd>
                    <StatusChip
                      tone={detail.status === "SENT" ? "good" : "warn"}
                    >
                      {detail.status === "SENT" ? "Đã gửi" : "Bản xem trước"}
                    </StatusChip>
                  </dd>
                </div>
                <div>
                  <dt>Nhóm nhận</dt>
                  <dd>{detail.audienceSummary}</dd>
                </div>
                <div>
                  <dt>Phát hành (Dispatch)</dt>
                  <dd>{detail.dispatchStatus ?? "Chưa phát hành"}</dd>
                </div>
                <div>
                  <dt>Ảnh chụp / Đã lưu</dt>
                  <dd>
                    {detail.counts.snapshot} / {detail.counts.sent}
                  </dd>
                </div>
                <div>
                  <dt>Đã nhận (ack) / Đã đọc</dt>
                  <dd>
                    {detail.counts.delivered} / {detail.counts.read}
                  </dd>
                </div>
                <div>
                  <dt>Số liệu tại</dt>
                  <dd>{date(detail.asOf)}</dd>
                </div>
                {detail.status === "PREVIEW" && (
                  <div className="gm-facts-wide">
                    <dt>Hết hạn xem trước</dt>
                    <dd>
                      {date(detail.expiresAt)} ·{" "}
                      {Date.parse(detail.expiresAt) <= now
                        ? "Đã hết hạn"
                        : "Còn hiệu lực"}
                    </dd>
                  </div>
                )}
              </dl>
              <div
                className="gm-form-meta"
                style={{ marginTop: 12, marginBottom: 0 }}
              >
                <strong
                  style={{
                    display: "block",
                    marginBottom: 6,
                    fontSize: 13,
                    color: "#142f53",
                  }}
                >
                  Nội dung thông báo
                </strong>
                <p
                  style={{
                    margin: 0,
                    whiteSpace: "pre-wrap",
                    fontSize: 13,
                    color: "#294669",
                    lineHeight: 1.55,
                  }}
                >
                  {detail.body}
                </p>
              </div>
              {detail.status === "SENT" && (
                <p className="gm-form-note" style={{ marginTop: 10 }}>
                  Đã lưu cho {detail.recipientCount} tài khoản. Trạng thái DONE
                  chỉ xác nhận hoàn tất lượt dispatch.
                </p>
              )}
            </>
          )}
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              disabled={detailLoading}
              onClick={() => setDetailRevision((value) => value + 1)}
            >
              <Icon name="retry" label="Tải lại" />
              Tải lại
            </button>
            <button type="button" className="gm-primary" onClick={openCompose}>
              <Icon name="plus" />
              Soạn thông báo
            </button>
            <button type="button" className="secondary" onClick={closeDetail}>
              Đóng
            </button>
          </div>
        </WorkspaceDialog>
      )}
    </section>
  );
}
