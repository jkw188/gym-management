// Tầng giao diện – gọi API: cuộc trò chuyện, câu hỏi và phiếu InBody của chatbot.
import { ApiError, apiClient } from '../../api/client';
import type { PublicPlan } from '../services/services.api';

export const CONSENT_VERSION = "us69-v1";
// Backend không có API báo AI đang bật hay tắt, nên frontend đọc biến môi trường. Không khai báo thì coi như đang bật.
export const chatbotEnabled = () =>
  import.meta.env.VITE_CHATBOT_ENABLED !== "false";
export const PAUSED_TEXT = "Trợ lý đang tạm ngưng. Bạn vui lòng quay lại sau.";
export interface ChatConsent {
  version: string;
  history: boolean;
  personalData: boolean;
  saveProfile: boolean;
}
export interface BodyFields {
  weightKg?: number;
  heightCm?: number;
  bodyFatPercent?: number;
  skeletalMuscleMassKg?: number;
  bodyFatMassKg?: number;
  deviceRestingEnergyKcal?: number;
  measuredAt?: string;
}
export interface ProfileFields extends BodyFields {
  goal?: string;
  age?: number;
  activity?: string;
  experience?: string;
  planKind?: string;
  budgetVnd?: string;
  daysPerWeek?: number;
  trainingEquipment?: string;
  equationCategory?: string;
  safety?: string;
  diet?: string;
  mealPreparation?: string;
  exclusions?: string[];
}
interface Source {
  sourceId: string;
  chunkId: string;
  version: number;
  title: string;
  author: string;
  sourceUri: string;
  excerpt: string;
}
interface Result {
  answer: string;
  followUpQuestions: string[];
  warnings: string[];
  sources: Source[];
  recommendations: (PublicPlan & {
    reason: string;
    tradeOff: string;
    href: string;
  })[];
  nutritionEstimate?: {
    restingEnergyKcal: number;
    assumptions: string[];
    sourceUri: string;
    modelVersion: string;
  };
  trainingPlan?: {
    goal: string;
    equipment: string;
    daysPerWeek: number;
    assumptions: string[];
    adjustments: string[];
    schedule: {
      title: string;
      exercises: { name: string; sets: number; reps: string }[];
    }[];
  };
  foodReferences?: {
    fdcId: number;
    name: string;
    state: string;
    per100g: {
      energyKcal: number;
      proteinG: number;
      carbohydrateG: number;
      fatG: number;
      fiberG?: number;
    };
  }[];
}
export interface Turn {
  id: string;
  runId: string;
  message: string;
  state: "PROCESSING" | "COMPLETED" | "FAILED" | "UNKNOWN";
  result?: Result;
  errorCode?: string;
}
export interface ConversationSummary {
  id: string;
  expiresAt: string;
  updatedAt: string;
}
export interface Conversation {
  id: string;
  version: number;
  consent: ChatConsent;
  messages: Turn[];
  nextOffset: number | null;
  profile?: ProfileFields;
  uploads: Pick<InBodyUpload, "id" | "state">[];
}
export interface InBodyUpload {
  id: string;
  version: number;
  state: "PROCESSING" | "NEEDS_CONFIRMATION" | "CONFIRMED" | "FAILED";
  fields?: BodyFields;
  evidence?: {
    key: string;
    label: string;
    value: string;
    unit: string;
    page: number;
  }[];
  warnings?: string[];
  errorCode?: string;
}
interface MessageInput {
  clientTurnId: string;
  conversationVersion: number;
  message: string;
  consent: ChatConsent;
  profileInput?: ProfileFields;
  confirmedUploadId?: string;
}
const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
const root = "/chatbot";
const conversationPath = (id: string) =>
  root + "/conversations/" + encodeURIComponent(id);
const uploadPath = (id: string) =>
  root + "/inbody-uploads/" + encodeURIComponent(id);
const read = <T>(path: string, signal?: AbortSignal) =>
  apiClient.request<T>(path, { credentials: "include", signal });
const write = <T>(path: string, init: RequestInit, timeout?: number) =>
  apiClient.requestOnce<T>(path, init, timeout);
let opening: Promise<void> | undefined;

export const chatbotApi = {
  openGuest: () => {
    opening ??= write<void>(root + "/guest-session", json({})).finally(() => {
      opening = undefined;
    });
    return opening;
  },
  list: () => read<{ items: ConversationSummary[] }>(root + "/conversations"),
  create: (consent: ChatConsent) =>
    write<Pick<Conversation, "id" | "version">>(
      root + "/conversations",
      json({ consent }),
    ),
  get: (id: string, offset = 0, signal?: AbortSignal) =>
    read<Conversation>(conversationPath(id) + "?offset=" + offset, signal),
  send: (id: string, input: MessageInput) =>
    write<{ turn: Turn; version: number }>(
      conversationPath(id) + "/messages",
      json(input),
    ),
  claim: (id: string) =>
    write<{ id: string }>(conversationPath(id) + "/claim", json({})),
  delete: (id: string) =>
    write<void>(conversationPath(id), { method: "DELETE" }),
  deleteProfile: (id: string) =>
    write<void>(conversationPath(id) + "/profile", { method: "DELETE" }),
  revoke: (id: string) =>
    write<void>(conversationPath(id) + "/revoke-consent", json({})),
  upload: (id: string, file: File, requestId: string) => {
    const form = new FormData();
    form.set("file", file);
    form.set("conversationId", id);
    form.set("requestId", requestId);
    form.set("consentVersion", CONSENT_VERSION);
    form.set("fileConsent", "true");
    return write<InBodyUpload>(
      root + "/inbody-uploads",
      { method: "POST", body: form },
      25000,
    );
  },
  getUpload: (id: string, signal?: AbortSignal) =>
    read<InBodyUpload>(uploadPath(id), signal),
  confirmUpload: (id: string, version: number, fields: BodyFields) =>
    write<InBodyUpload>(
      uploadPath(id) + "/confirm",
      json({ version, ownData: true, fields }),
    ),
  deleteUpload: (id: string) =>
    write<void>(uploadPath(id), { method: "DELETE" }),
};

// Đổi lỗi gọi API thành câu dễ hiểu cho người dùng chat.
export function chatError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.code === "CHATBOT_DISABLED") return PAUSED_TEXT;
    const fields = error.details
      ?.map((detail) => detail.field + " – " + detail.message)
      .join(". ");
    return [
      error.message,
      fields,
      error.retryAfter ? "Thử lại sau " + error.retryAfter + " giây." : "",
    ]
      .filter(Boolean)
      .join(" ");
  }
  return error instanceof Error
    ? error.message
    : "Yêu cầu chatbot gặp lỗi. Vui lòng thử lại.";
}

// Đổi mã lỗi của một lượt chat thành câu tiếng Việt.
export function aiError(code?: string) {
  switch (code) {
    case "CHATBOT_DISABLED":
      return PAUSED_TEXT;
    case "CHATBOT_BUDGET_EXHAUSTED":
      return "Đã hết ngân sách AI cho phép.";
    case "TOO_MANY_REQUESTS":
      return "Bạn đã đạt giới hạn lượt. Vui lòng thử lại sau.";
    case "KNOWLEDGE_INDEX_NOT_READY":
      return "Chỉ mục tri thức chưa sẵn sàng.";
    case "PROVIDER_OUTPUT_INVALID":
      return "AI trả kết quả thiếu căn cứ hoặc sai định dạng. Vui lòng kiểm tra dữ liệu và thử lại.";
    default:
      return "Chưa có kết quả sử dụng được cho yêu cầu này.";
  }
}
