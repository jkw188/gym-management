// Xác thực chatbot: xác định người chat là tài khoản hay khách (nhận ra khách bằng cookie), chặn sai Origin.
import { ExecutionContext, CanActivate, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Request, Response, CookieOptions } from 'express';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Model } from 'mongoose';
import { ApplicationError } from '../../common/errors/application-error';
import { TransactionRunner } from '../../infrastructure/transaction/transaction-runner';
import { AuthService } from '../auth/auth.service';
import { extractAccessToken } from '../auth/jwt.strategy';
import { ChatbotLimits } from './chatbot-limits.service';
import { CHAT_RETENTION, Conversation, GuestSession, Owner } from './chatbot.schema';

export const GUEST_COOKIE = "gym_chat_guest";
export const missing = () =>
  new ApplicationError(
    404,
    "CHATBOT_NOT_FOUND",
    "Không tìm thấy dữ liệu chatbot",
  );
export const digest = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
export type ChatPrincipal = Owner & {
  assertValid: () => Promise<void>;
  ip: string;
};

@Injectable()
export class ChatbotOriginGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}
  // Request có thay đổi dữ liệu phải gửi từ đúng trang web của mình.
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Request>();
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.headers.origin !== this.config.getOrThrow<string>("frontendOrigin")
    ) {
      throw new ApplicationError(
        403,
        "INVALID_ORIGIN",
        "Nguồn yêu cầu không hợp lệ",
      );
    }
    return true;
  }
}

@Injectable()
export class ChatbotPrincipalService {
  constructor(
    @InjectModel("ChatGuestSession")
    private readonly guests: Model<GuestSession>,
    @InjectModel("ChatConversation")
    private readonly conversations: Model<Conversation>,
    private readonly auth: AuthService,
    private readonly limits: ChatbotLimits,
    private readonly config: ConfigService,
    private readonly transactions: TransactionRunner,
  ) {}

  private cookie(req: Request) {
    const token: unknown = req.cookies?.[GUEST_COOKIE];
    return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token)
      ? digest(token)
      : undefined;
  }

  // Đặt cookie nhận ra khách. httpOnly: JavaScript trên trang không đọc được.
  private setCookie(response: Response, token: string, expiresAt: Date) {
    const origin = new URL(this.config.getOrThrow<string>("frontendOrigin"));
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
    const options: CookieOptions = {
      httpOnly: true,
      secure:
        this.config.get("nodeEnv") === "production" ||
        !local ||
        origin.protocol === "https:",
      sameSite: "lax",
      path: "/api/chatbot",
      expires: expiresAt,
    };
    response.cookie(GUEST_COOKIE, token, options);
  }

  private guestHash(req: Request) {
    const tokenHash = this.cookie(req);
    return tokenHash
      ? { tokenHash, expiresAt: { $gt: new Date() } }
      : undefined;
  }

  // Tạo phiên cho khách chưa đăng nhập; đã có phiên còn dùng được thì giữ nguyên.
  async openGuest(req: Request, response: Response) {
    if (req.headers.authorization !== undefined)
      throw new ApplicationError(
        409,
        "USE_ACCOUNT",
        "Hãy sử dụng phiên hội viên hiện tại",
      );
    const filter = this.guestHash(req);
    const existing = filter && (await this.guests.findOne(filter).lean());
    if (existing) return;
    await this.limits.quota("session", req.ip ?? "");
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + CHAT_RETENTION);
    await this.guests.create({
      _id: randomUUID(),
      tokenHash: digest(token),
      expiresAt,
    });
    this.setCookie(response, token, expiresAt);
  }

  // Xác định người chat là hội viên (có token) hay khách (có cookie).
  async principal(req: Request): Promise<ChatPrincipal> {
    const ip = req.ip ?? "";
    if (req.headers.authorization !== undefined) {
      const token = extractAccessToken(req);
      const member = async () => {
        const user = await this.auth.validateAccessToken(token);
        if (user.roleCode !== "MEMBER")
          throw new ApplicationError(
            403,
            "FORBIDDEN",
            "Tư vấn cá nhân dành cho khách hoặc hội viên",
          );
        return user;
      };
      const user = await member();
      return {
        ownerType: "ACCOUNT",
        ownerId: user.id,
        ip,
        assertValid: async () => {
          await member();
        },
      };
    }
    const tokenHash = this.cookie(req);
    const lookup = async () => {
      const guest =
        tokenHash &&
        (await this.guests
          .findOne({ tokenHash, expiresAt: { $gt: new Date() } })
          .lean());
      if (!guest)
        throw new ApplicationError(
          401,
          "CHATBOT_GUEST_REQUIRED",
          "Phiên khách đã hết hạn. Vui lòng mở phiên mới",
        );
      return guest;
    };
    const guest = await lookup();
    return {
      ownerType: "GUEST_SESSION",
      ownerId: guest._id,
      ip,
      assertValid: async () => {
        await lookup();
      },
    };
  }

  // Chuyển cuộc trò chuyện của khách sang tài khoản hội viên vừa đăng nhập.
  async claim(id: string, req: Request, response: Response) {
    const principal = await this.principal(req);
    if (principal.ownerType !== "ACCOUNT")
      throw new ApplicationError(
        401,
        "MEMBER_REQUIRED",
        "Cần đăng nhập hội viên",
      );
    // A retry after a committed claim is harmless, including after cookie rotation.
    if (
      await this.conversations.exists({
        _id: id,
        ownerType: "ACCOUNT",
        ownerId: principal.ownerId,
        expiresAt: { $gt: new Date() },
      })
    )
      return { id };
    const filter = this.guestHash(req);
    if (!filter) throw missing();
    const token = randomBytes(32).toString("base64url");
    const expiresAt = await this.transactions.run(async (session) => {
      const guest = await this.guests.findOne(filter).session(session).lean();
      if (!guest) throw missing();
      const rotated = await this.guests.updateOne(
        { _id: guest._id, ...filter },
        { $set: { tokenHash: digest(token) } },
        { session },
      );
      if (!rotated.modifiedCount) throw missing();
      const moved = await this.conversations.updateOne(
        {
          _id: id,
          ownerType: "GUEST_SESSION",
          ownerId: guest._id,
          expiresAt: { $gt: new Date() },
          $or: [
            { pending: { $exists: false } },
            { "pending.leaseUntil": { $lte: new Date() } },
          ],
          uploads: {
            $not: {
              $elemMatch: {
                state: "PROCESSING",
                leaseUntil: { $gt: new Date() },
              },
            },
          },
        },
        {
          $set: {
            ownerType: "ACCOUNT",
            ownerId: principal.ownerId,
            updatedAt: new Date(),
          },
          $inc: { version: 1 },
        },
        { session },
      );
      if (!moved.modifiedCount) throw missing();
      return guest.expiresAt;
    });
    this.setCookie(response, token, expiresAt);
    return { id };
  }
}
