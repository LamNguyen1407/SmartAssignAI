import { Body, Controller, Get, Patch, Post, Req } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { configureApp } from './app.setup';
import { PatchAssessmentDto } from './model/dtos/assessment/patchAssessment.dto';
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

// Cùng đường dẫn và DTO với AssessmentController.
@Controller('assessments')
class AssessmentProbeController {
  @Patch(':id')
  patch(@Body() dto: PatchAssessmentDto) {
    return { criteria: dto.criteria.length };
  }

  @Post(':id/review')
  review() {
    return {};
  }
}

async function makeApp(env: NodeJS.ProcessEnv = {}) {
  const moduleRef = await Test.createTestingModule({
    controllers: [ProbeController, AssessmentProbeController],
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

  it('accepts the largest patch of an assessment, and only there', async () => {
    app = await makeApp();
    // Mức tối đa của H4; ký tự điều khiển dài nhất trong JSON: 6 byte.
    const largest = {
      revision: 0,
      criteria: Array.from({ length: 50 }, (_, i) => ({
        code: `${i}`.padStart(20, 'C'),
        lecturerScore: 0.12345678901234567,
        lecturerComment: '\u0001'.repeat(2000),
        aiCommentFlag: 'wrong',
      })),
      suggestions: Array.from({ length: 5 }, (_, index) => ({
        index,
        lecturerText: '\u0001'.repeat(1000),
        hidden: false,
      })),
    };
    const http = () => request(app.getHttpServer());
    const res = await http().patch('/assessments/1').send(largest).expect(200);
    expect(res.body).toEqual({ criteria: 50 });
    await http()
      .patch('/assessments/1')
      .send({ ...largest, more: 'a'.repeat(200 * 1024) })
      .expect(413);
    await http().post('/assessments/1/review').send(largest).expect(413);
    await http().post('/probe').send(largest).expect(413);
    await http().patch('/probe').send(largest).expect(413);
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
