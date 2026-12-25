import { HttpException, INestApplication, Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import mongoose, { Connection, Model } from 'mongoose';
import * as request from 'supertest';
import { SELF_CHECK_CONFIG, SelfCheckConfig } from 'src/config/self-check';
import {
  SelfCheckQuota,
  SelfCheckQuotaDocument,
  SelfCheckQuotaSchema,
} from 'src/model/schemas/selfCheckQuota.schema';
import { Role } from 'src/model/schemas/user.schema';
import { everyAccountExists } from '../../../test/helpers/accounts';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { JwtStrategy } from '../strategies/jwt.strategy';
import {
  SELF_CHECK_CLOCK,
  SelfCheckQuotaService,
} from './self-check-quota.service';
import { SelfCheckController } from './self-check.controller';

const config = (dailyQuota: number): SelfCheckConfig => ({
  studentRefSecret: 'S'.repeat(32),
  dailyQuota,
  submitFileMaxBytes: 1024,
});

const student = { userId: newId(), role: Role.USER };
const lecturer = { userId: newId(), role: Role.LECTURE };
const admin = { userId: newId(), role: Role.ADMIN };

describe('SelfCheckQuotaService', () => {
  let now: Date;
  let model: any;
  let service: SelfCheckQuotaService;

  beforeEach(() => {
    now = new Date('2026-12-11T10:00:00Z');
    model = fakeModel();
    service = new SelfCheckQuotaService(
      model,
      config(2),
      () => now,
      everyAccountExists.useValue,
    );
  });
  afterEach(() => jest.restoreAllMocks());

  const rejection = async (): Promise<HttpException> => {
    try {
      await service.consume(student);
    } catch (error) {
      return error as HttpException;
    }
    throw new Error('consume không ném lỗi');
  };

  it('gives tickets up to the limit, then 429 with limit and resetAt', async () => {
    const ticket = { userId: student.userId, day: '2026-12-11' };
    expect(await service.consume(student)).toEqual(ticket);
    expect(await service.consume(student)).toEqual(ticket);
    const error = await rejection();
    expect(error.getStatus()).toBe(429);
    expect(error.getResponse()).toEqual({
      statusCode: 429,
      code: 'self_check_quota_exceeded',
      message:
        'Bạn đã dùng hết 2 lượt tự kiểm tra của hôm nay. Lượt được làm mới lúc 00:00 giờ Việt Nam.',
      limit: 2,
      resetAt: '2026-12-11T17:00:00.000Z',
    });
    expect(model.docs[0].count).toBe(2);
  });

  it('gives the run back on refund and never goes below zero', async () => {
    const ticket = await service.consume(student);
    await service.consume(student);
    await service.refund(ticket);
    expect(await service.consume(student)).toEqual(ticket);
    for (let i = 0; i < 3; i++) await service.refund(ticket);
    expect(model.docs[0].count).toBe(0);
  });

  it('starts a new count at midnight Vietnam time', async () => {
    await service.consume(student);
    await service.consume(student);
    now = new Date('2026-12-11T17:00:01Z');
    expect(await service.consume(student)).toEqual({
      userId: student.userId,
      day: '2026-12-12',
    });
  });

  it('does not count lecturers and admins', async () => {
    expect(await service.consume(lecturer)).toBeNull();
    expect(await service.consume(admin)).toBeNull();
    await service.refund(null);
    expect(model.docs).toHaveLength(0);
    expect(model.updateOne).not.toHaveBeenCalled();
  });

  it('ignores a duplicate key on the first step but not another error', async () => {
    const failOnce = (error: Error) =>
      model.updateOne.mockReturnValueOnce({
        exec: () => Promise.reject(error),
      });
    await service.consume(student);
    failOnce(Object.assign(new Error('E11000'), { code: 11000 }));
    expect(await service.consume(student)).not.toBeNull();
    failOnce(new Error('db down'));
    await expect(service.consume(student)).rejects.toThrow('db down');
  });

  it('logs a failed refund instead of throwing', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const ticket = await service.consume(student);
    model.updateOne.mockReturnValueOnce({
      exec: () => Promise.reject(new Error('db down')),
    });
    await expect(service.refund(ticket)).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0][0]).toContain(
      'self_check_refund_failed day=2026-12-11',
    );
    expect(logged.mock.calls[0][0]).not.toContain(student.userId);
  });
});

