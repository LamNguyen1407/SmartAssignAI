import { HttpModule } from '@nestjs/axios';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import {
  readContractFixture,
  readContractJson,
} from '../../../test/helpers/contract-fixtures';
import {
  FakeAiHandler,
  sendJson,
  sleep,
  sseFrame,
  sseHeaders,
  startFakeAiServer,
  writeChunks,
} from '../../../test/helpers/fake-ai-server';
import {
  AiClientService,
  AiServiceRejectedError,
  AiServiceUnavailableError,
} from './ai-client.service';
import { AnswerEvent, AnswerRequest } from './ai-contract';

const TOKEN = 'T'.repeat(40);
const F4 = () =>
  readContractJson<AnswerRequest>('ai-contract/answer-request.json');
const closedBy = (res: import('http').ServerResponse) =>
  new Promise<void>((resolve) => res.on('close', () => resolve()));
const F5 = readContractFixture('ai-contract/answer-stream.sse');

describe('AiClientService.streamAnswer', () => {
  let server: Awaited<ReturnType<typeof startFakeAiServer>> | undefined;
  let logged: unknown[][];

  async function makeClient(
    handler: FakeAiHandler,
    overrides: Partial<AiServiceConfig> = {},
  ) {
    server = await startFakeAiServer(handler);
    const config: AiServiceConfig = {
      baseUrl: server.url,
      token: TOKEN,
      requestTimeoutMs: 2000,
      streamIdleTimeoutMs: 1000,
      draftTimeoutMs: 2000,
      specMaxBytes: 1024,
      chatMaxCodeLines: 10,
      chatHistoryMaxMessages: 40,
      userRefSecret: 'S'.repeat(32),
      ...overrides,
    };
    const moduleRef = await Test.createTestingModule({
      imports: [HttpModule],
      providers: [
        AiClientService,
        { provide: AI_SERVICE_CONFIG, useValue: config },
      ],
    }).compile();
    return moduleRef.get(AiClientService);
  }

  const collect = async (iter: AsyncIterable<AnswerEvent>) => {
    const out: AnswerEvent[] = [];
    for await (const e of iter) out.push(e);
    return out;
  };

  const sendF5: FakeAiHandler = async (_req, res) => {
    sseHeaders(res);
    await writeChunks(res, F5, { chunkBytes: 7 });
    res.end();
  };

  beforeEach(() => {
    logged = [];
    for (const level of ['error', 'warn', 'log', 'debug', 'verbose'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => void logged.push(args));
    }
  });

  afterEach(async () => {
    await server?.close();
    server = undefined;
    jest.restoreAllMocks();
  });

  it('yields step, delta, final, memory in order and sends auth headers and the F4 body', async () => {
    const client = await makeClient(sendF5);
    const stream = await client.streamAnswer(F4(), 'req-0001-sample');
    const events = await collect(stream);
    expect(events.map((e) => e.event)).toEqual([
      'step',
      'step',
      'delta',
      'delta',
      'step',
      'final',
      'memory',
    ]);
    const final = events.find((e) => e.event === 'final')!;
    expect((final.data as any).citations[0].sectionNo).toBe('3.1');
    const [req] = server!.requests;
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/v1/answers/stream');
    expect(req.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(req.headers['x-request-id']).toBe('req-0001-sample');
    expect(req.json).toEqual(F4());
  });

  it('keeps fields unknown to the backend in final (K1 additive)', async () => {
    const withFuture = F5.replace(
      '"checks":{"citationsDropped":0,"codeBlocksReplaced":0}}',
      '"checks":{"citationsDropped":0,"codeBlocksReplaced":0},"futureField":1}',
    );
    expect(withFuture).not.toBe(F5);
    const client = await makeClient(async (_r, res) => {
      sseHeaders(res);
      res.end(withFuture);
    });
    const events = await collect(
      await client.streamAnswer(F4(), 'req-0001-sample'),
    );
    const final = events.find((e) => e.event === 'final')!;
    expect((final.data as any).futureField).toBe(1);
  });

  it('rejects when the header request id differs from body.requestId (fake mirrors ai-api)', async () => {
    const client = await makeClient(sendF5);
    await expect(
      client.streamAnswer(F4(), 'req-0002-other'),
    ).rejects.toMatchObject({
      name: 'AiServiceRejectedError',
      status: 422,
      code: 'invalid_request',
    });
  });

  it('maps 422 mode_not_supported to AiServiceRejectedError with the code', async () => {
    const client = await makeClient((_r, res) =>
      sendJson(res, 422, { code: 'mode_not_supported', message: 'x' }),
    );
    const error = await client
      .streamAnswer(F4(), 'req-0001-sample')
      .catch((e) => e);
    expect(error).toBeInstanceOf(AiServiceRejectedError);
    expect(error.code).toBe('mode_not_supported');
  });

  it('maps 401 to misconfigured and 503 to unavailable', async () => {
    let status = 401;
    const client = await makeClient((_r, res) => sendJson(res, status, {}));
    await expect(
      client.streamAnswer(F4(), 'req-0001-sample'),
    ).rejects.toMatchObject({ reason: 'misconfigured', status: 401 });
    status = 503;
    const error = await client
      .streamAnswer(F4(), 'req-0001-sample')
      .catch((e) => e);
    expect(error).toBeInstanceOf(AiServiceUnavailableError);
    expect(error.reason).toBe('unavailable');
  });

  it('maps a refused connection to AiServiceUnavailableError', async () => {
    const client = await makeClient(sendF5);
    await server!.close();
    await expect(
      client.streamAnswer(F4(), 'req-0001-sample'),
    ).rejects.toBeInstanceOf(AiServiceUnavailableError);
  });

  it('does not keep the upstream message, question or token in errors and logs', async () => {
    const question = F4().question;
    const client = await makeClient((_r, res) =>
      sendJson(res, 422, {
        code: 'invalid_request',
        message: `question: ${question}`,
      }),
    );
    const error = await client
      .streamAnswer(F4(), 'req-0001-sample')
      .catch((e) => e);
    const text = JSON.stringify({
      message: error.message,
      own: Object.getOwnPropertyNames(error).map((k) => String(error[k])),
      logged,
    });
    expect(text).not.toContain(question);
    expect(text).not.toContain(TOKEN);
    expect(error.cause).toBeUndefined();
    expect(error.config).toBeUndefined();
  });

  it('throws idle_timeout when upstream goes silent after a delta, and closes the request', async () => {
    const client = await makeClient(
      async (_r, res) => {
        sseHeaders(res);
        res.write(sseFrame('delta', { text: 'a' }));
        await closedBy(res);
      },
      { streamIdleTimeoutMs: 200 },
    );
    const started = Date.now();
    const stream = await client.streamAnswer(F4(), 'req-0001-sample');
    const seen: string[] = [];
    const error = await (async () => {
      try {
        for await (const e of stream) seen.push(e.event);
      } catch (e) {
        return e as AiServiceUnavailableError;
      }
    })();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(seen).toEqual(['delta']);
    expect(error).toBeInstanceOf(AiServiceUnavailableError);
    expect(error).toMatchObject({
      reason: 'unavailable',
      axiosCode: 'idle_timeout',
    });
    await server!.requests[0].closed;
    expect(server!.requests[0].clientClosed).toBe(true);
  });

  it('does not reset the idle clock on ping comments', async () => {
    const client = await makeClient(
      async (_r, res) => {
        sseHeaders(res);
        res.write(sseFrame('delta', { text: 'a' }));
        for (let i = 0; i < 40 && !res.destroyed; i++) {
          res.write(': ping\n\n');
          await sleep(50);
        }
      },
      { streamIdleTimeoutMs: 200 },
    );
    const started = Date.now();
    const stream = await client.streamAnswer(F4(), 'req-0001-sample');
    await expect(collect(stream)).rejects.toMatchObject({
      axiosCode: 'idle_timeout',
    });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('resets the idle clock on named events, even unknown ones, and skips them', async () => {
    const client = await makeClient(
      async (_r, res) => {
        sseHeaders(res);
        for (let i = 0; i < 6; i++) {
          res.write(sseFrame('future_event', { n: i }));
          await sleep(100);
        }
        res.write(
          sseFrame(
            'final',
            JSON.parse(F5.split('event: final\ndata: ')[1].split('\n')[0]),
          ),
        );
        res.end();
      },
      { streamIdleTimeoutMs: 200 },
    );
    const events = await collect(
      await client.streamAnswer(F4(), 'req-0001-sample'),
    );
    expect(events.map((e) => e.event)).toEqual(['final']);
  });

  it('does not count consumer processing time against the idle clock', async () => {
    const client = await makeClient(
      async (_r, res) => {
        sseHeaders(res);
        res.write(sseFrame('delta', { text: 'a' }));
        res.write(sseFrame('delta', { text: 'b' }));
        res.end();
      },
      { streamIdleTimeoutMs: 200 },
    );
    const stream = await client.streamAnswer(F4(), 'req-0001-sample');
    const seen: string[] = [];
    for await (const e of stream) {
      seen.push((e.data as any).text);
      await sleep(350);
    }
    expect(seen).toEqual(['a', 'b']);
  });

  it('throws bad_event when data is not JSON', async () => {
    const client = await makeClient(async (_r, res) => {
      sseHeaders(res);
      res.end('event: delta\ndata: not json\n\n');
    });
    const stream = await client.streamAnswer(F4(), 'req-0001-sample');
    await expect(collect(stream)).rejects.toMatchObject({
      name: 'AiServiceUnavailableError',
      axiosCode: 'bad_event',
    });
  });

  it('abort() mid-stream ends iteration and the server sees the close', async () => {
    const client = await makeClient(async (_r, res) => {
      sseHeaders(res);
      res.write(sseFrame('delta', { text: 'a' }));
      await closedBy(res);
    });
    const stream = await client.streamAnswer(F4(), 'req-0001-sample');
    const seen: string[] = [];
    for await (const e of stream) {
      seen.push(e.event);
      stream.abort();
    }
    expect(seen).toEqual(['delta']);
    await server!.requests[0].closed;
    expect(server!.requests[0].clientClosed).toBe(true);
  });
});
