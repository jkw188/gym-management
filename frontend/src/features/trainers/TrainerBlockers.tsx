// Tầng giao diện: các lịch còn lại khiến PT chưa thể ngừng hoạt động.
import { useEffect, useState } from 'react';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { useViewportList } from '../../components/useViewportList';
import { OperationsRecordLink } from '../auth/OperationsRecordLink';
import { trainersApi, type BlockerPage } from './trainers.api';

export const blockerNames = {
  BOOKING: "Lịch PT",
  SHIFT: "Ca làm việc",
  PUBLIC_SESSION: "Lớp miễn phí",
};
const dateTime = (value: string) =>
  new Date(value).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
// Danh sách lịch còn lại phải xử lý xong thì mới ngừng được PT.
export function TrainerBlockers({ trainerId }: { trainerId: string }) {
  const [page, setPage] = useState(1);
  const { listRef, limit, ready } = useViewportList(() => setPage(1), {
    rowHeight: 56,
    headerHeight: 39,
    section: true,
  });
  const [kind, setKind] = useState("");
  const [data, setData] = useState<BlockerPage>();
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const request =
      limit === undefined
        ? trainersApi.blockers(trainerId, page, kind, controller.signal)
        : trainersApi.blockers(trainerId, page, kind, controller.signal, limit);
    request
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setError(
            failure instanceof Error
              ? failure.message
              : "Không tải được trở ngại.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [trainerId, page, kind, revision, ready, limit]);
  return (
    <section aria-label="Trở ngại ngừng hoạt động">
      <h4>Trở ngại ngừng hoạt động</h4>
      <p>
        Hủy hỗ trợ lịch PT, xử lý lớp qua chức năng quản lý lớp và yêu cầu PT xử
        lý ca trước. Lịch đang diễn ra cần kết thúc theo quy định.
      </p>
      <p>Số liệu chỉ hỗ trợ lập kế hoạch; máy chủ kiểm tra lại khi lưu.</p>
      <label htmlFor="blocker-kind">Loại trở ngại</label>
      <select
        id="blocker-kind"
        value={kind}
        onChange={(e) => {
          setKind(e.target.value);
          setPage(1);
        }}
      >
        <option value="">Tất cả</option>
        {Object.entries(blockerNames).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <button type="button" onClick={() => setRevision((value) => value + 1)}>
        Tải lại trở ngại
      </button>
      <div
        className="gm-viewport-list"
        ref={listRef}
        aria-busy={loading || undefined}
      >
        {loading && (
          <p className="sr-only" role="status">
            Đang tải trở ngại…
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {!error && (
          <>
            <p style={{ minHeight: 20 }}>
              {data ? (
                <>
                  Lịch PT: {data.counts.BOOKING} · Ca: {data.counts.SHIFT} ·
                  Lớp: {data.counts.PUBLIC_SESSION}. Cập nhật{" "}
                  {dateTime(data.asOf)}.
                </>
              ) : (
                "\u00A0"
              )}
            </p>
            <div className="puzzler-scroll">
              {!loading && data?.items.length === 0 && (
                <PuzzlerEmpty>
                  <p>Không có trở ngại phù hợp.</p>
                </PuzzlerEmpty>
              )}
              <table className="puzzler-table puzzler-rows-56">
                <PuzzlerColGroup widths={["24%", "20%", "20%", "14%", "22%"]} />
                <thead>
                  <tr>
                    <th>Loại / mã</th>
                    <th>Bắt đầu</th>
                    <th>Kết thúc</th>
                    <th>Trạng thái</th>
                    <th>Xử lý</th>
                  </tr>
                </thead>
                <tbody>
                  {data?.items.map((item) => (
                    <tr key={`${item.kind}:${item.id}`}>
                      <td>
                        <strong>{blockerNames[item.kind]}</strong>
                        <small className="jk-table-date">{item.id}</small>
                      </td>
                      <td>{dateTime(item.startAt)}</td>
                      <td>{dateTime(item.endAt)}</td>
                      <td>{item.status}</td>
                      <td>
                        {item.kind === "BOOKING" ? (
                          <OperationsRecordLink
                            className="gm-row-link"
                            record="booking"
                            id={item.id}
                            newTab
                          >
                            Mở hủy hỗ trợ
                          </OperationsRecordLink>
                        ) : item.kind === "SHIFT" ? (
                          "Yêu cầu PT xử lý ca"
                        ) : (
                          "Xử lý qua quản lý lớp"
                        )}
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
              page={page}
              totalPages={data?.totalPages ?? 1}
              busy={loading || !data}
              label="Phân trang trở ngại"
              onPage={setPage}
            />
          </>
        )}
      </div>
    </section>
  );
}
