// Xác thực: giới hạn đăng nhập mỗi phút – 20 lần theo IP, 5 lần theo cặp IP và số điện thoại.
import { Injectable } from "@nestjs/common";

interface Window {
  count: number;
  resetAt: number;
}
@Injectable()
export class LoginLimiter {
  // Bộ đếm nằm trong bộ nhớ: khóa -> số lần đã gọi và lúc đếm lại từ đầu. Khởi động lại backend thì mất.
  private readonly windows = new Map<string, Window>();

  // Đếm một lần đăng nhập. Trả 0 nếu còn được phép, ngược lại trả số giây phải chờ.
  consume(ip: string, normalizedPhone: string, now = Date.now()): number {
    // Dọn các bộ đếm đã hết 1 phút.
    for (const [key, window] of this.windows) if (window.resetAt <= now) this.windows.delete(key);
    // Hai giới hạn: 20 lần cho mỗi IP, 5 lần cho mỗi cặp IP + số điện thoại.
    const limits = [
      [JSON.stringify([ip]), 20],
      [JSON.stringify([ip, normalizedPhone]), 5],
    ] as const;
    // Giới hạn nào đã đầy thì tính số giây còn phải chờ, lấy số lớn nhất.
    let retryAfter = 0;
    for (const [key, max] of limits) {
      const window = this.windows.get(key);
      if (window && window.count >= max) retryAfter = Math.max(retryAfter, Math.ceil((window.resetAt - now) / 1000));
    }
    // Đã vượt thì trả số giây phải chờ và không đếm thêm.
    if (retryAfter) return retryAfter;
    // Còn được phép: tăng cả hai bộ đếm; chưa có thì tạo mới với hạn 1 phút (60_000 mili giây).
    for (const [key] of limits) {
      const window = this.windows.get(key) ?? { count: 0, resetAt: now + 60_000 };
      window.count++;
      this.windows.set(key, window);
    }
    return 0;
  }
}
