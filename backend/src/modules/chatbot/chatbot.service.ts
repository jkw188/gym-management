// Tầng nghiệp vụ: quản lý cuộc trò chuyện – nhận câu hỏi, gọi phần tư vấn, lưu câu trả lời, xóa dữ liệu.
import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import { Model, QueryFilter } from 'mongoose';
import { ApplicationError } from '../../common/errors/application-error';
import { BODY_FIELDS, ChatConsent, ChatMessageDto, CONSENT_VERSION, ProfileInput } from './chatbot.dto';
import { ChatbotConfig } from './chatbot.config';
import { ChatbotLimits } from './chatbot-limits.service';
import { ChatPrincipal, digest, missing } from './chatbot-principal.service';
import { CHAT_RETENTION, Conversation, LEASE_MS, MAX_TURNS, Owner, Turn, Usage } from './chatbot.schema';
import { ConsultationService, PROMPT_VERSION } from './consultation.service';
import { validateBody } from './nutrition-calculator';

export const liveOwner = (owner: Owner): QueryFilter<Conversation> => ({
  ownerId: owner.ownerId,
  ownerType: owner.ownerType,
  expiresAt: { $gt: new Date() },
});
// Bắt buộc người dùng đồng ý lưu lịch sử; muốn lưu hồ sơ thì phải đồng ý thêm về dữ liệu cá nhân.
export const requireHistory = (consent: ChatConsent) => {
  if (!consent.history || (consent.saveProfile && !consent.personalData)) {
    throw new ApplicationError(
      400,
      "CHATBOT_CONSENT_REQUIRED",
      "Cần xác nhận lưu lịch sử và chọn quyền gửi/lưu dữ liệu phù hợp",
    );
  }
};
export const busy = () =>
  new ApplicationError(
    409,
    "CHATBOT_BUSY",
    "Hội thoại đang xử lý một lượt khác",
  );
const changed = () =>
  new ApplicationError(
    409,
    "CHATBOT_VERSION_CHANGED",
    "Hội thoại đã đổi. Vui lòng tải lại",
  );
const unavailable = () =>
  new ApplicationError(
    409,
    "CHATBOT_CONTEXT_REMOVED",
    "Dữ liệu tư vấn đã bị thu hồi hoặc hết hạn",
  );

// Chọn các field được phép trả ra của một lượt chat. Xử lý quá hạn thì báo UNKNOWN.
function publicTurn(turn: Turn) {
  return {
    id: turn.id,
    state:
      turn.state === "PROCESSING" && turn.leaseUntil.getTime() <= Date.now()
        ? "UNKNOWN"
        : turn.state,
    runId: turn.runId,
    message: turn.message,
    createdAt: turn.createdAt,
    result: turn.result,
    errorCode: turn.errorCode,
  };
}

// Băm nội dung câu hỏi, để biết gửi lại cùng mã lượt có đúng cùng nội dung không.
function requestDigest(input: ChatMessageDto) {
  return digest(
    JSON.stringify(
      {
        message: input.message,
        profile: input.profileInput,
        upload: input.confirmedUploadId,
        consent: input.consent,
      },
      (_, value: unknown) =>
        value && typeof value === "object" && !Array.isArray(value)
          ? Object.fromEntries(
              Object.entries(value).sort(([left], [right]) =>
                left.localeCompare(right),
              ),
            )
          : value,
    ),
  );
}

@Injectable()
export class ChatbotService {
  private readonly logger = new Logger(ChatbotService.name);

  constructor(
    @InjectModel("ChatConversation")
    private readonly conversations: Model<Conversation>,
    private readonly consultation: ConsultationService,
    private readonly config: ChatbotConfig,
    private readonly limits: ChatbotLimits,
  ) {}

  // Tạo cuộc trò chuyện mới có thời hạn lưu.
  async create(owner: ChatPrincipal, consent: ChatConsent) {
    requireHistory(consent);
    await this.limits.quota("conversation", owner.ip, owner);
    const now = new Date();
    const item = await this.conversations.create({
      _id: randomUUID(),
      ownerType: owner.ownerType,
      ownerId: owner.ownerId,
      version: 0,
      updatedAt: now,
      createdAt: now,
      expiresAt: new Date(now.getTime() + CHAT_RETENTION),
      consent: { ...consent, updatedAt: now },
    });
    return { id: item._id, version: item.version, expiresAt: item.expiresAt };
  }

