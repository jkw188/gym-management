import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { ApiError } from "../../api/client";
import { formatVnd } from "../../utils/money";
import { useAuth } from "../auth/AuthProvider";
import { AuthChecking, LogoutPending } from "../auth/AuthRoutes";
import {
  aiError,
  chatError,
  chatbotApi,
  CONSENT_VERSION,
  type ChatConsent,
  type Conversation,
  type ConversationSummary,
  type ProfileFields,
  type Turn,
} from "./chatbot.api";
import { ConsultationForm } from "./ConsultationForm";
import { InBodyPanel } from "./InBodyPanel";
import "./chatbot.css";

const initialConsent: ChatConsent = {
  version: CONSENT_VERSION,
  history: true,
  personalData: false,
  saveProfile: false,
};
const dateFormat = new Intl.DateTimeFormat("vi-VN", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Ho_Chi_Minh",
});
const uuid = /^[a-f0-9-]{36}$/i;
const prompts = [
  "Lập lịch tập tăng cơ",
  "Gói gym nào hợp người mới?",
  "Ăn uống khi tập gym thế nào?",
];

function Icon({
  name,
}: {
  name: "chat" | "close" | "send" | "history" | "plus" | "sliders";
}) {
  const paths = {
    chat: "M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3.5A7.5 7.5 0 1 1 20 11.5Z M9 11.5h.01 M12.5 11.5h.01 M16 11.5h.01",
    close: "m6 6 12 12M18 6 6 18",
    send: "M4 4l16 8-16 8 3-8-3-8Zm3 8h13",
    history: "M4 12a8 8 0 1 0 2-5.3L4 9m0-4v4h4m4-1v4l3 2",
    plus: "M12 5v14M5 12h14",
    sliders: "M5 7h14M5 17h14M9 4v6m6 4v6",
  };
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

function TypingIndicator() {
  return (
    <div
      className="chatbot-reply chatbot-typing"
      role="status"
      aria-label="Trợ lý Gym đang soạn tin nhắn"
    >
      <i aria-hidden="true" />
      <i aria-hidden="true" />
      <i aria-hidden="true" />
    </div>
  );
}

function ChatTurn({
  turn,
  ask,
}: {
  turn: Turn;
  ask: (question: string) => void;
}) {
  const reply = turn.result;
  return (
    <article className="chatbot-turn">
      <p className="chatbot-question">{turn.message}</p>
      {turn.state === "PROCESSING" ? (
        <TypingIndicator />
      ) : (
        <div className="chatbot-reply">
          {turn.state === "FAILED" && (
            <p role="status">
              {aiError(turn.errorCode)} Mã tra cứu {turn.runId}.
            </p>
          )}
          {turn.state === "UNKNOWN" && (
            <p role="status">
              Chưa xác định được kết quả. Lượt này sẽ không được gửi lại tự
              động. Mã tra cứu {turn.runId}.
            </p>
          )}
          {reply && (
            <>
              <p>{reply.answer}</p>
              {reply.trainingPlan && (
                <div className="chatbot-training">
                  <h3>
                    {reply.trainingPlan.goal} · {reply.trainingPlan.daysPerWeek}{" "}
                    buổi/tuần
                  </h3>
                  <p>
                    {reply.trainingPlan.equipment}{" "}
                    {reply.trainingPlan.assumptions.join(" ")}
                  </p>
                  {reply.trainingPlan.schedule.map((session, index) => (
                    <details key={index} open={index === 0}>
                      <summary>
                        Buổi {index + 1} · {session.title}
                      </summary>
                      <ul>
                        {session.exercises.map((exercise) => {
                          const [reps, perSide] =
                            exercise.reps.split(" mỗi bên");
                          const repetitionLabel =
                            perSide === undefined
                              ? reps + " lần"
                              : reps + " lần mỗi bên";
                          return (
                            <li key={exercise.name}>
                              {exercise.name} · {exercise.sets} hiệp ×{" "}
                              {repetitionLabel}
                            </li>
                          );
                        })}
                      </ul>
                    </details>
                  ))}
                  <details>
                    <summary>Cách tập và tăng dần</summary>
                    <ul>
                      {reply.trainingPlan.adjustments.map((note) => (
                        <li key={note}>{note}</li>
                      ))}
                    </ul>
                  </details>
                </div>
              )}
              {reply.foodReferences?.map(({ fdcId, name, state, per100g }) => (
                <div className="chatbot-training" key={fdcId}>
                  <h3>{name} · trên 100 g</h3>
                  <p>{state}</p>
                  <p>
                    {per100g.energyKcal.toLocaleString("vi-VN")} kcal ·{" "}
                    {per100g.proteinG.toLocaleString("vi-VN")} g đạm ·{" "}
                    {per100g.carbohydrateG.toLocaleString("vi-VN")} g
                    carbohydrate · {per100g.fatG.toLocaleString("vi-VN")} g béo
                    {per100g.fiberG !== undefined &&
                      " · " + per100g.fiberG.toLocaleString("vi-VN") + " g xơ"}
                  </p>
                </div>
              ))}
              {reply.recommendations.length > 0 && (
                <div className="chatbot-plans">
                  {reply.recommendations.map((plan) => (
                    <article key={plan.id}>
                      <h3>{plan.name}</h3>
                      <p>
                        {formatVnd(plan.price)} · {plan.durationDays} ngày
                        {plan.kind === "PT" &&
                          " · " + plan.sessionsQuota + " buổi PT"}
                      </p>
                      <p>{plan.benefits}</p>
                      <p>{plan.reason}</p>
                      <p>{plan.tradeOff}</p>
                      <Link to={plan.href}>Xem và đăng ký gói</Link>
                    </article>
                  ))}
                </div>
              )}
              {reply.nutritionEstimate && (
                <div className="chatbot-estimate">
                  <strong>
                    Năng lượng nghỉ ước tính{" "}
                    {reply.nutritionEstimate.restingEnergyKcal.toLocaleString(
                      "vi-VN",
                    )}{" "}
                    kcal/ngày
                  </strong>
                  {reply.nutritionEstimate.assumptions.map((item) => (
                    <p key={item}>{item}</p>
                  ))}
                  <Link
                    to="https://pubmed.ncbi.nlm.nih.gov/2305711/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Nghiên cứu Mifflin–St Jeor
                  </Link>
                </div>
              )}
              {reply.warnings.map((warning) => (
                <p key={warning} className="chatbot-note">
                  {warning}
                </p>
              ))}
              {reply.sources.length > 0 && (
                <details className="chatbot-sources">
                  <summary>Nguồn đã dùng ({reply.sources.length})</summary>
                  <ul>
                    {reply.sources.map((source) => (
                      <li key={source.chunkId}>
                        <strong>{source.title}</strong> · {source.author} ·
                        phiên bản {source.version}
                        <blockquote>{source.excerpt}</blockquote>
                        {/^https:\/\//i.test(source.sourceUri) ? (
                          <a
                            href={source.sourceUri}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Mở tài liệu
                          </a>
                        ) : (
                          <small>{source.sourceUri}</small>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {reply.followUpQuestions.length > 0 && (
                <ul className="chatbot-followups">
                  {reply.followUpQuestions.map((question) => (
                    <li key={question}>{question}</li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
      {turn.state === "FAILED" && (
        <button
          type="button"
          className="chatbot-link-button"
          onClick={() => ask(turn.message)}
        >
          Sửa và gửi lượt mới
        </button>
      )}
    </article>
  );
}

function ChatConversation({
  id,
  guest,
  fromGuest,
  onDelete,
  refreshList,
}: {
  id: string;
  guest: boolean;
  fromGuest: boolean;
  onDelete: () => void;
  refreshList: () => Promise<void>;
}) {
  const [data, setData] = useState<Conversation>();
  const [previous, setPrevious] = useState<Turn[]>([]);
  const [pageOffset, setPageOffset] = useState<number | null>();
  const [consent, setConsent] = useState(initialConsent);
  const [profile, setProfile] = useState<ProfileFields>({});
  const [selectedUpload, setSelectedUpload] = useState<string>();
  const [message, setMessage] = useState("");
  const [pendingMessage, setPendingMessage] = useState("");
  const [error, setError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<"delete" | "revoke" | "profile">();
  const [inBodyRevision, setInBodyRevision] = useState(0);
  const [toolsOpen, setToolsOpen] = useState(false);
  const messageBox = useRef<HTMLTextAreaElement>(null);
  const messageFeed = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const retryKey = useRef<{ signature: string; id: string }>(undefined);
  const requestOrder = useRef(0);

  const reload = useCallback(
    async (hydrate = false, signal?: AbortSignal) => {
      const order = ++requestOrder.current;
      try {
        const current = await chatbotApi.get(id, 0, signal);
        if (signal?.aborted || requestOrder.current !== order) return;
        setNotFound(false);
        setData(current);
        if (hydrate) {
          setConsent(current.consent);
          setProfile(current.profile ?? {});
        }
      } catch (failure) {
        if (signal?.aborted || requestOrder.current !== order) return;
        if (
          failure instanceof ApiError &&
          (failure.status === 404 || failure.status === 401)
        ) {
          setNotFound(true);
          setData(undefined);
        }
        setError(chatError(failure));
      }
    },
    [id],
  );

  useEffect(() => {
    const controller = new AbortController();
    void reload(true, controller.signal);
    return () => controller.abort();
  }, [reload]);

  const processing =
    data?.messages.some((turn) => turn.state === "PROCESSING") ?? false;
  const lastTurn = data?.messages.at(-1);
  useEffect(() => {
    const feed = messageFeed.current;
    if (!feed || !nearBottom.current || toolsOpen) return;
    const latestReply = feed.querySelector<HTMLElement>(
      ".chatbot-turn:last-child .chatbot-reply",
    );
    if (latestReply && latestReply.offsetHeight > feed.clientHeight * 0.85) {
      feed.scrollTop +=
        latestReply.getBoundingClientRect().top -
        feed.getBoundingClientRect().top -
        10;
    } else {
      feed.scrollTop = feed.scrollHeight;
    }
  }, [lastTurn?.id, lastTurn?.state, pendingMessage, toolsOpen]);
  useEffect(() => {
    if (!processing) return;
    const controller = new AbortController();
    const timer = setInterval(
      () => void reload(false, controller.signal),
      1400,
    );
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [processing, reload]);

  async function perform(work: () => Promise<void>) {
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

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || !message.trim() || busy || processing) return;
    const draft = {
      message: message.trim(),
      consent,
      profileInput: consent.personalData ? profile : undefined,
      confirmedUploadId: consent.personalData ? selectedUpload : undefined,
    };
    const signature = JSON.stringify(draft);
    if (retryKey.current?.signature !== signature)
      retryKey.current = { signature, id: crypto.randomUUID() };
    const clientTurnId = retryKey.current.id;
    await perform(async () => {
      nearBottom.current = true;
      setPendingMessage(draft.message);
      setMessage("");
      setToolsOpen(false);
      try {
        const result = await chatbotApi.send(id, {
          ...draft,
          clientTurnId,
          conversationVersion: data.version,
        });
        setPendingMessage("");
        retryKey.current = undefined;
        setData(
          (current) =>
            current && {
              ...current,
              version: result.version,
              messages: [
                ...current.messages.filter(
                  (turn) => turn.id !== result.turn.id,
                ),
                result.turn,
              ],
            },
        );
        await Promise.all([reload(), refreshList()]);
      } catch (failure) {
        setPendingMessage("");
        setMessage((current) => current || message);
        await reload();
        throw failure;
      }
    });
  }

  async function loadPrevious() {
    const offset = pageOffset === undefined ? data?.nextOffset : pageOffset;
    if (!offset) return;
    await perform(async () => {
      const page = await chatbotApi.get(id, offset);
      setPrevious((items) => [...page.messages, ...items]);
      setPageOffset(page.nextOffset);
    });
  }

  async function applyAction() {
    await perform(async () => {
      if (action === "delete") {
        await chatbotApi.delete(id);
        onDelete();
        return;
      }
      if (action === "profile") await chatbotApi.deleteProfile(id);
      if (action === "revoke") {
        await chatbotApi.revoke(id);
        setSelectedUpload(undefined);
        setInBodyRevision((value) => value + 1);
      }
      setPrevious([]);
      setPageOffset(undefined);
      setAction(undefined);
      setMessage("");
      retryKey.current = undefined;
      await reload(true);
    });
  }

  if (!data)
    return (
      <div className="chatbot-main" aria-busy={!error}>
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          <p role="status">Đang tải hội thoại…</p>
        )}
        {!guest && fromGuest && notFound && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void perform(async () => {
                await chatbotApi.claim(id);
                await Promise.all([reload(true), refreshList()]);
              })
            }
          >
            Nhận hội thoại khách vào tài khoản
          </button>
        )}
        {error && (
          <button
            type="button"
            className="chatbot-link-button"
            onClick={() => void reload(true)}
          >
            Tải lại
          </button>
        )}
      </div>
    );

  const turns = [
    ...new Map(
      [...previous, ...data.messages].map((turn) => [turn.id, turn]),
    ).values(),
  ];
  const allowClaim = guest && !processing;
  const returnTo = "/chatbot?id=" + encodeURIComponent(id) + "&fromGuest=1";
  function choosePrompt(question: string) {
    setMessage(question);
    setToolsOpen(false);
    messageBox.current?.focus();
  }
  return (
    <div className="chatbot-main">
      <details className="chatbot-menu">
        <summary>Tùy chọn hội thoại</summary>
        <div className="chatbot-actions">
          {allowClaim && (
            <Link to={"/login?returnTo=" + encodeURIComponent(returnTo)}>
              Đăng nhập để nhận hội thoại này
            </Link>
          )}
          {data.profile && (
            <button
              type="button"
              className="chatbot-link-button"
              onClick={() => setAction("profile")}
            >
              Xóa hồ sơ đã lưu
            </button>
          )}
          <button
            type="button"
            className="chatbot-link-button"
            onClick={() => setAction("revoke")}
          >
            Thu hồi đồng ý
          </button>
          <button
            type="button"
            className="chatbot-link-button"
            onClick={() => setAction("delete")}
          >
            Xóa hội thoại
          </button>
        </div>
      </details>
      {action && (
        <div className="chatbot-confirm">
          <p>
            {action === "delete"
              ? "Xóa hội thoại và toàn bộ dữ liệu tư vấn liên quan?"
              : action === "revoke"
                ? "Thu hồi đồng ý sẽ xóa các lượt chat, hồ sơ tư vấn và các bản InBody trong hội thoại này."
                : "Xóa hồ sơ nhập tay cùng các lượt tư vấn đã dùng dữ liệu cá nhân?"}
          </p>
          <div className="chatbot-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => void applyAction()}
            >
              Xác nhận
            </button>
            <button
              type="button"
              className="chatbot-link-button"
              onClick={() => setAction(undefined)}
            >
              Hủy
            </button>
          </div>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div
        className="chatbot-messages"
        ref={messageFeed}
        hidden={toolsOpen}
        role="log"
        aria-label="Tin nhắn"
        onScroll={(event) => {
          const el = event.currentTarget;
          nearBottom.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 55;
        }}
      >
        {(pageOffset === undefined ? data.nextOffset : pageOffset) !== null && (
          <button
            type="button"
            disabled={busy}
            className="chatbot-link-button"
            onClick={() => void loadPrevious()}
          >
            Xem lượt cũ hơn
          </button>
        )}
        {turns.length === 0 && (
          <div className="chatbot-welcome">
            <p className="chatbot-reply">
              Chào bạn! Mình có thể giúp bạn lên lịch tập, chọn gói hoặc tìm
              hiểu về dinh dưỡng.
            </p>
            <div className="chatbot-prompts">
              {prompts.map((prompt) => (
                <button
                  type="button"
                  key={prompt}
                  onClick={() => choosePrompt(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}
        {turns.map((turn) => (
          <ChatTurn key={turn.id} turn={turn} ask={choosePrompt} />
        ))}
        {pendingMessage && (
          <article className="chatbot-turn">
            <p className="chatbot-question">{pendingMessage}</p>
            <TypingIndicator />
          </article>
        )}
      </div>
      <form
        id="chatbot-send"
        className="chatbot-tools"
        hidden={!toolsOpen}
        noValidate
        onSubmit={(event) => void send(event)}
      >
        <ConsultationForm
          consent={consent}
          setConsent={setConsent}
          profile={profile}
          setProfile={setProfile}
          confirmed={Boolean(selectedUpload)}
          requestRevoke={() =>
            data.consent.personalData
              ? setAction("revoke")
              : setConsent({
                  ...consent,
                  personalData: false,
                  saveProfile: false,
                })
          }
        />
        <InBodyPanel
          key={inBodyRevision}
          conversationId={id}
          uploads={data.uploads}
          selected={selectedUpload}
          select={setSelectedUpload}
          reload={reload}
        />
      </form>
      <div className="chatbot-compose">
        <button
          type="button"
          className="chatbot-tool-toggle"
          aria-label="Hồ sơ tư vấn và InBody"
          aria-pressed={toolsOpen}
          title="Hồ sơ tư vấn và InBody"
          onClick={() => setToolsOpen((open) => !open)}
        >
          <Icon name="sliders" />
        </button>
        <textarea
          ref={messageBox}
          form="chatbot-send"
          rows={1}
          maxLength={4000}
          value={message}
          required
          aria-label="Câu hỏi"
          placeholder="Nhập tin nhắn…"
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key !== "Enter" ||
              event.shiftKey ||
              event.nativeEvent.isComposing
            )
              return;
            event.preventDefault();
            if (!busy && !processing && message.trim())
              event.currentTarget.form?.requestSubmit();
          }}
        />
        <button
          type="submit"
          form="chatbot-send"
          className="chatbot-send"
          aria-label="Gửi câu hỏi"
          disabled={busy || processing || !message.trim()}
        >
          <Icon name="send" />
        </button>
      </div>
    </div>
  );
}

function ChatWorkspace({ guest }: { guest: boolean }) {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const direct = location.pathname === "/chatbot";
  const deepLinkId = direct ? params.get("id") : null;
  const [selection, setSelection] = useState<{
    id: string;
    fromGuest?: boolean;
  }>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const id = selection?.id;
  const [items, setItems] = useState<ConversationSummary[]>();
  const [historyConsent, setHistoryConsent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setItems((await chatbotApi.list()).items);
    } catch (failure) {
      if (guest && failure instanceof ApiError && failure.status === 401) {
        setItems([]);
        return;
      }
      setError(chatError(failure));
    }
  }, [guest]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const fromGuest = direct && params.get("fromGuest") === "1";
  useEffect(() => {
    if (deepLinkId && uuid.test(deepLinkId)) {
      setSelection({ id: deepLinkId, fromGuest });
      setHistoryOpen(false);
    }
  }, [deepLinkId, fromGuest]);

  function select(next?: string) {
    setSelection(next ? { id: next } : undefined);
    setHistoryOpen(false);
    if (direct) setParams(next ? { id: next } : {}, { replace: true });
  }

  async function start() {
    setBusy(true);
    setError("");
    try {
      if (guest) await chatbotApi.openGuest();
      const chat = await chatbotApi.create(initialConsent);
      select(chat.id);
      await refresh();
    } catch (failure) {
      setError(chatError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chatbot-workspace">
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            type="button"
            className="chatbot-link-button"
            onClick={() => void refresh()}
          >
            Tải lại
          </button>
        </p>
      )}
      <div className="chatbot-toolbar">
        <button
          type="button"
          aria-expanded={historyOpen}
          onClick={() => setHistoryOpen((value) => !value)}
        >
          <Icon name="history" /> Lịch sử
        </button>
        {id && (
          <button type="button" onClick={() => select()}>
            <Icon name="plus" /> Chat mới
          </button>
        )}
      </div>
      {historyOpen && (
        <aside className="chatbot-history" aria-label="Lịch sử tư vấn">
          {items === undefined && !error && (
            <p role="status">Đang tải lịch sử…</p>
          )}
          {items?.length === 0 && <p>Chưa có hội thoại.</p>}
          {!!items?.length && (
            <ul>
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={id === item.id ? "true" : undefined}
                    onClick={() => select(item.id)}
                  >
                    {dateFormat.format(new Date(item.updatedAt))}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      )}
      <div className="chatbot-conversation-slot" hidden={historyOpen}>
        {id ? (
          <ChatConversation
            key={id}
            id={id}
            guest={guest}
            fromGuest={!!selection?.fromGuest}
            onDelete={() => {
              select();
              void refresh();
            }}
            refreshList={refresh}
          />
        ) : (
          <div className="chatbot-start">
            <span className="chatbot-brand-icon">
              <Icon name="chat" />
            </span>
            <h3>Hôm nay bạn muốn tập gì?</h3>
            <p>Hỏi về lịch tập, gói gym hoặc dinh dưỡng.</p>
            <label className="chatbot-check">
              <input
                type="checkbox"
                checked={historyConsent}
                onChange={(event) => setHistoryConsent(event.target.checked)}
              />
              Tôi đồng ý lưu hội thoại trên máy chủ tối đa 30 ngày.
            </label>
            <button
              type="button"
              disabled={busy || !historyConsent}
              onClick={() => void start()}
            >
              Tạo hội thoại
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function ChatbotPage() {
  const auth = useAuth();
  const location = useLocation();
  const direct = location.pathname === "/chatbot";
  const [open, setOpen] = useState(direct);
  const [started, setStarted] = useState(direct);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (direct) {
      setStarted(true);
      setOpen(true);
    }
  }, [direct, location.key]);
  useEffect(() => {
    if (open) closeButton.current?.focus();
  }, [open]);
  const allowed = !auth.user || auth.user.roleCode === "MEMBER";
  if (!allowed)
    return direct ? (
      <p role="alert">Tính năng tư vấn dành cho khách và hội viên.</p>
    ) : null;
  if (!direct && (auth.status === "checking" || auth.status === "loggingOut"))
    return null;

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  return (
    <div className="chatbot-widget">
      {started && (
        <section
          id="chatbot-panel"
          className="chatbot-page"
          hidden={!open}
          aria-labelledby="chatbot-title"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.defaultPrevented) close();
          }}
        >
          <header className="chatbot-heading">
            <span className="chatbot-brand-icon">
              <Icon name="chat" />
            </span>
            <div>
              <h2 id="chatbot-title">Trợ lý Gym</h2>
              <p>Tập luyện · Gói tập · Dinh dưỡng</p>
            </div>
            <button
              type="button"
              className="chatbot-close"
              ref={closeButton}
              aria-label="Thu gọn chat"
              onClick={close}
            >
              <Icon name="close" />
            </button>
          </header>
          {auth.status === "checking" ? (
            <AuthChecking />
          ) : auth.status === "loggingOut" ? (
            <LogoutPending />
          ) : (
            <ChatWorkspace key={auth.user?.id ?? "guest"} guest={!auth.user} />
          )}
        </section>
      )}
      <button
        ref={trigger}
        type="button"
        className="chatbot-launcher"
        aria-label={open ? "Thu gọn trợ lý Gym" : "Mở trợ lý Gym"}
        aria-expanded={open}
        aria-controls={started ? "chatbot-panel" : undefined}
        onClick={() => {
          if (open) close();
          else {
            setStarted(true);
            setOpen(true);
          }
        }}
      >
        <Icon name={open ? "close" : "chat"} />
      </button>
    </div>
  );
}
