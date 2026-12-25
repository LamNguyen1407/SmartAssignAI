import { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { listenLocal } from '../../../test/helpers/auth';
import { HealthController } from './health.controller';

describe('GET /health', () => {
  let app: INestApplication;
  const connection = { readyState: 1 };

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: getConnectionToken(), useValue: connection }],
    }).compile();
    app = await listenLocal(moduleRef.createNestApplication());
  });

  afterEach(async () => {
    await app?.close();
  });

  it('answers 200 without a cookie while MongoDB is connected', async () => {
    connection.readyState = 1;
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('answers 503 when MongoDB is not connected', async () => {
    connection.readyState = 0;
    const res = await request(app.getHttpServer()).get('/health').expect(503);
    expect(res.body).toEqual({ status: 'unavailable' });
  });
});
