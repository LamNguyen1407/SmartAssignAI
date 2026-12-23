import { HttpModule } from '@nestjs/axios';
import { INestApplication, Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { requestIdMiddleware } from 'src/common/request-id.middleware';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import { Role } from 'src/model/schemas/user.schema';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import {
  FakeAiHandler,
  sendJson,
  startFakeAiServer,
} from '../../../test/helpers/fake-ai-server';
import { newId } from '../../../test/helpers/fake-model';
import { AiClientService } from '../ai/ai-client.service';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { AdminJobsController } from './admin-jobs.controller';

describe('GET /admin/jobs/stats', () => {
  let app: INestApplication;
  let ai: Awaited<ReturnType<typeof startFakeAiServer>>;
  let warn: jest.SpyInstance;

  const boot = async (handler: FakeAiHandler) => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    ai = await startFakeAiServer(handler);
    const config: Partial<AiServiceConfig> = {
      baseUrl: ai.url,
      token: 'T'.repeat(40),
      requestTimeoutMs: 2000,
    };
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true }), HttpModule],
      controllers: [AdminJobsController],
      providers: [
        AiClientService,
        JwtStrategy,
        { provide: AI_SERVICE_CONFIG, useValue: config },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(requestIdMiddleware);
    app.use(cookieParser());
    await listenLocal(app);
  };
  const stats = (role: Role) =>
    request(app.getHttpServer())
      .get('/admin/jobs/stats')
      .set('Cookie', authCookie({ userId: newId(), role }));

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(async () => {
    await app.close();
    await ai.close();
    jest.restoreAllMocks();
  });

  it('matches browser-contract/job-stats.json for an admin', async () => {
    await boot((req, res) =>
      sendJson(res, 200, readContractJson('ai-contract/job-stats.json')),
    );
    const res = await stats(Role.ADMIN).expect(200);
    expect(res.body).toEqual(
      readContractJson('browser-contract/job-stats.json'),
    );
    expect(ai.requests[0]).toMatchObject({
      method: 'GET',
      url: '/v1/job-stats',
    });
  });

  it('is for admins only', async () => {
    await boot((req, res) => sendJson(res, 200, { counts: [] }));
    await stats(Role.LECTURE).expect(403);
    await stats(Role.USER).expect(403);
    await request(app.getHttpServer()).get('/admin/jobs/stats').expect(401);
    expect(ai.requests).toHaveLength(0);
  });

  it.each([503, 422])(
    'answers 503 ai_unavailable when ai-api answers %i',
    async (status) => {
      await boot((req, res) => sendJson(res, status, {}));
      const res = await stats(Role.ADMIN).expect(503);
      expect(res.body).toEqual({
        statusCode: 503,
        code: 'ai_unavailable',
        message: 'Dịch vụ AI tạm thời không dùng được, thử lại sau',
      });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('requestId=');
    },
  );
});
