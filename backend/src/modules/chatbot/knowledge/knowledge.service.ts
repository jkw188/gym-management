// Tầng nghiệp vụ: cắt tài liệu thành đoạn, công bố, và tìm đoạn liên quan đến câu hỏi.
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { Model, QueryFilter } from 'mongoose';
import { ApplicationError } from '../../../common/errors/application-error';
import { TransactionRunner } from '../../../infrastructure/transaction/transaction-runner';
import { ChatbotConfig } from '../chatbot.config';
import { EmbeddingProvider } from '../model-provider';
import { Owner } from '../chatbot.schema';
import { CreateKnowledgeDto } from './knowledge.dto';
import { KnowledgeChunk, KnowledgeDocument } from './knowledge.schema';

export type Source = {
  sourceId: string;
  chunkId: string;
  version: number;
  title: string;
  author: string;
  sourceUri: string;
  excerpt: string;
};
export type RetrievedChunk = Source & { text: string; indexedVersion: string };
type VectorIndex = {
  queryable?: boolean;
  status?: string;
  latestDefinition?: {
    fields: {
      path: string;
      type: string;
      numDimensions?: number;
      similarity?: string;
    }[];
  };
};

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const notFound = () =>
  new ApplicationError(404, "KNOWLEDGE_NOT_FOUND", "Không tìm thấy tài liệu");
const conflict = () =>
  new ApplicationError(
    409,
    "KNOWLEDGE_CONFLICT",
    "Phiên bản tài liệu đã thay đổi hoặc đang được lập chỉ mục",
  );
const notReady = () =>
  new ApplicationError(
    503,
    "KNOWLEDGE_INDEX_NOT_READY",
    "Chỉ mục tri thức chưa sẵn sàng",
  );

