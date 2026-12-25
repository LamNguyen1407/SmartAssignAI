import { HttpModule } from '@nestjs/axios';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import { SPEC_FORMATS } from 'src/model/schemas/document.schema';
import {
  FakeAiHandler,
  sendJson,
  startFakeAiServer,
} from '../../../test/helpers/fake-ai-server';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import {
  AiServiceRejectedError,
  AiServiceUnavailableError,
  AiClientService,
} from './ai-client.service';
import {
  AssessmentJobView,
  AssessmentRequest,
  FaqIngestionRequest,
  FeedbackRequest,
  IngestionRequest,
  JobView,
} from './ai-contract';

const TOKEN = 'T'.repeat(40);
const REQUEST_ID = 'req-test-0001';

const shapeOf = (value: unknown): unknown => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as object).map(([k, v]) => [k, shapeOf(v)]),
    );
  }
  return typeof value;
};

describe('AiClientService', () => {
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

  const ingestionBody = () =>
    readContractJson<IngestionRequest>('ai-contract/ingestion-request.json');

  const expectNoSecret = (err: any) => {
    expect(Object.keys(err)).not.toEqual(expect.arrayContaining(['config']));
    for (const key of ['config', 'request', 'response', 'cause']) {
      expect(Object.keys(err)).not.toContain(key);
    }
    expect(JSON.stringify(err) + err.message + String(err.stack)).not.toContain(
      TOKEN,
    );
    expect(JSON.stringify(logged)).not.toContain(TOKEN);
  };

  const catchError = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as any;
    }
    throw new Error('expected a rejection');
  };

  describe('createIngestion', () => {
    it('sends the service token and request id, returns the job id', async () => {
      const client = await makeClient((req, res) =>
        sendJson(res, 202, { jobId: '665f00000000000000000501' }),
      );
      const result = await client.createIngestion(ingestionBody(), REQUEST_ID);
      expect(result).toEqual({ jobId: '665f00000000000000000501' });
      const [recorded] = server.requests;
      expect(recorded.method).toBe('POST');
      expect(recorded.url).toBe('/v1/ingestions');
      expect(recorded.headers.authorization).toBe(`Bearer ${TOKEN}`);
      expect(recorded.headers['x-request-id']).toBe(REQUEST_ID);
    });

    it('sends a body with the same keys and value types as F1', async () => {
      const client = await makeClient((req, res) =>
        sendJson(res, 202, { jobId: '665f00000000000000000501' }),
      );
      await client.createIngestion(ingestionBody(), REQUEST_ID);
      const fixture = readContractJson('ai-contract/ingestion-request.json');
      expect(shapeOf(server.requests[0].json)).toEqual(shapeOf(fixture));
      expect(SPEC_FORMATS).toContain(server.requests[0].json.format);
    });

    it('sends a FAQ entry with the same keys and value types as F13', async () => {
      const client = await makeClient((req, res) =>
        sendJson(res, 202, { jobId: '6650a1b2c3d4e5f601234541' }),
      );
      const body: FaqIngestionRequest = {
        kind: 'faq',
        documentId: '6650a1b2c3d4e5f601234510',
        assignmentId: '6650a1b2c3d4e5f601234501',
        courseId: '6650a1b2c3d4e5f601234502',
        version: 1,
        faq: { seq: 1, question: 'Hỏi gì?', answer: 'Đáp.' },
        context: { courseName: 'Môn A', assignmentTitle: 'Bài A' },
      };
      expect(await client.createIngestion(body, REQUEST_ID)).toEqual({
        jobId: '6650a1b2c3d4e5f601234541',
      });
      expect(server.requests[0].json).toEqual(body);
      expect(shapeOf(server.requests[0].json)).toEqual(
        shapeOf(readContractJson('ai-contract/faq-ingestion-request.json')),
      );
    });

    it.each([
      [422, { code: 'invalid_request', message: 'x' }, 'invalid_request'],
      [400, { code: 'missing_request_id', message: 'x' }, 'missing_request_id'],
      [413, { code: 'request_too_large', message: 'x' }, 'request_too_large'],
      [413, '<html></html>', 'unknown'],
    ])('maps %i to AiServiceRejectedError', async (status, body, code) => {
      const client = await makeClient((req, res) =>
        sendJson(res, status, body),
      );
      const err = await catchError(
        client.createIngestion(ingestionBody(), REQUEST_ID),
      );
      expect(err).toBeInstanceOf(AiServiceRejectedError);
      expect(err).toMatchObject({ status, code });
      expectNoSecret(err);
    });

    it.each([401, 403, 404])(
      'maps %i to a misconfigured AiServiceUnavailableError',
      async (status) => {
        const client = await makeClient((req, res) =>
          sendJson(res, status, { code: 'unauthorized', message: 'x' }),
        );
        const err = await catchError(
          client.createIngestion(ingestionBody(), REQUEST_ID),
        );
        expect(err).toBeInstanceOf(AiServiceUnavailableError);
        expect(err).toMatchObject({ reason: 'misconfigured', status });
        expectNoSecret(err);
      },
    );

    it.each([429, 503])('maps %i to an unavailable error', async (status) => {
      const client = await makeClient((req, res) => sendJson(res, status, {}));
      const err = await catchError(
        client.createIngestion(ingestionBody(), REQUEST_ID),
      );
      expect(err).toBeInstanceOf(AiServiceUnavailableError);
      expect(err).toMatchObject({ reason: 'unavailable', status });
      expectNoSecret(err);
    });

    it('maps a timeout to unavailable with axiosCode ECONNABORTED', async () => {
      const client = await makeClient(() => undefined, {
        requestTimeoutMs: 200,
      });
      const err = await catchError(
        client.createIngestion(ingestionBody(), REQUEST_ID),
      );
      expect(err).toBeInstanceOf(AiServiceUnavailableError);
      expect(err).toMatchObject({
        reason: 'unavailable',
        axiosCode: 'ECONNABORTED',
      });
      expectNoSecret(err);
    });

    it('maps a closed port to unavailable', async () => {
      const client = await makeClient((req, res) => sendJson(res, 202, {}));
      await server.close();
      const err = await catchError(
        client.createIngestion(ingestionBody(), REQUEST_ID),
      );
      expect(err).toBeInstanceOf(AiServiceUnavailableError);
      expect(err).toMatchObject({ reason: 'unavailable' });
      expectNoSecret(err);
    });
  });

  describe('queryJobs', () => {
    it('returns [] without calling the network for an empty list', async () => {
      const client = await makeClient((req, res) =>
        sendJson(res, 200, { jobs: [] }),
      );
      expect(await client.queryJobs([], REQUEST_ID)).toEqual([]);
      expect(server.requests).toHaveLength(0);
    });

    it('splits 250 ids into batches of 100, 100 and 50', async () => {
      const client = await makeClient((req, res) =>
        sendJson(res, 200, {
          jobs: req.json.ids.map((id: string) => ({ jobId: id })),
        }),
      );
      const ids = Array.from({ length: 250 }, (_, i) => `id${i}`);
      const jobs = await client.queryJobs(ids, REQUEST_ID);
      expect(server.requests.map((r) => r.json.ids.length)).toEqual([
        100, 100, 50,
      ]);
      expect(server.requests.every((r) => r.url === '/v1/jobs/query')).toBe(
        true,
      );
      expect(jobs).toHaveLength(250);
      expect(jobs.map((j) => j.jobId)).toEqual(ids);
    });

    it('passes F2, F3 and a null documentId through unchanged', async () => {
      const succeeded = readContractJson<JobView>(
        'ai-contract/job-succeeded.json',
      );
      const failed = readContractJson<JobView>('ai-contract/job-failed.json');
      const noDocument: JobView = { ...succeeded, documentId: null };
      const client = await makeClient((req, res) =>
        sendJson(res, 200, { jobs: [succeeded, failed, noDocument] }),
      );
      const jobs = await client.queryJobs(['a'], REQUEST_ID);
      expect(jobs).toEqual([succeeded, failed, noDocument]);
    });

    it('passes F16 through unchanged', async () => {
      const faqJob = readContractJson<JobView>(
        'ai-contract/job-succeeded-faq.json',
      );
      const client = await makeClient((req, res) =>
        sendJson(res, 200, { jobs: [faqJob] }),
      );
      expect(await client.queryJobs([faqJob.jobId], REQUEST_ID)).toEqual([
        faqJob,
      ]);
    });
  });

  describe('sendFeedback', () => {
    const feedback = () =>
      readContractJson<FeedbackRequest>('ai-contract/feedback-request.json');

    it('posts F17 with the service token and request id', async () => {
      const client = await makeClient((req, res) =>
        sendJson(res, 202, { scored: true }),
      );
      expect(await client.sendFeedback(feedback(), REQUEST_ID)).toEqual({
        scored: true,
      });
      const [recorded] = server.requests;
      expect(recorded).toMatchObject({ method: 'POST', url: '/v1/feedback' });
      expect(recorded.headers.authorization).toBe(`Bearer ${TOKEN}`);
      expect(recorded.headers['x-request-id']).toBe(REQUEST_ID);
      expect(recorded.json).toEqual(feedback());
    });

    it.each([
      [503, AiServiceUnavailableError],
      [422, AiServiceRejectedError],
    ])('classifies %i like every other route', async (status, type) => {
      const client = await makeClient((req, res) => sendJson(res, status, {}));
      const err = await catchError(client.sendFeedback(feedback(), REQUEST_ID));
      expect(err).toBeInstanceOf(type);
      expectNoSecret(err);
    });
  });

  describe('createAssessment', () => {
    const body = () =>
      readContractJson<AssessmentRequest>(
        'ai-contract/assessment-request.json',
      );

    it('sends F-M4-1 verbatim with the token and request id', async () => {
      const client = await makeClient((req, res) =>
        sendJson(res, 202, { jobId: '65f0c0ffee000000001a0001', extra: 1 }),
      );
      expect(await client.createAssessment(body(), REQUEST_ID)).toEqual({
        jobId: '65f0c0ffee000000001a0001',
      });
      const [recorded] = server.requests;
      expect(recorded).toMatchObject({
        method: 'POST',
        url: '/v1/assessments',
      });
      expect(recorded.json).toEqual(body());
      expect(recorded.headers.authorization).toBe(`Bearer ${TOKEN}`);
      expect(recorded.headers['x-request-id']).toBe(REQUEST_ID);
    });

    it('maps 422 to AiServiceRejectedError with its code', async () => {
      const client = await makeClient((req, res) =>
        sendJson(res, 422, { code: 'hidden_tests_not_allowed', message: 'x' }),
      );
      const err = await catchError(client.createAssessment(body(), REQUEST_ID));
      expect(err).toBeInstanceOf(AiServiceRejectedError);
      expect(err).toMatchObject({
        status: 422,
        code: 'hidden_tests_not_allowed',
      });
      expectNoSecret(err);
    });

    it.each([
      [503, {}],
      [202, {}],
    ])('maps %i %j to an unavailable error', async (status, response) => {
      const client = await makeClient((req, res) =>
        sendJson(res, status, response),
      );
      const err = await catchError(client.createAssessment(body(), REQUEST_ID));
      expect(err).toBeInstanceOf(AiServiceUnavailableError);
      expect(err).toMatchObject({ reason: 'unavailable' });
      expectNoSecret(err);
    });
  });

  describe('queryAssessmentJobs', () => {
    it('splits 101 ids into two requests and passes F-M4-2 through', async () => {
      const job = readContractJson<AssessmentJobView>(
        'ai-contract/job-assessment-succeeded.json',
      );
      const client = await makeClient((req, res) =>
        sendJson(res, 200, { jobs: req.json.ids.length === 1 ? [job] : [] }),
      );
      const ids = Array.from({ length: 101 }, (_, i) => `id${i}`);
      expect(await client.queryAssessmentJobs(ids, REQUEST_ID)).toEqual([job]);
      expect(server.requests.map((r) => [r.url, r.json.ids.length])).toEqual([
        ['/v1/jobs/query', 100],
        ['/v1/jobs/query', 1],
      ]);
    });
  });

  describe('jobStats', () => {
    it('gets F-M4-8 without a body', async () => {
      const stats = readContractJson('ai-contract/job-stats.json');
      const client = await makeClient((req, res) => sendJson(res, 200, stats));
      expect(await client.jobStats(REQUEST_ID)).toEqual(stats);
      expect(server.requests[0]).toMatchObject({
        method: 'GET',
        url: '/v1/job-stats',
        body: '',
      });
    });

    it('maps 401 to misconfigured', async () => {
      const client = await makeClient((req, res) => sendJson(res, 401, {}));
      const err = await catchError(client.jobStats(REQUEST_ID));
      expect(err).toMatchObject({ reason: 'misconfigured', status: 401 });
      expectNoSecret(err);
    });

    it('refuses a body without a counts array', async () => {
      const client = await makeClient((req, res) =>
        sendJson(res, 200, { counts: null }),
      );
      const err = await catchError(client.jobStats(REQUEST_ID));
      expect(err).toBeInstanceOf(AiServiceUnavailableError);
      expect(err).toMatchObject({ reason: 'unavailable' });
    });
  });

  describe('deleteDocument', () => {
    it('resolves on 204', async () => {
      const client = await makeClient((req, res) => {
        res.writeHead(204);
        res.end();
      });
      await expect(
        client.deleteDocument('665f00000000000000000101', REQUEST_ID),
      ).resolves.toBeUndefined();
      expect(server.requests[0]).toMatchObject({
        method: 'DELETE',
        url: '/v1/documents/665f00000000000000000101',
      });
      expect(server.requests[0].headers.authorization).toBe(`Bearer ${TOKEN}`);
    });
  });

  describe('reembedDocument', () => {
    const DOCUMENT_ID = '665f00000000000000000101';
    const COUNTS = { chunks: 3, stale: 2, updated: 1, remaining: 1 };
    const send = (client: AiClientService) =>
      client.reembedDocument(
        DOCUMENT_ID,
        { dryRun: false, limit: 200 },
        REQUEST_ID,
      );

    it('posts the body with the token and request id and returns the counts', async () => {
      const client = await makeClient((req, res) => sendJson(res, 200, COUNTS));
      await expect(send(client)).resolves.toEqual(COUNTS);
      const [recorded] = server.requests;
      expect(recorded).toMatchObject({
        method: 'POST',
        url: `/v1/documents/${DOCUMENT_ID}/reembed`,
        json: { dryRun: false, limit: 200 },
      });
      expect(recorded.headers.authorization).toBe(`Bearer ${TOKEN}`);
      expect(recorded.headers['x-request-id']).toBe(REQUEST_ID);
    });

    it.each([undefined, {}, { ...COUNTS, remaining: '1' }])(
      'refuses the answer %j',
      async (body) => {
        const client = await makeClient((req, res) => sendJson(res, 200, body));
        const err = await catchError(send(client));
        expect(err).toBeInstanceOf(AiServiceUnavailableError);
      },
    );

    it('has the long deadline, not the ordinary one', async () => {
      const client = await makeClient(() => undefined, {
        requestTimeoutMs: 60_000,
        draftTimeoutMs: 100,
      });
      expect(await catchError(send(client))).toMatchObject({
        reason: 'unavailable',
        axiosCode: 'ECONNABORTED',
      });
    });
  });

  describe('deleteAssessment', () => {
    const SUBMISSION_ID = '665f00000000000000000301';

    it('sends the token and request id, resolves on 204', async () => {
      const client = await makeClient((req, res) => {
        res.writeHead(204);
        res.end();
      });
      await expect(
        client.deleteAssessment(SUBMISSION_ID, REQUEST_ID),
      ).resolves.toBeUndefined();
      const [recorded] = server.requests;
      expect(recorded).toMatchObject({
        method: 'DELETE',
        url: `/v1/assessments/${SUBMISSION_ID}`,
      });
      expect(recorded.headers.authorization).toBe(`Bearer ${TOKEN}`);
      expect(recorded.headers['x-request-id']).toBe(REQUEST_ID);
    });

    it.each([
      [422, AiServiceRejectedError],
      [401, AiServiceUnavailableError],
      [503, AiServiceUnavailableError],
    ])('classifies %i', async (status, type) => {
      const client = await makeClient((req, res) => sendJson(res, status, {}));
      const err = await catchError(
        client.deleteAssessment(SUBMISSION_ID, REQUEST_ID),
      );
      expect(err).toBeInstanceOf(type);
      expectNoSecret(err);
    });
  });
});
