import { HttpModule } from '@nestjs/axios';
import { Test } from '@nestjs/testing';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import {
  FakeAiHandler,
  sendJson,
  startFakeAiServer,
} from '../../../test/helpers/fake-ai-server';
import { keyPaths } from '../../../test/helpers/m6-fixtures';
import {
  AiClientService,
  AiServiceRejectedError,
  AiServiceUnavailableError,
} from './ai-client.service';

const TOKEN = 'T'.repeat(40);
const REQUEST = readContractJson('ai-contract/improvement-draft-request.json');
const RESPONSE = readContractJson(
  'ai-contract/improvement-draft-response.json',
);

describe('AiClientService.createImprovementDraft', () => {
  let server: Awaited<ReturnType<typeof startFakeAiServer>>;

  const send = async (
    handler: FakeAiHandler,
    overrides: Partial<AiServiceConfig> = {},
  ) => {
    server = await startFakeAiServer(handler);
    const moduleRef = await Test.createTestingModule({
      imports: [HttpModule],
      providers: [
        AiClientService,
        {
          provide: AI_SERVICE_CONFIG,
          useValue: {
            baseUrl: server.url,
            token: TOKEN,
            requestTimeoutMs: 2000,
            draftTimeoutMs: 2000,
            ...overrides,
          },
        },
      ],
    }).compile();
    return moduleRef
      .get(AiClientService)
      .createImprovementDraft(REQUEST, REQUEST.requestId);
  };

  afterEach(async () => {
    await server?.close();
  });

  it('sends the contract request and returns the contract response', async () => {
    expect(await send((_, res) => sendJson(res, 200, RESPONSE))).toEqual(
      RESPONSE,
    );
    expect(server.requests).toHaveLength(1);
    const [recorded] = server.requests;
    expect(recorded).toMatchObject({
      method: 'POST',
      url: '/v1/reports/improvement-draft',
      json: REQUEST,
    });
    expect(recorded.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(recorded.headers['x-request-id']).toBe(REQUEST.requestId);
  });

  it('keeps the code of a rejected request', async () => {
    const sent = send((_, res) =>
      sendJson(res, 422, { code: 'empty_table', message: 'x' }),
    );
    await expect(sent).rejects.toBeInstanceOf(AiServiceRejectedError);
    await expect(sent).rejects.toMatchObject({ code: 'empty_table' });
  });

  it('is unavailable when the response has no draft', async () => {
    await expect(
      send((_, res) => sendJson(res, 200, { ...RESPONSE, draft: '' })),
    ).rejects.toBeInstanceOf(AiServiceUnavailableError);
  });

  it('waits draftTimeoutMs, not requestTimeoutMs', async () => {
    const startedAt = Date.now();
    await expect(
      send(() => undefined, { draftTimeoutMs: 200, requestTimeoutMs: 5000 }),
    ).rejects.toBeInstanceOf(AiServiceUnavailableError);
    expect(Date.now() - startedAt).toBeLessThan(2000);
  });
});

describe('keyPaths', () => {
  it('lists nested keys once, sorted', () => {
    expect(keyPaths({ a: { b: 1 }, c: [{ d: 2 }, { d: 3 }] })).toEqual([
      'a',
      'a.b',
      'c',
      'c[].d',
    ]);
  });
});
