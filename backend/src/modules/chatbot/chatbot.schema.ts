// Tầng dữ liệu: cấu trúc collection chat_conversations, guest_sessions, chatbot_counters và các hằng giới hạn.
import { Schema } from 'mongoose';
import type { BodyInput, ChatConsent, ProfileInput } from './chatbot.dto';
import type { ChatAnswer } from './consultation.service';

export const DAY = 86_400_000;
export const CHAT_RETENTION = 30 * DAY;
export const LEASE_MS = 120_000;
export const MAX_TURNS = 120;
export const MAX_UPLOADS = 30;
export type Owner = { ownerType: "ACCOUNT" | "GUEST_SESSION"; ownerId: string };
export type RunState = "PROCESSING" | "COMPLETED" | "FAILED" | "UNKNOWN";
export type Usage = { input: number; output: number; costMicros: number };
export interface Turn {
  id: string;
  requestHash: string;
  message: string;
  state: RunState;
  createdAt: Date;
  leaseUntil: Date;
  runId: string;
  result?: ChatAnswer;
  errorCode?: string;
  usage?: Usage[];
  promptVersion?: string;
  modelVersion?: string;
  embeddingModel?: string;
  retrievedSources?: { sourceId: string; chunkId: string; version: number }[];
  personal: boolean;
  uploadId?: string;
  latencyMs?: number;
}
export const UPLOAD_STATES = [
  "PROCESSING",
  "NEEDS_CONFIRMATION",
  "CONFIRMED",
  "FAILED",
] as const;
export interface Evidence {
  key: string;
  label: string;
  value: string;
  unit: string;
  page: number;
}
export interface Upload {
  id: string;
  requestId: string;
  hash: string;
  mime: string;
  bytes: number;
  pages: number;
  state: (typeof UPLOAD_STATES)[number];
  version: number;
  createdAt: Date;
  expiresAt: Date;
  leaseUntil: Date;
  consentVersion: string;
  fields?: BodyInput;
  evidence?: Evidence[];
  warnings?: string[];
  confirmedAt?: Date;
  modelVersion?: string;
  errorCode?: string;
  usage?: Usage;
}
export interface Conversation extends Owner {
  _id: string;
  version: number;
  createdAt: Date;
  expiresAt: Date;
  updatedAt: Date;
  consent: ChatConsent & { updatedAt: Date };
  revokedAt?: Date;
  pending?: { id: string; leaseUntil: Date };
  turns: Turn[];
  turnIds: string[];
  uploads: Upload[];
  uploadRequests: string[];
  profile?: {
    fields: ProfileInput;
    updatedAt: Date;
    consentVersion: string;
    source: "SELF_REPORTED";
  };
}
const turnSchema = new Schema<Turn>(
  {
    id: String,
    requestHash: String,
    message: String,
    state: String,
    createdAt: Date,
    leaseUntil: Date,
    runId: String,
    result: Schema.Types.Mixed,
    errorCode: String,
    usage: Schema.Types.Mixed,
    promptVersion: String,
    modelVersion: String,
    embeddingModel: String,
    retrievedSources: Schema.Types.Mixed,
    personal: Boolean,
    uploadId: String,
    latencyMs: Number,
  },
  { _id: false, id: false },
);
const uploadSchema = new Schema<Upload>(
  {
    id: String,
    requestId: String,
    hash: String,
    mime: String,
    bytes: Number,
    pages: Number,
    state: String,
    version: Number,
    createdAt: Date,
    expiresAt: Date,
    leaseUntil: Date,
    consentVersion: String,
    fields: Schema.Types.Mixed,
    evidence: Schema.Types.Mixed,
    warnings: { type: [String], default: undefined },
    confirmedAt: Date,
    modelVersion: String,
    errorCode: String,
    usage: Schema.Types.Mixed,
  },
  { _id: false, id: false },
);
const ConversationSchema = new Schema<Conversation>(
  {
    _id: String,
    ownerType: {
      type: String,
      enum: ["ACCOUNT", "GUEST_SESSION"],
      required: true,
    },
    ownerId: { type: String, required: true },
    version: { type: Number, required: true },
    createdAt: Date,
    expiresAt: Date,
    updatedAt: Date,
    consent: Schema.Types.Mixed,
    revokedAt: Date,
    pending: { type: Schema.Types.Mixed, default: undefined },
    turns: { type: [turnSchema], default: [] },
    turnIds: { type: [String], default: [] },
    uploads: { type: [uploadSchema], default: [] },
    uploadRequests: { type: [String], default: [] },
    profile: Schema.Types.Mixed,
  },
  { collection: "chat_conversations", versionKey: false },
);
ConversationSchema.index({ ownerType: 1, ownerId: 1, updatedAt: -1 });
ConversationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
ConversationSchema.index({ "uploads.id": 1 }, { sparse: true });
ConversationSchema.index({ "uploads.expiresAt": 1 }, { sparse: true });

export interface GuestSession {
  _id: string;
  tokenHash: string;
  expiresAt: Date;
}
const GuestSchema = new Schema<GuestSession>(
  { _id: String, tokenHash: { type: String, required: true }, expiresAt: Date },
  { collection: "guest_sessions", versionKey: false },
);
GuestSchema.index({ tokenHash: 1 }, { unique: true });
GuestSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export interface ChatCounter {
  _id: string;
  amount: number;
  expiresAt: Date;
}
const CounterSchema = new Schema<ChatCounter>(
  { _id: String, amount: Number, expiresAt: Date },
  { collection: "chatbot_counters", versionKey: false },
);
CounterSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const CHATBOT_MODELS = [
  { name: "ChatConversation", schema: ConversationSchema },
  { name: "ChatGuestSession", schema: GuestSchema },
  { name: "ChatCounter", schema: CounterSchema },
];
