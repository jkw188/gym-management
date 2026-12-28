// Xác thực: giới hạn 5 yêu cầu đăng ký mỗi phút theo IP và chặn body không phải JSON.
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Request, Response } from 'express';
import { ApplicationError } from '../../common/errors/application-error';

@Injectable()
export class RegistrationLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  // Đếm một lần đăng ký theo IP. Trả 0 nếu còn được phép, ngược lại trả số giây phải chờ.
  consume(ip: string, now = Date.now()): number {
    // Dọn các bộ đếm đã hết 1 phút.
    for (const [key, window] of this.windows) if (window.resetAt <= now) this.windows.delete(key);
    // Lấy bộ đếm của IP này, chưa có thì tạo mới với hạn 1 phút.
    const window = this.windows.get(ip) ?? { count: 0, resetAt: now + 60_000 };
    // Đã đủ 5 lần thì trả số giây còn phải chờ.
    if (window.count >= 5) return Math.ceil((window.resetAt - now) / 1000);
    window.count++;
    this.windows.set(ip, window);
    return 0;
  }
}

@Injectable()
export class RegistrationGuard implements CanActivate {
  constructor(private readonly limiter: RegistrationLimiter) {}

  // Chặn trước khi vào controller nếu gọi quá nhiều hoặc body không phải JSON.
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const retryAfter = this.limiter.consume(req.ip ?? req.socket.remoteAddress ?? "unknown");
    // Gọi quá nhiều: báo 429 kèm số giây phải chờ.
    if (retryAfter) {
      context.switchToHttp().getResponse<Response>().setHeader("Retry-After", retryAfter);
      throw new ApplicationError(429, "TOO_MANY_REQUESTS", "Quá nhiều yêu cầu đăng ký. Vui lòng thử lại sau");
    }
    // Body phải là JSON và là một object: không rỗng, không phải mảng.
    if (!req.is("application/json") || !req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      throw new ApplicationError(400, "VALIDATION_ERROR", "Yêu cầu phải có body JSON object");
    }
    return true;
  }
}
