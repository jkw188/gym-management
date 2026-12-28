// Tầng dữ liệu: nơi duy nhất đọc/ghi collection registration_codes (mã OTP đăng ký của US-01),
// và mở transaction cho các thao tác với mã đăng ký.
import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { supportsTransactions } from '../../infrastructure/environment/environment-check';
import { TransactionRunner } from '../../infrastructure/transaction/transaction-runner';
import { RegistrationCode } from './schemas/registration-code.schema';

export interface NewRegistrationCode {
  email: string;
  phone: string;
  challengeHash: string;
  tokenHash: string;
  createdAt: Date;
  expiresAt: Date;
}

@Injectable()
export class RegistrationCodesRepository implements OnModuleInit {
  private transactionsSupported = false;

  constructor(
    @InjectModel("RegistrationCode")
    private readonly codes: Model<RegistrationCode>,
    @InjectConnection() private readonly connection: Connection,
    private readonly config: ConfigService,
    private readonly transactions: TransactionRunner,
  ) {}

  // Giống password_resets: ngoài production thì tự tạo index; production chỉ kiểm tra index đã có,
  // thiếu thì dừng app và yêu cầu chạy npm run ensure-indexes.
  async onModuleInit(): Promise<void> {
    // US-01-TC20: hỏi MongoDB một lần lúc khởi động xem có transaction không (replica set hoặc mongos).
    this.transactionsSupported = await supportsTransactions(this.connection);
    if (this.config.get("nodeEnv") !== "production")
      await this.codes.createIndexes();
    const actual = await this.codes.collection.listIndexes().toArray();
    for (const [key, options] of this.codes.schema.indexes()) {
      const found = actual.some(
        (index) =>
          JSON.stringify(index.key) === JSON.stringify(key) &&
          Boolean(index.unique) === Boolean(options.unique) &&
          index.expireAfterSeconds === options.expireAfterSeconds,
      );
      if (!found)
        throw new Error(
          "DATABASE_INDEXES_REQUIRED: run npm run ensure-indexes",
        );
    }
  }

  supportsTransactions(): boolean {
    return this.transactionsSupported;
  }

  // EN-02: chạy work trong một transaction; work có thể bị chạy lại nên không gửi thư trong work.
  inTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
    return this.transactions.run(work);
  }

  // US-01-F03: các mã đã gửi cho một email từ thời điểm since (dùng index email+created_at), mới nhất trước.
  // Đếm cả mã đã bị vô hiệu hóa, vì giới hạn tính theo số lần gửi thư.
  findSentSince(email: string, since: Date, session: ClientSession) {
    return this.codes
      .find({ email, created_at: { $gte: since } }, { created_at: 1 })
      .sort({ created_at: -1 })
      .session(session)
      .maxTimeMS(5000)
      .lean()
      .exec();
  }

  // US-01-TC18: gửi lại mã thì mọi mã chưa dùng, chưa bị vô hiệu của email này không dùng được nữa.
  async invalidateActive(
    email: string,
    now: Date,
    session: ClientSession,
  ): Promise<void> {
    await this.codes
      .updateMany(
        {
          email,
          used_at: { $exists: false },
          invalidated_at: { $exists: false },
        },
        { $set: { invalidated_at: now } },
        { session, runValidators: true },
      )
      .maxTimeMS(5000)
      .exec();
  }

  // US-01-F04: tìm mã theo challenge_hash (bước kiểm mã sơ bộ, ngoài transaction).
  findByChallengeHash(challengeHash: string) {
    return this.codes
      .findOne({ challenge_hash: challengeHash })
      .maxTimeMS(5000)
      .lean()
      .exec();
  }

  // US-01-TC15: nhập sai mã thì attempts+1; lần sai thứ maxAttempts thì vô hiệu hóa mã luôn trong CÙNG một lệnh.
  // Điều kiện lọc bảo đảm chỉ tăng trên mã còn dùng được, kể cả khi nhiều lần nhập sai đến cùng lúc.
  async recordWrongAttempt(
    id: Types.ObjectId,
    maxAttempts: number,
    now: Date,
  ): Promise<void> {
    const nextAttempts = { $add: ["$attempts", 1] };
    await this.codes
      .updateOne(
        {
          _id: id,
          used_at: { $exists: false },
          invalidated_at: { $exists: false },
          attempts: { $lt: maxAttempts },
          expires_at: { $gt: now },
        },
        [
          {
            $set: {
              attempts: nextAttempts,
              // $$REMOVE: chưa tới lần cuối thì không tạo field invalidated_at.
              invalidated_at: {
                $cond: [{ $gte: [nextAttempts, maxAttempts] }, now, "$$REMOVE"],
              },
            },
          },
        ],
        { updatePipeline: true },
      )
      .maxTimeMS(5000)
      .exec();
  }

  // US-01-F05: đánh dấu mã đã dùng trong transaction tạo account. Chỉ thành công khi mã vẫn còn dùng được,
  // nên hai xác nhận cùng một mã thì chỉ một bên đánh dấu được (US-01-TC07). Trả false nếu không đánh dấu được.
  async markUsed(
    id: Types.ObjectId,
    maxAttempts: number,
    now: Date,
    session: ClientSession,
  ): Promise<boolean> {
    const result = await this.codes
      .updateOne(
        {
          _id: id,
          used_at: { $exists: false },
          invalidated_at: { $exists: false },
          attempts: { $lt: maxAttempts },
          expires_at: { $gt: now },
        },
        { $set: { used_at: now } },
        { session, runValidators: true },
      )
      .maxTimeMS(5000)
      .exec();
    return result.modifiedCount === 1;
  }

  // US-01-F03: lưu mã mới, chỉ có hash; attempts bắt đầu từ 0.
  async create(
    input: NewRegistrationCode,
    session: ClientSession,
  ): Promise<Types.ObjectId> {
    const [code] = await this.codes.create(
      [
        {
          email: input.email,
          phone: input.phone,
          challenge_hash: input.challengeHash,
          token_hash: input.tokenHash,
          attempts: 0,
          created_at: input.createdAt,
          expires_at: input.expiresAt,
        },
      ],
      { session },
    );
    return code._id;
  }
}
