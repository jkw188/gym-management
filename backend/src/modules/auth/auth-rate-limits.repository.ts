// Tầng dữ liệu: nơi duy nhất đọc/ghi collection auth_rate_limits.
import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';
import { isDuplicateKey } from '../../common/http/http-error.filter';
import { AuthRateLimit } from './schemas/auth-rate-limit.schema';

@Injectable()
export class AuthRateLimitsRepository implements OnModuleInit {
  constructor(
    @InjectModel("AuthRateLimit") private readonly limits: Model<AuthRateLimit>,
    private readonly config: ConfigService,
  ) {}

  // Chạy khi backend khởi động: tạo index (trừ production) rồi kiểm tra index đã đủ.
  async onModuleInit(): Promise<void> {
    if (this.config.get("nodeEnv") !== "production") await this.limits.createIndexes();
    // Production chỉ kiểm tra index đã có, giống auth_sessions.
    const actual = await this.limits.collection.listIndexes().toArray();
    for (const [key, options] of this.limits.schema.indexes()) {
      const found = actual.some(
        (index) =>
          JSON.stringify(index.key) === JSON.stringify(key) &&
          Boolean(index.unique) === Boolean(options.unique) &&
          index.expireAfterSeconds === options.expireAfterSeconds,
      );
      if (!found) throw new Error("DATABASE_INDEXES_REQUIRED: run npm run ensure-indexes");
    }
  }

  // Tăng bộ đếm và trả về số đếm mới cùng thời điểm hết khung.
  async increment(key: string, windowMs: number): Promise<{ count: number; expiresAt: Date }> {
    const now = new Date();
    // Reset khung hết hạn và tăng count trong cùng một lệnh; không xóa khung giữa hai request.
    // Không phụ thuộc TTL đã dọn hay chưa. Unique key bảo vệ upsert từ nhiều instance.
    // Biểu thức MongoDB: khung đã hết hạn, hoặc bộ đếm chưa có (khi đó coi như hết hạn).
    const expired = { $lte: [{ $ifNull: ["$expires_at", now] }, now] };
    const increment = () =>
      this.limits
        .findOneAndUpdate(
          { key },
          [
            {
              $set: {
                // Hết hạn thì đếm lại từ 1 và mở khung mới; còn hạn thì cộng thêm 1 và giữ nguyên khung.
                count: { $cond: [expired, 1, { $add: ["$count", 1] }] },
                window_start: { $cond: [expired, now, "$window_start"] },
                expires_at: { $cond: [expired, new Date(now.getTime() + windowMs), "$expires_at"] },
              },
            },
          ],
          { upsert: true, returnDocument: "after", updatePipeline: true },
        )
        .maxTimeMS(5000)
        .orFail()
        .exec();
    const counter = await increment().catch((error) => {
      if (!isDuplicateKey(error)) throw error;
      return increment(); // Instance khác vừa tạo key; lần này tăng trên document đã tồn tại.
    });
    return { count: Number(counter.count), expiresAt: counter.expires_at };
  }

  // US-01-TC18: ghi một document khóa theo key TRONG transaction của nơi gọi. Hai transaction cùng key ghi cùng
  // một document nên MongoDB chỉ cho một bên commit; bên kia bị chạy lại và đọc thấy dữ liệu bên thắng vừa ghi.
  // count chỉ để biết khóa đã được ghi bao nhiêu lần; TTL expires_at tự dọn document sau holdMs.
  async lockInTransaction(key: string, holdMs: number, session: ClientSession): Promise<void> {
    const now = new Date();
    await this.limits
      .updateOne(
        { key },
        { $inc: { count: 1 }, $set: { expires_at: new Date(now.getTime() + holdMs) }, $setOnInsert: { window_start: now } },
        { upsert: true, session, runValidators: true },
      )
      .maxTimeMS(5000)
      .exec();
  }

  // Giảm bộ đếm đi 1, dùng để trả lại lượt đã giữ.
  async decrement(key: string): Promise<void> {
    await this.limits
      .updateOne({ key }, { $inc: { count: -1 } })
      .maxTimeMS(5000)
      .exec();
  }
}
