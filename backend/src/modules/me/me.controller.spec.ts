import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { Role, User } from 'src/model/schemas/user.schema';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { ConsentService, LLM_CONSENT_VERSION } from './consent.service';
import { MeController } from './me.controller';

describe('Consent to send data to the LLM provider (HTTP)', () => {
  let app: INestApplication;
  let users: any;
  let consent: ConsentService;
  const fresh = { userId: newId(), role: Role.USER };
  const other = { userId: newId(), role: Role.USER };
  const old = { userId: newId(), role: Role.USER };
  const oldAt = new Date('2026-11-01T00:00:00.000Z');

  beforeEach(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    users = fakeModel([
      { _id: fresh.userId },
      { _id: other.userId },
      {
        _id: old.userId,
        llmConsentAt: oldAt,
        llmConsentVersion: LLM_CONSENT_VERSION - 1,
      },
    ]);
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
      controllers: [MeController],
      providers: [
        ConsentService,
        JwtStrategy,
        { provide: getModelToken(User.name), useValue: users },
      ],
    }).compile();
    consent = moduleRef.get(ConsentService);
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    await listenLocal(app);
  });

  afterEach(async () => {
    await app?.close();
  });

  const get = (who: { userId: string; role: Role }) =>
    request(app.getHttpServer())
      .get('/me/llm-consent')
      .set('Cookie', authCookie(who));
  const post = (who: { userId: string; role: Role }) =>
    request(app.getHttpServer())
      .post('/me/llm-consent')
      .set('Cookie', authCookie(who));

  it('requires a cookie', async () => {
    await request(app.getHttpServer()).get('/me/llm-consent').expect(401);
    await request(app.getHttpServer()).post('/me/llm-consent').expect(401);
  });

  it('starts with consentedAt null and the current version', async () => {
    const res = await get(fresh).expect(200);
    expect(res.body).toEqual({ consentedAt: null, version: 3 });
    expect(LLM_CONSENT_VERSION).toBe(3);
  });

  it('POST records consent with an ISO timestamp and the version, answering 200', async () => {
    const res = await post(fresh).expect(200);
    expect(res.body.version).toBe(LLM_CONSENT_VERSION);
    expect(new Date(res.body.consentedAt).toISOString()).toBe(
      res.body.consentedAt,
    );
    expect(users.docs[0].llmConsentVersion).toBe(LLM_CONSENT_VERSION);
  });

  it('keeps the first timestamp when the same version is posted again', async () => {
    const first = await post(fresh).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 15));
    const second = await post(fresh).expect(200);
    expect(second.body.consentedAt).toBe(first.body.consentedAt);
    const read = await get(fresh).expect(200);
    expect(read.body).toEqual(first.body);
  });

  it('does not leak consent to another user', async () => {
    await post(fresh).expect(200);
    const res = await get(other).expect(200);
    expect(res.body.consentedAt).toBeNull();
  });

  it('treats consent to an older version as not consented, and re-consent writes the new time', async () => {
    expect((await get(old).expect(200)).body.consentedAt).toBeNull();
    expect(await consent.hasConsented(old.userId)).toBe(false);
    const res = await post(old).expect(200);
    expect(new Date(res.body.consentedAt).getTime()).toBeGreaterThan(
      oldAt.getTime(),
    );
    expect(users.docs[2].llmConsentVersion).toBe(LLM_CONSENT_VERSION);
    expect(await consent.hasConsented(old.userId)).toBe(true);
  });

  it('hasConsented(user, next version) is false for a user who consented to the current version', async () => {
    await post(fresh).expect(200);
    expect(await consent.hasConsented(fresh.userId)).toBe(true);
    expect(
      await consent.hasConsented(fresh.userId, LLM_CONSENT_VERSION + 1),
    ).toBe(false);
  });
});
