// Tầng nghiệp vụ (tiến trình nền) – US-68 bước 7: worker đối soát VNPAY. Mỗi 30 giây hỏi QUERYDR các attempt tới hạn
// (backoff 1, 5, 15 phút rồi MANUAL – spec mục 5). Chỉ tiến trình HTTP server chạy worker (main.ts), app.close() tắt worker.
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { VnpayReconcileService } from './vnpay-reconcile.service';

const TICK_MS = 30_000;

@Injectable()
export class VnpayReconcileWorker implements OnModuleDestroy {
  private readonly logger = new Logger(VnpayReconcileWorker.name);
  private timer?: NodeJS.Timeout;
  private ticking = false;

  constructor(private readonly reconcile: VnpayReconcileService) {}

  // Bắt đầu chạy nền: hỏi ngay một lần, sau đó cứ 30 giây hỏi lại. Gọi hai lần cũng chỉ có một bộ hẹn giờ.
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    void this.tick(); // khởi động lại thì hỏi ngay các attempt đã quá hạn
  }

  // Tắt bộ hẹn giờ khi backend dừng.
  onModuleDestroy(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  // Mỗi nhịp hỏi lại VNPAY các lần thanh toán đến hạn đối soát.
  private async tick(): Promise<void> {
    // Chỉ chặn hai lượt chồng nhau trong CÙNG instance; giữa các instance dùng claimForReconcile trong DB.
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.reconcile.runDue();
    } catch {
      this.logger.error("VNPAY_RECONCILE_SCAN_FAILED");
    } finally {
      this.ticking = false;
    }
  }
}
