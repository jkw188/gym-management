// Phần dùng chung – HTTP: cài đặt chung cho mọi API (tiền tố /api, kiểm tra dữ liệu, bắt lỗi, header).
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ValidationError } from 'class-validator';
import { json, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { ApplicationError, ErrorDetail } from '../errors/application-error';
import { HttpErrorFilter } from './http-error.filter';
import cookieParser from 'cookie-parser';

// Đổi lỗi kiểm tra dữ liệu của NestJS thành danh sách {field, message}, gồm cả lỗi của object lồng bên trong.
function validationDetails(
  errors: ValidationError[],
  prefix = "",
): ErrorDetail[] {
  return errors.flatMap((error) => {
    // Unknown client-supplied property names must not be reflected into errors/logs.
    const field = error.constraints?.whitelistValidation
      ? "unknownField"
      : `${prefix}${error.property}`;
    const own = Object.keys(error.constraints ?? {}).map(() => ({
      field,
      message: "Trường không hợp lệ hoặc không được phép",
    }));
    return [...own, ...validationDetails(error.children ?? [], `${field}.`)];
  });
}

// Áp dụng cài đặt chung cho mọi request: tiền tố /api, mã requestId để tra cứu, kiểm tra dữ liệu và bắt lỗi.
export function configureHttp(app: INestApplication): void {
  const config = app.get(ConfigService);
  // Only enable one trusted hop behind the isolated EN-07 reverse proxy; never trust arbitrary chains.
  app
    .getHttpAdapter()
    .getInstance()
    .set("trust proxy", config.get<number>("trustProxyHops", 0));
  app.setGlobalPrefix("api");
  app.use(
    (
      req: Request & { requestId?: string },
      res: Response,
      next: NextFunction,
    ) => {
      req.requestId = randomUUID();
      res.setHeader("X-Request-Id", req.requestId);
      if (
        req.path === "/api/auth" ||
        req.path.startsWith("/api/auth/") ||
        req.path === "/api/chatbot" ||
        req.path.startsWith("/api/chatbot/")
      )
        res.setHeader("Cache-Control", "no-store");
      next();
    },
  );
  app.enableCors({
    origin: config.getOrThrow<string>("frontendOrigin"),
    credentials: true,
    exposedHeaders: ["X-Request-Id", "Retry-After"],
  });
  app.use(cookieParser());
  app.use(json({ limit: "100kb" }));
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      transformOptions: { enableImplicitConversion: false },
      validationError: { target: false, value: false },
      exceptionFactory: (errors) =>
        new ApplicationError(
          400,
          "VALIDATION_ERROR",
          "Dữ liệu không hợp lệ",
          validationDetails(errors),
        ),
    }),
  );
  app.useGlobalFilters(new HttpErrorFilter());
  // EN-03 bước 3: Socket.IO chạy chung cổng với HTTP (namespace /notifications).
  app.useWebSocketAdapter(new IoAdapter(app));
  if (config.get("nodeEnv") !== "production") {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle("Gym Management API")
        .setVersion("1.0")
        .addBearerAuth()
        .build(),
    );
    SwaggerModule.setup("api/docs", app, document);
  }
}