  // Các cuộc trò chuyện còn hạn của người gọi, mới nhất trước.
  async list(owner: Owner) {
    const items = await this.conversations
      .find(liveOwner(owner))
      .select("_id updatedAt expiresAt")
      .sort({ updatedAt: -1 })
      .limit(100)
      .lean();
    return {
      items: items.map(({ _id, updatedAt, expiresAt }) => ({
        id: _id,
        updatedAt,
        expiresAt,
      })),
    };
  }

  // Đọc một cuộc trò chuyện, mỗi lần tối đa 20 lượt chat.
  async get(owner: Owner, id: string, offset: number) {
    const item = await this.owned(owner, id);
    const end = Math.max(0, item.turns.length - offset);
    const start = Math.max(0, end - 20);
    return {
      id: item._id,
      version: item.version,
      expiresAt: item.expiresAt,
      consent: {
        history: item.consent.history,
        personalData: item.consent.personalData,
        saveProfile: item.consent.saveProfile,
        version: item.consent.version,
      },
      messages: item.turns.slice(start, end).map(publicTurn),
      nextOffset: start > 0 ? item.turns.length - start : null,
      uploads: item.uploads
        .filter((upload) => upload.expiresAt.getTime() > Date.now())
        .map(({ id: uploadId, state, confirmedAt }) => ({
          id: uploadId,
          state,
          confirmedAt,
        })),
      profile: item.profile?.fields,
    };
  }

  async delete(owner: Owner, id: string) {
    const result = await this.conversations.deleteOne({
      _id: id,
      ...liveOwner(owner),
    });
    if (!result.deletedCount) throw missing();
  }

  // Rút đồng ý: xóa lượt chat, phiếu InBody, hồ sơ và hủy câu hỏi đang xử lý trong cùng một lệnh.
  async revoke(owner: Owner, id: string) {
    const now = new Date();
    // Remove retained personal input, all historical turns, and in-flight fences together.
    const result = await this.conversations.updateOne(
      { _id: id, ...liveOwner(owner) },
      {
        $set: {
          consent: {
            version: CONSENT_VERSION,
            history: true,
            personalData: false,
            saveProfile: false,
            updatedAt: now,
          },
          revokedAt: now,
          updatedAt: now,
          turns: [],
          uploads: [],
        },
        $unset: { profile: 1, pending: 1 },
        $inc: { version: 1 },
      },
    );
    if (!result.modifiedCount) throw missing();
  }

  // Xóa hồ sơ cơ thể và các lượt chat có dùng dữ liệu cá nhân.
  async deleteProfile(owner: Owner, id: string) {
    const item = await this.owned(owner, id);
    const pendingPersonal = item.turns.some(
      (turn) => turn.id === item.pending?.id && turn.personal,
    );
    // A running turn can reference this profile. Remove personal turns and cancel its fence.
    const result = await this.conversations.updateOne(
      { _id: id, ...liveOwner(owner), version: item.version },
      {
        $pull: { turns: { personal: true } },
        $unset: { profile: 1, ...(pendingPersonal ? { pending: 1 } : {}) },
        $set: { "consent.saveProfile": false, updatedAt: new Date() },
        $inc: { version: 1 },
      },
    );
    if (!result.modifiedCount) throw changed();
  }