// Cắt tài liệu dài thành đoạn nhỏ. Hai đoạn liền nhau có phần chung để không mất ý ở chỗ cắt.
export function chunkKnowledge(content: string) {
  const limit = 2300;
  const overlap = 300;
  const chunks: string[] = [];
  let current = "";
  for (const paragraph of content.split(/\n\s*\n/)) {
    const pieces =
      paragraph.trim().match(/.{1,1900}(?:\s|$)|.{1,1900}/gsu) ?? [];
    for (const piece of pieces) {
      if (current.length + piece.length + 2 > limit) {
        chunks.push(current.trim());
        current = current.slice(-overlap).replace(/^\S*\s/u, "");
      }
      current = [current, piece.trim()].filter(Boolean).join("\n\n");
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

@Injectable()
export class KnowledgeService {
  constructor(
    @InjectModel("KnowledgeDocument")
    private readonly documents: Model<KnowledgeDocument>,
    @InjectModel("KnowledgeChunk")
    private readonly chunks: Model<KnowledgeChunk>,
    private readonly config: ChatbotConfig,
    private readonly embeddings: EmbeddingProvider,
    private readonly transactions: TransactionRunner,
  ) {}

  // Lưu tài liệu nháp; đã có đúng nguồn, phiên bản và nội dung thì không tạo thêm.
  async create(input: CreateKnowledgeDto) {
    const content = input.content
      .normalize("NFC")
      .replace(/\r\n/g, "\n")
      .trim();
    if (content.length < 30)
      throw new ApplicationError(
        400,
        "INVALID_KNOWLEDGE_CONTENT",
        "Nội dung nguồn quá ngắn",
      );
    const existing = await this.documents
      .findOne({ sourceId: input.sourceId, version: input.version })
      .lean();
    if (existing) {
      if (
        existing.contentHash !== hash(content) ||
        existing.audience !== input.audience ||
        existing.title !== input.title ||
        existing.author !== input.author ||
        existing.sourceUri !== input.sourceUri ||
        existing.effectiveAt.getTime() !== new Date(input.effectiveAt).getTime()
      )
        throw conflict();
      return {
        id: existing._id,
        status: existing.status,
        version: existing.version,
      };
    }
    try {
      const document = await this.documents.create({
        ...input,
        _id: randomUUID(),
        content,
        contentHash: hash(content),
        status: "DRAFT",
        effectiveAt: new Date(input.effectiveAt),
      });
      return {
        id: document._id,
        status: document.status,
        version: document.version,
      };
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw conflict();
      throw error;
    }
  }

  // Danh sách tài liệu, không kèm nội dung cho nhẹ.
  async list() {
    const items = await this.documents
      .find()
      .select("-content -build")
      .sort({ sourceId: 1, version: -1 })
      .limit(200)
      .lean();
    return { items };
  }

  async detail(id: string) {
    const document = await this.documents.findById(id).select("-build").lean();
    if (!document) throw notFound();
    return document;
  }

  // Cắt đoạn, tạo vector cho từng đoạn rồi mới cho chatbot dùng tài liệu.
  async publish(id: string, adminId: string, beforeCall: () => Promise<void>) {
    const document = await this.documents.findById(id).lean();
    if (!document) throw notFound();
    if (
      document.status === "PUBLISHED" &&
      document.embeddingModel === this.config.embeddingModel &&
      document.dimension === this.config.dimension
    )
      return { id, status: document.status, version: document.version };
    if (
      document.status !== "DRAFT" ||
      document.effectiveAt.getTime() > Date.now()
    )
      throw conflict();

    this.config.requireProvider();
    await this.checkIndex();
    const buildKey = randomUUID();
    const lock = await this.documents.updateOne(
      {
        _id: id,
        status: "DRAFT",
        $or: [
          { build: { $exists: false } },
          { "build.expiresAt": { $lte: new Date() } },
        ],
      },
      {
        $set: {
          build: {
            key: buildKey,
            expiresAt: new Date(Date.now() + 30 * 60_000),
          },
        },
      },
    );
    if (!lock.modifiedCount) throw conflict();

    const embeddingModel = this.config.embeddingModel;
    const dimension = this.config.dimension;
    const indexedVersion = hash(
      [id, document.contentHash, embeddingModel, dimension, "chunk-v1"].join(
        ":",
      ),
    );
    const chunkTexts = chunkKnowledge(document.content);
    const ensureBuild = async () => {
      await beforeCall();
      if (
        !(await this.documents.exists({
          _id: id,
          status: "DRAFT",
          "build.key": buildKey,
          "build.expiresAt": { $gt: new Date() },
        }))
      ) {
        throw conflict();
      }
    };
    let vector: number[] = [];
    try {
      const current = await this.documents
        .findOne({ sourceId: document.sourceId, status: "PUBLISHED" })
        .lean();
      if (current && current.version >= document.version) throw conflict();
      const prior =
        current?.indexedVersion && current.contentHash === document.contentHash
          ? await this.chunks
              .find({
                indexedVersion: current.indexedVersion,
                embeddingModel,
                dimension,
              })
              .lean()
          : [];
      for (const [index, text] of chunkTexts.entries()) {
        const chunkId = hash(id + ":" + index);
        const contentHash = hash(text);
        const stored = await this.chunks
          .findOne({
            _id: chunkId,
            indexedVersion,
            contentHash,
            embeddingModel,
            dimension,
          })
          .lean();
        const reusable =
          stored ??
          prior.find(
            (chunk) =>
              chunk.chunkIndex === index && chunk.contentHash === contentHash,
          );
        vector =
          reusable?.embedding ??
          (await this.embeddings.embed(text, "RETRIEVAL_DOCUMENT", ensureBuild))
            .vector;
        if (!stored) {
          await ensureBuild();
          await this.chunks.replaceOne(
            { _id: chunkId },
            {
              _id: chunkId,
              documentId: id,
              sourceId: document.sourceId,
              documentVersion: document.version,
              chunkIndex: index,
              text,
              embedding: vector,
              embeddingModel,
              dimension,
              audience: document.audience,
              indexedVersion,
              contentHash,
            },
            { upsert: true },
          );
        }
      }

      const filter = {
        indexedVersion,
        embeddingModel,
        dimension,
        audience: document.audience,
      };
      if (
        this.config.vectorIndex &&
        (await this.vectorSearch(vector, filter, chunkTexts.length)).length !==
          chunkTexts.length
      ) {
        throw notReady();
      }
      await ensureBuild();
      await this.transactions.run(async (session) => {
        const active = await this.documents
          .findOne({ sourceId: document.sourceId, status: "PUBLISHED" })
          .session(session)
          .lean();
        if (active && active.version >= document.version) throw conflict();
        if (active)
          await this.documents.updateOne(
            { _id: active._id },
            { $set: { status: "RETIRED" } },
            { session },
          );
        const updated = await this.documents.updateOne(
          {
            _id: id,
            status: "DRAFT",
            "build.key": buildKey,
            "build.expiresAt": { $gt: new Date() },
          },
          {
            $set: {
              status: "PUBLISHED",
              approvedBy: adminId,
              approvedAt: new Date(),
              embeddingModel,
              dimension,
              indexedVersion,
            },
            $unset: { build: 1 },
          },
          { session },
        );
        if (!updated.modifiedCount) throw conflict();
      });
      return { id, status: "PUBLISHED", version: document.version };
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw conflict();
      throw error;
    } finally {
      await this.documents.updateOne(
        { _id: id, "build.key": buildKey },
        { $unset: { build: 1 } },
      );
    }
  }

  // Ngừng dùng tài liệu, chatbot không tìm thấy nó nữa.
  async retire(id: string) {
    const document = await this.documents
      .findOneAndUpdate(
        { _id: id },
        { $set: { status: "RETIRED" }, $unset: { build: 1 } },
      )
      .lean();
    if (!document) throw notFound();
    return { id, status: "RETIRED" };
  }

  // Điều kiện chọn tài liệu người này được xem: khách chỉ thấy tài liệu PUBLIC.
  private active(owner: Owner): QueryFilter<KnowledgeDocument> {
    return {
      status: "PUBLISHED",
      audience: {
        $in: owner.ownerType === "ACCOUNT" ? ["PUBLIC", "MEMBER"] : ["PUBLIC"],
      },
      effectiveAt: { $lte: new Date() },
      embeddingModel: this.config.embeddingModel,
      dimension: this.config.dimension,
    };
  }

  // Tìm các đoạn tài liệu gần nghĩa nhất với câu hỏi để đưa cho AI.
  async retrieve(
    owner: Owner,
    query: string,
    beforeCall: () => Promise<void>,
    prioritySourceIds: string[] = [],
  ) {
    const documents = await this.documents
      .find(this.active(owner))
      .select("-content")
      .limit(501)
      .lean();
    if (documents.length > 500) throw notReady();
    if (!documents.length)
      return { chunks: [] as RetrievedChunk[], usage: undefined };
    await this.checkIndex();
    const result = await this.embeddings.embed(
      query,
      "RETRIEVAL_QUERY",
      beforeCall,
    );
    const filter = {
      indexedVersion: {
        $in: documents.flatMap((document) => document.indexedVersion ?? []),
      },
      audience: this.active(owner).audience,
      embeddingModel: this.config.embeddingModel,
      dimension: this.config.dimension,
    };
    const matches = this.config.vectorIndex
      ? await this.vectorSearch(result.vector, filter, 5)
      : await this.exactSearch(result.vector, filter);
    const relevant = matches.filter(
      (chunk) => chunk.similarity >= this.config.similarity,
    );
    // A recognized coaching request also looks up the approved starter guide by its stable source ID.
    // Other supporting documents still come from the similarity query.
    const priorityVersions = documents.flatMap((document) =>
      prioritySourceIds.includes(document.sourceId) && document.indexedVersion
        ? [document.indexedVersion]
        : [],
    );
    const guides = priorityVersions.length
      ? await this.chunks
          .find({
            ...filter,
            indexedVersion: { $in: priorityVersions },
            chunkIndex: 0,
          })
          .select("-embedding")
          .lean()
      : [];
    const selected = [
      ...guides,
      ...relevant.filter(
        (chunk) => !guides.some((guide) => guide._id === chunk._id),
      ),
    ].slice(0, 5);
    const chunks = selected.flatMap((chunk) => {
      const document = documents.find(
        (item) =>
          item._id === chunk.documentId &&
          item.indexedVersion === chunk.indexedVersion,
      );
      return document
        ? [
            {
              sourceId: document.sourceId,
              chunkId: chunk._id,
              title: document.title,
              author: document.author,
              version: document.version,
              sourceUri: document.sourceUri,
              excerpt: chunk.text.slice(0, 250),
              text: chunk.text,
              indexedVersion: chunk.indexedVersion,
            },
          ]
        : [];
    });
    return { chunks, usage: result.usage };
  }

  // Kiểm tra lại các tài liệu đã dùng vẫn đang được công bố trước khi trả lời.
  async stillPublished(owner: Owner, sources: RetrievedChunk[]) {
    const versions = [
      ...new Set(sources.map((source) => source.indexedVersion)),
    ];
    return (
      !versions.length ||
      versions.length ===
        (await this.documents.countDocuments({
          ...this.active(owner),
          indexedVersion: { $in: versions },
        }))
    );
  }

  // Tìm bằng cách tính độ giống với từng đoạn; dùng khi không có vector index.
  private async exactSearch(
    vector: number[],
    filter: QueryFilter<KnowledgeChunk>,
  ) {
    const chunks = await this.chunks.find(filter).limit(3001).lean();
    if (chunks.length > 3000) throw notReady();
    return chunks
      .filter((chunk) => chunk.embedding.length === vector.length)
      .map((chunk) => ({
        ...chunk,
        similarity: chunk.embedding.reduce(
          (sum, value, index) => sum + value * vector[index],
          0,
        ),
      }))
      .sort((a, b) => b.similarity - a.similarity || a._id.localeCompare(b._id))
      .slice(0, 5);
  }

  // Tìm bằng vector index của MongoDB.
  private async vectorSearch(
    vector: number[],
    filter: QueryFilter<KnowledgeChunk>,
    limit: number,
  ) {
    try {
      const results = await this.chunks.aggregate<
        KnowledgeChunk & { score: number }
      >([
        {
          $vectorSearch: {
            index: this.config.vectorIndex,
            path: "embedding",
            queryVector: vector,
            exact: true,
            limit,
            filter,
          },
        },
        { $project: { embedding: 0, score: { $meta: "vectorSearchScore" } } },
      ]);
      return results.map((chunk) => ({
        ...chunk,
        similarity: 2 * chunk.score - 1,
      }));
    } catch {
      throw notReady();
    }
  }

  // Kiểm tra vector index đã sẵn sàng và đúng số chiều; không cấu hình index thì bỏ qua.
  private async checkIndex() {
    if (!this.config.vectorIndex) return;
    try {
      const indexes = (await this.chunks.collection
        .listSearchIndexes(this.config.vectorIndex)
        .toArray()) as VectorIndex[];
      const index = indexes.find(
        (item) => item.queryable && item.status === "READY",
      );
      const fields = index?.latestDefinition?.fields ?? [];
      const vector = fields.find(
        (field) => field.type === "vector" && field.path === "embedding",
      );
      if (
        vector?.numDimensions === this.config.dimension &&
        vector.similarity === "cosine" &&
        ["indexedVersion", "audience", "embeddingModel", "dimension"].every(
          (path) =>
            fields.some(
              (field) => field.path === path && field.type === "filter",
            ),
        )
      )
        return;
    } catch {
      throw notReady();
    }
    throw notReady();
  }
}
