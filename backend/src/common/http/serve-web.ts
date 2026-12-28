// Phần dùng chung – HTTP: backend trả luôn file giao diện đã build; đường dẫn /api và /socket.io không đi qua đây.
import type { INestApplication } from '@nestjs/common';
import { static as serveStatic, type NextFunction, type Request, type Response } from 'express';
import { accessSync, constants } from 'node:fs';
import { extname, resolve } from 'node:path';

// Cho backend trả file giao diện. Đường dẫn trang của React thì trả index.html để React tự chọn trang.
export function serveWeb(app: INestApplication, directory: string): void {
  const root = resolve(directory);
  const index = resolve(root, "index.html");
  accessSync(index, constants.R_OK);

  const assets = serveStatic(root, {
    index: false,
    redirect: false,
    setHeaders: (res, filename) => {
      if (filename === index) res.setHeader("Cache-Control", "no-store");
    },
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (
      /^\/(?:api|socket\.io)(?:\/|$)/i.test(req.path) ||
      (req.method !== "GET" && req.method !== "HEAD")
    ) {
      return next();
    }
    assets(req, res, (error) => {
      if (error || extname(req.path) || !req.accepts("html"))
        return next(error);
      res.setHeader("Cache-Control", "no-store");
      res.sendFile(index);
    });
  });
}