describe('GET /self-check/quota', () => {
  let app: INestApplication;
  let model: any;

  beforeEach(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    model = fakeModel();
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
      controllers: [SelfCheckController],
      providers: [
        everyAccountExists,
        SelfCheckQuotaService,
        JwtStrategy,
        { provide: getModelToken(SelfCheckQuota.name), useValue: model },
        { provide: SELF_CHECK_CONFIG, useValue: config(2) },
        {
          provide: SELF_CHECK_CLOCK,
          useValue: () => new Date('2026-12-11T10:00:00Z'),
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    await listenLocal(app);
  });
  afterEach(() => app.close());

  const quotaOf = async (who: { userId: string; role: Role }) =>
    (
      await request(app.getHttpServer())
        .get('/self-check/quota')
        .set('Cookie', authCookie(who))
        .expect(200)
    ).body;
  const resetAt = '2026-12-11T17:00:00.000Z';

  it('shows the used and remaining runs without writing', async () => {
    expect(await quotaOf(student)).toEqual({
      used: 0,
      limit: 2,
      remaining: 2,
      resetAt,
    });
    expect(model.docs).toHaveLength(0);
    await app.get(SelfCheckQuotaService).consume(student);
    expect(await quotaOf(student)).toEqual({
      used: 1,
      limit: 2,
      remaining: 1,
      resetAt,
    });
  });

  it('never shows a negative remainder after the limit was lowered', async () => {
    model.docs.push({ userId: student.userId, day: '2026-12-11', count: 5 });
    expect(await quotaOf(student)).toMatchObject({ used: 5, remaining: 0 });
  });

  it('shows no limit to lecturers and admins', async () => {
    for (const who of [lecturer, admin]) {
      expect(await quotaOf(who)).toEqual({
        used: 0,
        limit: null,
        remaining: null,
        resetAt,
      });
    }
  });

  it('answers 401 without a cookie', async () => {
    await request(app.getHttpServer()).get('/self-check/quota').expect(401);
  });
});

describeMongo('SelfCheckQuotaService on MongoDB', (uri) => {
  let connection: Connection;
  let model: Model<SelfCheckQuotaDocument>;

  beforeAll(async () => {
    connection = await mongoose
      .createConnection(uri, { dbName: randomDbName() })
      .asPromise();
    model = connection.model<SelfCheckQuotaDocument>(
      SelfCheckQuota.name,
      SelfCheckQuotaSchema as any,
    );
    await model.init();
  }, 30000);

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  it('creates the unique (userId, day) index and the 3 day TTL index', async () => {
    expect(model.collection.collectionName).toBe('selfcheckquotas');
    const indexes = await model.collection.indexes();
    expect(indexes).toContainEqual(
      expect.objectContaining({ key: { userId: 1, day: 1 }, unique: true }),
    );
    expect(indexes).toContainEqual(
      expect.objectContaining({
        key: { createdAt: 1 },
        expireAfterSeconds: 259200,
      }),
    );
  });

  it('lets exactly the daily quota through when 20 runs arrive at once', async () => {
    // Đồng hồ thật: createdAt cũ hơn 3 ngày thì TTL monitor xoá bản ghi giữa test.
    const service = new SelfCheckQuotaService(
      model,
      config(5),
      () => new Date(),
      everyAccountExists.useValue,
    );
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => service.consume(student)),
    );
    const refused = results.filter((r) => r.status === 'rejected');
    expect(refused).toHaveLength(15);
    for (const r of refused) expect(r.reason.getStatus()).toBe(429);
    const docs = await model.find({}).exec();
    expect(docs).toHaveLength(1);
    expect(docs[0].count).toBe(5);
  });
});
