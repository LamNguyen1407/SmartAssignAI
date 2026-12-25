import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import * as cookieParser from 'cookie-parser';
import { json, NextFunction, Request, Response, urlencoded } from 'express';
import { MulterErrorFilter } from './common/multer-error.filter';
import { requestIdMiddleware } from './common/request-id.middleware';
import { MAX_PATCH_BYTES } from './model/dtos/assessment/patchAssessment.dto';

function resolveTrustProxyHops(env: NodeJS.ProcessEnv): number {
  const raw = env.TRUST_PROXY_HOPS?.trim();
  if (!raw) return 0;
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Error('TRUST_PROXY_HOPS phải là số nguyên không âm');
  }
  return Number(raw);
}

// Thiết lập chung của app, tách khỏi main.ts để test được.
export function configureApp(
  app: NestExpressApplication,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const trustProxyHops = resolveTrustProxyHops(env);
  app.enableCors({
    origin: env.FRONTEND_URL || 'http://localhost:3000',
    credentials: true,
  });
  app.use(requestIdMiddleware);
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe());
  app.useGlobalFilters(new MulterErrorFilter(app.getHttpAdapter()));
  // Bản sửa đánh giá dài hơn giới hạn chung; body đã đọc ở đây thì `json` bên dưới bỏ qua.
  const patchBody = json({ limit: MAX_PATCH_BYTES });
  app.use('/assessments', (req: Request, res: Response, next: NextFunction) =>
    req.method === 'PATCH' ? patchBody(req, res, next) : next(),
  );
  // File đi qua multipart nên không bị giới hạn này.
  app.use(json({ limit: '100kb' }));
  app.use(urlencoded({ limit: '100kb', extended: true }));
  // Mặc định không tin proxy nào: client tự đặt X-Forwarded-For sẽ né được giới hạn theo IP.
  if (trustProxyHops > 0) app.set('trust proxy', trustProxyHops);
}
