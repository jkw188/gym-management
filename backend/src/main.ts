// Điểm khởi chạy backend: tạo ứng dụng NestJS, gắn cấu hình HTTP, bật tiến trình nền rồi mở cổng.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import { configureHttp } from './common/http/configure-http';
import { serveWeb } from './common/http/serve-web';
import { ConfigurationError } from './config/configuration';
import { NotificationOutboxService } from './modules/notifications/notification-outbox.service';
import { OrderExpiryWorker } from './modules/orders/order-expiry.worker';
import { RemindersWorker } from './modules/reminders/reminders.worker';
import { VnpayReconcileWorker } from './modules/payments/vnpay-reconcile.worker';
import { EnvironmentCheck } from './infrastructure/environment/environment-check';

// Tạo ứng dụng, áp cấu hình, kiểm tra điều kiện rồi mở cổng nhận request.
async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: false,
    abortOnError: false,
    bodyParser: false,
  });
  const config = app.get(ConfigService);
  configureHttp(app);
  app.enableShutdownHooks();
  const port = config.getOrThrow<number>("port");
  const host = process.env.RAILWAY_SERVICE_ID ? "0.0.0.0" : undefined;
  try {
    if (process.env.WEB_DIST_DIR) serveWeb(app, process.env.WEB_DIST_DIR);
    // UAT must fail closed before opening the HTTP port, including transaction rollback capability.
    if (config.get("deploymentEnvironment") === "uat") {
      await app.init();
      await app.get(EnvironmentCheck).assertReady();
    }
    if (host) await app.listen(port, host);
    else await app.listen(port);
  } catch (error) {
    await app.close();
    throw error;
  }
  // EN-03 spec 1.2 (TC18): chỉ tiến trình HTTP server chạy outbox worker; app.close() sẽ tắt worker.
  app.get(NotificationOutboxService).start();
  app.get(OrderExpiryWorker).start();
  app.get(RemindersWorker).start();
  // US-68 bước 7: worker đối soát QUERYDR (không làm gì khi VNPAY chưa cấu hình).
  app.get(VnpayReconcileWorker).start();
  console.info(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      code: "APPLICATION_STARTED",
      host,
      port,
    }),
  );
}
void bootstrap().catch((error: unknown) => {
  console.error(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      code: "STARTUP_FAILED",
      message:
        error instanceof ConfigurationError
          ? error.message
          : "Startup failed; check database availability and run npm run ensure-indexes",
    }),
  );
  process.exitCode = 1;
});
