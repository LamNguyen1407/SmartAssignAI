import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { configureApp } from './app.setup';
import { listenLocal } from '../test/helpers/auth';

@Controller('probe')
class ProbeController {
  @Post()
  echo(@Body() body: unknown) {
    return { ok: true, size: JSON.stringify(body).length };
  }

  @Get('ip')
  ip(@Req() req) {
    return { ip: req.ip };
  }
}

async function makeApp(env: NodeJS.ProcessEnv = {}) {
  const moduleRef = await Test.createTestingModule({
    controllers: [ProbeController],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app, env);
  await listenLocal(app);
  return app;
}

describe('configureApp', () => {
  let app: NestExpressApplication | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('rejects JSON bodies over 100kb and accepts small ones', async () => {
    app = await makeApp();
    const big = { text: 'a'.repeat(200 * 1024) };
    await request(app.getHttpServer()).post('/probe').send(big).expect(413);
    await request(app.getHttpServer())
      .post('/probe')
      .send({ text: 'ok' })
      .expect(201);
  });

  it('generates a 36 character request id when none is sent', async () => {
    app = await makeApp();
    const res = await request(app.getHttpServer()).get('/probe/ip');
    expect(res.headers['x-request-id']).toHaveLength(36);
  });

  it('echoes a valid request id and replaces an invalid one', async () => {
    app = await makeApp();
    const ok = await request(app.getHttpServer())
      .get('/probe/ip')
      .set('X-Request-Id', 'abc-12345');
    expect(ok.headers['x-request-id']).toBe('abc-12345');
    const bad = await request(app.getHttpServer())
      .get('/probe/ip')
      .set('X-Request-Id', 'a b');
    expect(bad.headers['x-request-id']).not.toBe('a b');
    expect(bad.headers['x-request-id']).toHaveLength(36);
  });

  it('trusts X-Forwarded-For only when TRUST_PROXY_HOPS > 0', async () => {
    app = await makeApp({ TRUST_PROXY_HOPS: '1' });
    const trusted = await request(app.getHttpServer())
      .get('/probe/ip')
      .set('X-Forwarded-For', '203.0.113.7');
    expect(trusted.body.ip).toBe('203.0.113.7');
    await app.close();

    app = await makeApp({});
    const unset = await request(app.getHttpServer())
      .get('/probe/ip')
      .set('X-Forwarded-For', '203.0.113.7');
    expect(unset.body.ip).not.toBe('203.0.113.7');
    await app.close();

    app = await makeApp({ TRUST_PROXY_HOPS: '0' });
    const zero = await request(app.getHttpServer())
      .get('/probe/ip')
      .set('X-Forwarded-For', '203.0.113.7');
    expect(zero.body.ip).not.toBe('203.0.113.7');
  });

  it.each(['abc', '-1'])('throws naming TRUST_PROXY_HOPS for %s', async (v) => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ProbeController],
    }).compile();
    const a = moduleRef.createNestApplication<NestExpressApplication>();
    expect(() => configureApp(a, { TRUST_PROXY_HOPS: v })).toThrow(
      /TRUST_PROXY_HOPS/,
    );
    await a.close();
  });
});