  // Nhận câu hỏi: gửi lại cùng mã lượt thì trả kết quả cũ, câu mới thì lưu lại rồi bắt đầu xử lý.
  async post(owner: ChatPrincipal, id: string, input: ChatMessageDto) {
    requireHistory(input.consent);
    const requestHash = requestDigest(input);
    const conversation = await this.owned(owner, id);
    const replay = conversation.turns.find(
      (turn) => turn.id === input.clientTurnId,
    );
    if (replay) {
      if (requestHash !== replay.requestHash)
        throw new ApplicationError(
          409,
          "TURN_KEY_REUSED",
          "Mã lượt chat đã được dùng cho nội dung khác",
        );
      return { turn: publicTurn(replay), version: conversation.version };
    }
    if (conversation.turnIds.includes(input.clientTurnId)) throw unavailable();
    if (conversation.consent.personalData && !input.consent.personalData) {
      throw new ApplicationError(
        409,
        "CHATBOT_REVOKE_REQUIRED",
        "Hãy dùng thao tác thu hồi đồng ý để xóa dữ liệu cá nhân đã lưu",
      );
    }
    const now = new Date();
    if (conversation.pending && conversation.pending.leaseUntil > now)
      throw busy();
    if (conversation.version !== input.conversationVersion) throw changed();
    if (conversation.turnIds.length >= MAX_TURNS) {
      throw new ApplicationError(
        409,
        "CHATBOT_HISTORY_FULL",
        "Hội thoại đã đạt giới hạn lưu, hãy tạo hội thoại mới",
      );
    }
    if (
      (input.profileInput || input.confirmedUploadId) &&
      !input.consent.personalData
    ) {
      throw new ApplicationError(
        400,
        "CHATBOT_CONSENT_REQUIRED",
        "Cần đồng ý gửi dữ liệu trước khi tư vấn cá nhân",
      );
    }
    const upload =
      input.confirmedUploadId &&
      conversation.uploads.find(
        (item) =>
          item.id === input.confirmedUploadId &&
          item.state === "CONFIRMED" &&
          item.expiresAt > now,
      );
    if (input.confirmedUploadId && !upload) throw unavailable();
    const manual = Object.fromEntries(
      Object.entries(
        input.profileInput ?? conversation.profile?.fields ?? {},
      ).filter(([, value]) => value != null),
    ) as ProfileInput;
    const profile = input.consent.personalData ? { ...manual } : undefined;
    if (profile && upload) {
      // An uploaded measurement is one measurement set. Never fill its gaps from a different date.
      for (const field of BODY_FIELDS) delete profile[field];
      Object.assign(profile, upload.fields);
    }
    if (profile) validateBody(profile);
    if (
      profile?.exclusions?.includes("NONE") &&
      profile.exclusions.length > 1
    ) {
      throw new ApplicationError(
        400,
        "CHATBOT_DIET_CONFLICT",
        "Hãy bỏ lựa chọn không dị ứng hoặc bỏ các nhóm dị ứng đã chọn",
      );
    }

    const personal = Boolean(profile && Object.keys(profile).length);
    const turn: Turn = {
      id: input.clientTurnId,
      message: input.message,
      requestHash,
      state: "PROCESSING",
      runId: randomUUID(),
      createdAt: now,
      leaseUntil: new Date(now.getTime() + LEASE_MS),
      personal,
      uploadId: input.confirmedUploadId,
    };
    const decision: QueryFilter<Conversation> = {
      _id: id,
      ...liveOwner(owner),
      version: conversation.version,
      turnIds: { $ne: turn.id },
    };
    if (upload)
      decision.uploads = {
        $elemMatch: {
          id: upload.id,
          state: "CONFIRMED",
          expiresAt: { $gt: now },
        },
      };
    const pending = { id: turn.id, leaseUntil: turn.leaseUntil };
    const profileToSave =
      input.consent.saveProfile && profile && Object.keys(manual).length
        ? {
            fields: manual,
            updatedAt: now,
            source: "SELF_REPORTED",
            consentVersion: CONSENT_VERSION,
          }
        : undefined;
    const updated = await this.conversations.updateOne(decision, {
      $set: {
        pending,
        consent: { ...input.consent, updatedAt: now },
        updatedAt: now,
        ...(profileToSave && { profile: profileToSave }),
      },
      ...(profileToSave ? {} : { $unset: { profile: 1 } }),
      $push: { turns: turn, turnIds: turn.id },
      $inc: { version: 1 },
    });
    if (!updated.modifiedCount) {
      const newer = await this.owned(owner, id);
      const duplicate = newer.turns.find(
        (item) => item.id === input.clientTurnId,
      );
      if (duplicate?.requestHash === requestHash)
        return { turn: publicTurn(duplicate), version: newer.version };
      if (newer.pending?.leaseUntil && newer.pending.leaseUntil > new Date())
        throw busy();
      throw changed();
    }
    try {
      await this.limits.quota("chat", owner.ip, owner);
    } catch (error) {
      await this.finish(owner, id, turn, {
        state: "FAILED",
        errorCode: (error as ApplicationError).code ?? "CHATBOT_FAILED",
      });
      throw error;
    }
    // Reuse only the latest turns in this owned conversation. Consultation extracts a fixed set of training preferences.
    const recent = conversation.turns.slice(-2).map((previous) => ({
      message: previous.message,
      hasTrainingPlan: Boolean(previous.result?.trainingPlan),
    }));
    void this.process(owner, id, turn, profile, recent).catch(() =>
      this.logger.warn({ code: "CHATBOT_FINALIZE_FAILED", runId: turn.runId }),
    );
    return { turn: publicTurn(turn), version: conversation.version + 1 };
  }

