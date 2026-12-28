// Tầng giao diện: tải phiếu InBody lên, xem chỉ số đọc được và xác nhận.
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { aiError, chatError, chatbotApi, type BodyFields, type InBodyUpload } from './chatbot.api';
import { BodyForm } from './ConsultationForm';
import { previewPages, redactedFile } from './inbody-preview';

// Xem trước phiếu InBody và che phần thông tin riêng trước khi gửi.
function InBodyPreview({
  pages,
  editable,
  onRedact,
}: {
  pages: HTMLCanvasElement[];
  editable: boolean;
  onRedact: () => void;
}) {
  const [index, setIndex] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const page = pages[index];
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !page) return;
    canvas.width = page.width;
    canvas.height = page.height;
    canvas.getContext("2d")?.drawImage(page, 0, 0);
  }, [page]);
  const position = (event: PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(
        page.width,
        Math.max(0, ((event.clientX - box.left) * page.width) / box.width),
      ),
      y: Math.min(
        page.height,
        Math.max(0, ((event.clientY - box.top) * page.height) / box.height),
      ),
    };
  };
  if (!page) return null;
  return (
    <div className="chatbot-preview">
      {pages.length > 1 && (
        <label>
          Trang xem trước
          <select
            value={index}
            onChange={(event) => setIndex(Number(event.target.value))}
          >
            {pages.map((_, i) => (
              <option key={i} value={i}>
                {i + 1} / {pages.length}
              </option>
            ))}
          </select>
        </label>
      )}
      {editable && (
        <p>
          Kéo trên ảnh để tô đen vùng cần che. Để hoàn tác, chọn lại tệp gốc.
        </p>
      )}
      <canvas
        ref={canvasRef}
        aria-label={"Bản xem trước InBody trang " + (index + 1)}
        className={editable ? "chatbot-redact" : ""}
        onPointerDown={(event) => {
          if (!editable) return;
          start.current = position(event);
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerCancel={() => {
          start.current = null;
        }}
        onPointerUp={(event) => {
          if (!start.current || !editable) return;
          const end = position(event);
          const origin = start.current;
          start.current = null;
          if (Math.abs(end.x - origin.x) < 2 || Math.abs(end.y - origin.y) < 2)
            return;
          for (const canvas of [page, event.currentTarget]) {
            const context = canvas.getContext("2d");
            if (!context) continue;
            context.fillStyle = "#151a22";
            context.fillRect(
              origin.x,
              origin.y,
              end.x - origin.x,
              end.y - origin.y,
            );
          }
          onRedact();
        }}
      />
    </div>
  );
}

// Toàn bộ bước InBody: chọn file, che thông tin, gửi, xem chỉ số và xác nhận.
export function InBodyPanel({
  conversationId,
  uploads,
  selected,
  select,
  reload,
}: {
  conversationId: string;
  uploads: Pick<InBodyUpload, "id" | "state">[];
  selected?: string;
  select: (id?: string) => void;
  reload: () => Promise<void>;
}) {
  const [file, setFile] = useState<File>();
  const [pages, setPages] = useState<HTMLCanvasElement[]>([]);
  const [previewRevision, setPreviewRevision] = useState(0);
  const [redacted, setRedacted] = useState(false);
  const [dropPreview, setDropPreview] = useState(false);
  const [fileConsent, setFileConsent] = useState(false);
  const [upload, setUpload] = useState<InBodyUpload>();
  const [fields, setFields] = useState<BodyFields>({});
  const [ownData, setOwnData] = useState(false);
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState("");
  const requestKey = useRef("");
  const preparedFile = useRef<File>(undefined);
  const fileRevision = useRef(0);

  function apply(item: InBodyUpload) {
    setUpload(item);
    setFields(item.fields ?? {});
  }

  useEffect(() => {
    if (upload?.state !== "PROCESSING") return;
    const controller = new AbortController();
    let pollTimer: ReturnType<typeof setTimeout>;
    async function poll(id: string) {
      try {
        const item = await chatbotApi.getUpload(id, controller.signal);
        if (controller.signal.aborted) return;
        if (item.state === "PROCESSING")
          pollTimer = setTimeout(() => void poll(id), 1300);
        else {
          apply(item);
          await reload();
        }
      } catch (failure) {
        if (!controller.signal.aborted) setError(chatError(failure));
      }
    }
    pollTimer = setTimeout(() => void poll(upload.id), 900);
    return () => {
      controller.abort();
      clearTimeout(pollTimer);
    };
  }, [upload?.id, upload?.state, reload]);

  async function pick(next?: File) {
    const revision = ++fileRevision.current;
    requestKey.current = crypto.randomUUID();
    preparedFile.current = undefined;
    setFile(next);
    setUpload(undefined);
    setPages([]);
    setPreviewRevision(revision);
    setRedacted(false);
    setDropPreview(false);
    setFileConsent(false);
    setError("");
    setPreviewing(Boolean(next));
    if (!next) return;
    try {
      const nextPages = await previewPages(next);
      if (revision === fileRevision.current) setPages(nextPages);
    } catch {
      if (revision === fileRevision.current) {
        setFile(undefined);
        setError(
          "Không xem trước được tệp. Hãy chọn JPG, PNG hoặc PDF không có mật khẩu, tối đa 10 MB và 5 trang, hoặc nhập tay.",
        );
      }
    } finally {
      if (revision === fileRevision.current) setPreviewing(false);
    }
  }

  async function action(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (failure) {
      setError(chatError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="chatbot-section">
      <summary>Đọc ảnh hoặc PDF InBody</summary>
      <p>
        JPG, PNG hoặc PDF tối đa 10 MB và 5 trang. Tệp có thể chứa tên, mã hồ sơ
        hoặc thông tin khác. Bạn có thể che thông tin trên bản xem trước ngay
        trên thiết bị. Nếu không đọc được, hãy nhập chỉ số trong phần tư vấn cá
        nhân.
      </p>
      {uploads.length > 0 && (
        <label>
          Bản trích xuất đã lưu
          <select
            value={upload?.id ?? ""}
            disabled={busy}
            onChange={(event) => {
              const id = event.target.value;
              if (id)
                void action(async () => {
                  apply(await chatbotApi.getUpload(id));
                  setDropPreview(true);
                  setOwnData(false);
                });
              else {
                setUpload(undefined);
                setDropPreview(false);
              }
            }}
          >
            <option value="">Chọn bản trích xuất</option>
            {uploads.map((item, index) => (
              <option key={item.id} value={item.id}>
                Tệp {index + 1}
                {selected === item.id ? " – đang dùng" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Chọn tệp InBody
        <input
          type="file"
          accept="image/jpeg,image/png,application/pdf"
          disabled={busy}
          onChange={(event) => void pick(event.target.files?.[0])}
        />
      </label>
      {previewing && <p role="status">Đang tạo bản xem trước trên thiết bị…</p>}
      {pages.length > 0 && !dropPreview && (
        <InBodyPreview
          key={previewRevision}
          pages={pages}
          editable={!busy && !upload}
          onRedact={() => {
            setRedacted(true);
            setFileConsent(false);
            requestKey.current = crypto.randomUUID();
            preparedFile.current = undefined;
          }}
        />
      )}
      {file && pages.length > 0 && (
        <div className="chatbot-actions">
          <label className="chatbot-check">
            <input
              type="checkbox"
              checked={fileConsent}
              onChange={(event) => setFileConsent(event.target.checked)}
            />
            Tôi đồng ý gửi tệp này cho Gemini để đếm token và trích xuất nếu
            cần.
          </label>
          <button
            type="button"
            disabled={!fileConsent || busy}
            onClick={() =>
              void action(async () => {
                const body =
                  preparedFile.current ??
                  (redacted ? await redactedFile(file, pages) : file);
                preparedFile.current = body;
                const item = await chatbotApi.upload(
                  conversationId,
                  body,
                  requestKey.current,
                );
                setFile(undefined);
                setFileConsent(false);
                setOwnData(false);
                setDropPreview(false);
                apply(item);
                await reload();
              })
            }
          >
            Trích xuất chỉ số
          </button>
        </div>
      )}
      {upload?.state === "PROCESSING" && (
        <p role="status">Đang đọc tệp InBody…</p>
      )}
      {upload?.state === "FAILED" && (
        <p role="alert">
          {aiError(upload.errorCode)} Bạn có thể nhập số từ báo cáo bằng tay.
        </p>
      )}
      {upload?.state === "NEEDS_CONFIRMATION" && (
        <div className="chatbot-review">
          <h3>Đối chiếu chỉ số trước khi dùng</h3>
          <p>
            Chỉ số là ước tính từ thiết bị. Kiểm tra đúng lần đo, đơn vị và dấu
            thập phân.
          </p>
          {upload.warnings?.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
          {!!upload.evidence?.length && (
            <ul>
              {upload.evidence.map((item, index) => (
                <li key={index}>
                  Trang {item.page} · {item.label} · {item.value} {item.unit}
                </li>
              ))}
            </ul>
          )}
          <BodyForm fields={fields} change={setFields} />
          <label className="chatbot-check">
            <input
              type="checkbox"
              checked={ownData}
              onChange={(event) => setOwnData(event.target.checked)}
            />
            Đây là kết quả của tôi và tôi đã đối chiếu các chỉ số.
          </label>
          <button
            type="button"
            disabled={!ownData || busy}
            onClick={() =>
              void action(async () => {
                apply(
                  await chatbotApi.confirmUpload(
                    upload.id,
                    upload.version,
                    fields,
                  ),
                );
                select(upload.id);
                setPages([]);
                await reload();
              })
            }
          >
            Xác nhận chỉ số
          </button>
        </div>
      )}
      {upload?.state === "CONFIRMED" && (
        <p role="status">
          Bản InBody đã được xác nhận.
          <button
            className="chatbot-link-button"
            type="button"
            onClick={() =>
              select(selected === upload.id ? undefined : upload.id)
            }
          >
            {selected === upload.id ? "Bỏ chọn" : "Dùng bản này"}
          </button>
        </p>
      )}
      {upload && (
        <button
          className="chatbot-link-button"
          type="button"
          disabled={busy}
          onClick={() =>
            void action(async () => {
              await chatbotApi.deleteUpload(upload.id);
              if (selected === upload.id) select(undefined);
              setUpload(undefined);
              setPages([]);
              await reload();
            })
          }
        >
          Xóa bản InBody
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
