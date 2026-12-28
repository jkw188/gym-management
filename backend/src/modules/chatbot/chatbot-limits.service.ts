// Tầng nghiệp vụ: giới hạn lượt dùng chatbot theo IP, theo người dùng và theo chi phí mỗi ngày.
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHmac } from 'node:crypto';
import { Model } from 'mongoose';
import { ApplicationError, RateLimitedError } from '../../common/errors/application-error';
import { ChatbotConfig } from './chatbot.config';
import { ChatCounter, DAY, Owner } from './chatbot.schema';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class ChatbotLimits {
  constructor(
    @InjectModel("ChatCounter") private readonly counters: Model<ChatCounter>,
    private readonly config: ChatbotConfig,
    private readonly appConfig: ConfigService,
  ) {}

  private get day() {
    return Math.floor((Date.now() + 7 * 3_600_000) / DAY);
  }

  // Băm IP trước khi lưu, để không giữ địa chỉ IP thật.
  private ipKey(ip: string) {
    return createHmac(
      "sha256",
      this.appConfig.getOrThrow<string>("jwtAccessSecret"),
    )
      .update(ip)
      .digest("hex");
  }

  // Kiểm tra và trừ lượt dùng trong ngày theo IP và theo người dùng; riêng chat còn giới hạn mỗi phút.
  async quota(
    kind: "chat" | "upload" | "session" | "conversation",
    ip: string,
    owner?: Owner,
  ) {
    const day = this.day;
    const expiresAt = new Date((day + 1) * DAY - 7 * 3_600_000);
    const minute = Math.floor(Date.now() / 60_000);
    const ipLimit = { chat: 80, upload: 15, session: 30, conversation: 60 }[
      kind
    ];
    const checks = [
      {
        key: kind + ":ip:" + day + ":" + this.ipKey(ip),
        cap: ipLimit,
        expiry: expiresAt,
      },
    ];
    if (owner) {
      const subject = owner.ownerType + ":" + owner.ownerId;
      const dailyCap = {
        chat: owner.ownerType === "ACCOUNT" ? 20 : 5,
        upload: 3,
        conversation: 15,
        session: 30,
      }[kind];
      checks.unshift({
        key: kind + ":owner:" + day + ":" + subject,
        cap: dailyCap,
        expiry: expiresAt,
      });
      if (kind === "chat")
        checks.unshift({
          key: kind + ":minute:" + minute + ":" + subject,
          cap: 5,
          expiry: new Date((minute + 1) * 60_000),
        });
    }
    for (const check of checks) {
      if (!(await this.reserve(check.key, check.cap, 1, check.expiry))) {
        throw new RateLimitedError(
          Math.max(1, Math.ceil((check.expiry.getTime() - Date.now()) / 1000)),
        );
      }
    }
  }

  // Giữ trước một khoản chi phí AI trước khi gọi; hết ngân sách ngày hoặc tổng thì từ chối.
  async reserveCost(micros: number) {
    const day = this.day;
    const daily = "budget:daily:" + this.config.book + ":" + day;
    const total = "budget:total:" + this.config.book;
    const exceeded = () =>
      new ApplicationError(
        429,
        "CHATBOT_BUDGET_EXHAUSTED",
        "Đã hết ngân sách AI cho phép",
      );
    if (!(await this.reserve(daily, this.config.budgetMicros, micros)))
      throw exceeded();
    if (!(await this.reserve(total, this.config.demoBudgetMicros, micros))) {
      await this.release(daily, micros);
      throw exceeded();
    }
    return async (actual: number) => {
      const difference = micros - actual;
      if (difference === 0) return;
      await this.release(daily, difference);
      await this.release(total, difference);
    };
  }

  // Cộng vào bộ đếm chỉ khi chưa vượt trần. Làm trong một lệnh nên nhiều request cùng lúc vẫn không vượt.
  private async reserve(
    key: string,
    cap: number,
    amount: number,
    expiresAt?: Date,
  ) {
    if (amount > cap) return false;
    // Establish the counter by its unique _id before the conditional increment.
    try {
      await this.counters.updateOne(
        { _id: key },
        { $setOnInsert: { amount: 0, expiresAt } },
        { upsert: true },
      );
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
    const result = await this.counters.updateOne(
      { _id: key, amount: { $lte: cap - amount } },
      { $inc: { amount } },
    );
    return result.modifiedCount === 1;
  }

  private async release(key: string, amount: number) {
    await this.counters.updateOne({ _id: key }, { $inc: { amount: -amount } });
  }
}
