// Tầng nghiệp vụ: giới hạn số lần đổi mật khẩu theo US-67-F05, bộ đếm lưu trong MongoDB.
// Tối đa 20 request/IP và 5 lần sai mật khẩu hiện tại/account+IP trong mỗi khung 15 phút.
import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { RateLimitedError } from '../../common/errors/application-error';
import { AuthRateLimitsRepository } from './auth-rate-limits.repository';

const WINDOW_MS = 15 * 60 * 1000;
const MAX_REQUESTS_PER_IP = 20;
const MAX_WRONG_ATTEMPTS = 5;

@Injectable()
export class ChangePasswordLimiter {
  constructor(private readonly limits: AuthRateLimitsRepository) {}

  // Đếm mọi request đổi mật khẩu của một IP; quá 20 lần trong 15 phút thì báo 429.
  async consumeRequest(ip: string): Promise<void> {
    await this.consume(this.requestKey(ip), MAX_REQUESTS_PER_IP);
  }

  // Giữ chỗ TRƯỚC khi verify để nhiều yêu cầu chạy song song cũng không thử quá 5 lần (US-67-TC10).
  async reserveAttempt(accountId: string, ip: string): Promise<void> {
    await this.consume(this.attemptKey(accountId, ip), MAX_WRONG_ATTEMPTS);
  }

  // Trả lại chỗ đã giữ khi lần thử không phải là sai mật khẩu.
  async releaseAttempt(accountId: string, ip: string): Promise<void> {
    await this.limits.decrement(this.attemptKey(accountId, ip));
  }

  // US-67-TC10: khung 15 phút tính từ lần đếm đầu tiên của key, nên Retry-After là thời gian còn lại của khung đó.
  private async consume(key: string, max: number): Promise<void> {
    // Tăng bộ đếm trong database rồi nhận lại số đếm mới và lúc hết khung.
    const { count, expiresAt } = await this.limits.increment(key, WINDOW_MS);
    // Vượt giới hạn thì báo lỗi kèm số giây còn lại (đổi mili giây sang giây, làm tròn lên, ít nhất là 1).
    if (count > max) {
      const retryAfter = Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1000));
      throw new RateLimitedError(retryAfter);
    }
  }

  // Chỉ lưu giá trị băm, không lưu IP hay id tài khoản thô trong bộ đếm.
  private requestKey(ip: string): string {
    return createHash("sha256").update(`change-password:ip:${ip}`).digest("hex");
  }

  // Khóa đếm số lần nhập sai, tính riêng cho từng cặp tài khoản và IP.
  private attemptKey(accountId: string, ip: string): string {
    return createHash("sha256").update(`change-password:attempt:${accountId}:${ip}`).digest("hex");
  }
}
