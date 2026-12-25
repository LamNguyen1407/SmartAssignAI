import { HttpModule } from '@nestjs/axios';
import { Logger } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { AI_SERVICE_CONFIG } from 'src/config/ai-service';
import { PendingErasure } from 'src/model/schemas/pendingErasure.schema';
import {
  FakeAiHandler,
  sendJson,
  startFakeAiServer,
} from '../../../test/helpers/fake-ai-server';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { AiClientService } from '../ai/ai-client.service';
import { AiErasureService } from './ai-erasure.service';

const TEN_MINUTES = 10 * 60 * 1000;
const REQUEST_ID = 'req-test-0001';

describe('AiErasureService', () => {
  let server: Awaited<ReturnType<typeof startFakeAiServer>>;
  let marks: any;
  let erasure: AiErasureService;
  let handler: FakeAiHandler;
  let logs: string[];
  const submissions = [newId(), newId()];

  const gone: FakeAiHandler = (_, res) => {
    res.writeHead(204);
    res.end();
  };
  const down: FakeAiHandler = (_, res) => sendJson(res, 503, {});
  const urls = () => server.requests.map(({ method, url }) => [method, url]);
  const urlOf = (id: string) => ['DELETE', `/v1/assessments/${id}`];

  beforeEach(async () => {
    logs = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((line: string) => void logs.push(line));
    }
    handler = gone;
    server = await startFakeAiServer((req, res) => handler(req, res));
    marks = fakeModel();
    const moduleRef = await Test.createTestingModule({
      imports: [HttpModule],
      providers: [
        AiErasureService,
        AiClientService,
        { provide: getModelToken(PendingErasure.name), useValue: marks },
        {
          provide: AI_SERVICE_CONFIG,
          useValue: {
            baseUrl: server.url,
            token: 'T'.repeat(40),
            requestTimeoutMs: 2000,
          },
        },
      ],
    }).compile();
    erasure = moduleRef.get(AiErasureService);
  });

  afterEach(async () => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    await server.close();
  });

  it('an unreachable ai-api leaves a mark that a later drain clears', async () => {
    await erasure.mark(submissions);
    handler = down;
    expect(await erasure.drain(REQUEST_ID)).toEqual({ done: 0, left: 2 });
    // Dừng ở dấu đầu tiên, không gõ tiếp một máy đang tắt.
    expect(server.requests).toHaveLength(1);
    expect(marks.docs).toHaveLength(2);

    server.requests.length = 0;
    handler = gone;
    expect(await erasure.drain(REQUEST_ID)).toEqual({ done: 2, left: 0 });
    expect(urls()).toEqual(submissions.map(urlOf));
    expect(marks.docs).toHaveLength(0);
  });

  it('goes on to the next mark when ai-api rejects one', async () => {
    await erasure.mark(submissions);
    handler = (req, res) =>
      req.url.endsWith(submissions[0])
        ? sendJson(res, 422, { code: 'invalid_request' })
        : gone(req, res);
    expect(await erasure.drain(REQUEST_ID)).toEqual({ done: 1, left: 1 });
    expect(marks.docs[0].submissionId).toBe(submissions[0]);
  });

  it('a mark renewed while its job is being erased stays', async () => {
    await erasure.mark([submissions[0]]);
    handler = async (req, res) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      await erasure.mark([submissions[0]]);
      gone(req, res);
    };
    expect(await erasure.drain(REQUEST_ID)).toMatchObject({ left: 1 });
    handler = gone;
    expect(await erasure.drain(REQUEST_ID)).toEqual({ done: 1, left: 0 });
  });

  it('marking twice keeps one mark', async () => {
    await erasure.mark(submissions);
    await erasure.mark(submissions);
    await erasure.mark([]);
    expect(marks.docs.map(({ submissionId }) => submissionId)).toEqual(
      submissions,
    );
  });

  it('a mark holds no trace of the person', async () => {
    await erasure.mark([submissions[0]]);
    expect(Object.keys(marks.docs[0]).sort()).toEqual([
      '_id',
      'createdAt',
      'submissionId',
      'updatedAt',
    ]);
  });

  it('a crash after the call repeats it safely', async () => {
    await erasure.mark([submissions[0]]);
    marks.deleteMany.mockImplementationOnce(() => {
      throw new Error('mongo down');
    });
    expect(await erasure.drain(REQUEST_ID)).toEqual({ done: 0, left: 1 });
    expect(await erasure.drain(REQUEST_ID)).toEqual({ done: 1, left: 0 });
    expect(urls()).toEqual([urlOf(submissions[0]), urlOf(submissions[0])]);
  });

  it('the log carries no submission id', async () => {
    await erasure.mark(submissions);
    handler = down;
    await erasure.drain(REQUEST_ID);
    handler = gone;
    await erasure.drain(REQUEST_ID);
    expect(logs).toContainEqual(
      expect.stringContaining('ai_erasure done=2 left=0'),
    );
    for (const id of submissions) expect(logs.join()).not.toContain(id);
  });

  it('the timer is stopped with the module', () => {
    jest.useFakeTimers();
    const drain = jest
      .spyOn(erasure, 'drain')
      .mockResolvedValue({ done: 0, left: 0 });
    erasure.onApplicationBootstrap();
    expect(drain).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(TEN_MINUTES);
    expect(drain).toHaveBeenCalledTimes(2);
    erasure.onModuleDestroy();
    jest.advanceTimersByTime(3 * TEN_MINUTES);
    expect(drain).toHaveBeenCalledTimes(2);
  });

  it('a failing scheduled drain is logged, not thrown', async () => {
    marks.find.mockImplementationOnce(() => {
      throw new Error('mongo down');
    });
    erasure.onApplicationBootstrap();
    await new Promise((resolve) => setImmediate(resolve));
    erasure.onModuleDestroy();
    expect(logs).toContainEqual(expect.stringContaining('ai_erasure'));
  });
});