  private async owned(owner: Owner, id: string) {
    const item = await this.conversations
      .findOne({ _id: id, ...liveOwner(owner) })
      .lean();
    if (!item) throw missing();
    return item;
  }

  // Điều kiện "lượt chat này vẫn còn hiệu lực"; dùng khi ghi, để kết quả về muộn không ghi đè.
  private fence(
    owner: Owner,
    id: string,
    turn: Turn,
  ): QueryFilter<Conversation> {
    return {
      _id: id,
      ...liveOwner(owner),
      "pending.id": turn.id,
      "pending.leaseUntil": { $gt: new Date() },
      turns: {
        $elemMatch: { id: turn.id, runId: turn.runId, state: "PROCESSING" },
      },
      ...(turn.personal ? { "consent.personalData": true } : {}),
      ...(turn.uploadId
        ? {
            uploads: {
              $elemMatch: {
                id: turn.uploadId,
                state: "CONFIRMED",
                expiresAt: { $gt: new Date() },
              },
            },
          }
        : {}),
    };
  }

  // Xử lý câu hỏi ở phía sau: gọi phần tư vấn rồi lưu câu trả lời hoặc lỗi.
  private async process(
    owner: ChatPrincipal,
    id: string,
    turn: Turn,
    profile: ProfileInput | undefined,
    recent: { message: string; hasTrainingPlan: boolean }[],
  ) {
    const usage: Usage[] = [];
    let retrievedSources: Turn["retrievedSources"];
    const beforeCall = async () => {
      await owner.assertValid();
      if (!(await this.conversations.exists(this.fence(owner, id, turn))))
        throw unavailable();
    };
    try {
      await beforeCall();
      const result = await this.consultation.answer(
        owner,
        turn.message,
        profile,
        beforeCall,
        true,
        (chunks, embeddingUsage) => {
          retrievedSources = chunks.map(({ sourceId, chunkId, version }) => ({
            sourceId,
            chunkId,
            version,
          }));
          if (embeddingUsage) usage.push(embeddingUsage);
        },
        recent,
      );
      await beforeCall();
      await this.finish(owner, id, turn, {
        state: "COMPLETED",
        result: result.result,
        usage: result.usage,
        modelVersion: result.modelVersion,
        retrievedSources: result.retrievedSources,
      });
    } catch (error) {
      const code =
        error instanceof ApplicationError ? error.code : "CHATBOT_FAILED";
      await this.finish(owner, id, turn, {
        state: code === "PROVIDER_UNKNOWN" ? "UNKNOWN" : "FAILED",
        errorCode: code,
        usage,
        retrievedSources,
      });
    }
  }

  // Lưu kết quả của một lượt chat, chỉ khi lượt đó vẫn còn hiệu lực.
  private async finish(
    owner: Owner,
    id: string,
    turn: Turn,
    result: Partial<Turn>,
  ) {
    const updates = Object.fromEntries(
      Object.entries({
        ...result,
        promptVersion: PROMPT_VERSION,
        embeddingModel: this.config.embeddingModel,
        latencyMs: Date.now() - turn.createdAt.getTime(),
      })
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => ["turns.$[turn]." + key, value]),
    );
    await this.conversations.updateOne(
      this.fence(owner, id, turn),
      { $set: { ...updates, updatedAt: new Date() }, $unset: { pending: 1 } },
      {
        arrayFilters: [
          {
            "turn.id": turn.id,
            "turn.runId": turn.runId,
            "turn.state": "PROCESSING",
          },
        ],
      },
    );
  }
}
