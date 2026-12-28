// Tầng dữ liệu: cấu trúc collection knowledge_documents (tài liệu) và knowledge_chunks (đoạn nhỏ để tìm).
import { Schema } from 'mongoose';

export interface KnowledgeDocument {
  _id: string;
  sourceId: string;
  title: string;
  author: string;
  sourceUri: string;
  effectiveAt: Date;
  version: number;
  content: string;
  contentHash: string;
  status: "DRAFT" | "PUBLISHED" | "RETIRED";
  audience: "PUBLIC" | "MEMBER";
  approvedBy?: string;
  approvedAt?: Date;
  embeddingModel?: string;
  dimension?: number;
  indexedVersion?: string;
  build?: { key: string; expiresAt: Date };
}
export interface KnowledgeChunk {
  _id: string;
  documentId: string;
  sourceId: string;
  documentVersion: number;
  chunkIndex: number;
  embedding: number[];
  embeddingModel: string;
  dimension: number;
  text: string;
  audience: "PUBLIC" | "MEMBER";
  indexedVersion: string;
  contentHash: string;
}
const documentSchema = new Schema<KnowledgeDocument>(
  {
    _id: String,
    sourceId: String,
    title: String,
    author: String,
    sourceUri: String,
    effectiveAt: Date,
    version: Number,
    content: String,
    contentHash: String,
    status: String,
    audience: String,
    approvedBy: String,
    approvedAt: Date,
    embeddingModel: String,
    dimension: Number,
    indexedVersion: String,
    build: Schema.Types.Mixed,
  },
  { collection: "knowledge_documents", versionKey: false },
);
documentSchema.index({ sourceId: 1, version: 1 }, { unique: true });
documentSchema.index(
  { sourceId: 1 },
  { unique: true, partialFilterExpression: { status: "PUBLISHED" } },
);
documentSchema.index({
  status: 1,
  audience: 1,
  effectiveAt: 1,
  embeddingModel: 1,
  dimension: 1,
});

const chunkSchema = new Schema<KnowledgeChunk>(
  {
    _id: String,
    documentId: String,
    sourceId: String,
    documentVersion: Number,
    chunkIndex: Number,
    embedding: [Number],
    embeddingModel: String,
    dimension: Number,
    text: String,
    audience: String,
    indexedVersion: String,
    contentHash: String,
  },
  { collection: "knowledge_chunks", versionKey: false },
);
chunkSchema.index(
  { documentId: 1, documentVersion: 1, chunkIndex: 1 },
  { unique: true },
);
chunkSchema.index({
  indexedVersion: 1,
  audience: 1,
  embeddingModel: 1,
  dimension: 1,
});

export const KNOWLEDGE_MODELS = [
  { name: "KnowledgeDocument", schema: documentSchema },
  { name: "KnowledgeChunk", schema: chunkSchema },
];
