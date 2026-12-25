import { Logger } from '@nestjs/common';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Notification } from 'src/model/schemas/notification.schema';
import { User } from 'src/model/schemas/user.schema';
import {
  RecordedRequest,
  sendJson,
} from '../../../test/helpers/fake-ai-server';
import { FakeFileStorage } from '../../../test/helpers/fake-file-storage';
import { newId } from '../../../test/helpers/fake-model';
import {
  bootLecturerLoop,
  LecturerLoop,
  LecturerLoopSeed,
  REQUEST_ID,
  seedLecturerLoop,
  TestUser,
} from '../../../test/helpers/lecturer-loop-app';
import { NotificationService } from '../notification/notification.service';
import { FileStorage } from '../storage/file-storage';
import { AssignmentManageGuard } from './assignment-access';
import { AssignmentController } from './assignment.controller';
import { AssignmentService } from './assignment.service';
import { SpecVersionService } from './spec-version.service';

const DRY = { chunks: 12, stale: 12, updated: 0, remaining: 12 };

describe('Re-embedding a spec (HTTP)', () => {
  let loop: LecturerLoop;
  let seed: LecturerLoopSeed;
  let sent: RecordedRequest[];
  let logged: unknown[][];

  const boot = async (requestTimeoutMs = 2000) => {
    loop = await bootLecturerLoop(
      {
        controllers: [AssignmentController],
        providers: [
          AssignmentService,
          AssignmentManageGuard,
          SpecVersionService,
          NotificationService,
          { provide: FileStorage, useValue: new FakeFileStorage() },
        ],
      },
      undefined,
      { requestTimeoutMs },
    );
    seed = await seedLecturerLoop(loop);
    answer(200, DRY);
  };

  beforeEach(async () => {
    sent = [];
    logged = [];
    for (const level of ['error', 'warn', 'log', 'debug', 'verbose'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => void logged.push(args));
    }
    await boot();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await loop?.close();
  });

  const answer = (status: number, body: unknown, delayMs = 0) => {
    loop.ai.intercept = async (req, res) => {
      sent.push(req);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      sendJson(res, status, body);
      return true;
    };
  };
  const reembed = (
    body?: unknown,
    who: TestUser | null = seed.lecturer,
    documentId = seed.specA,
  ) =>
    loop.call(
      who,
      'POST',
      `/assignments/${seed.assignmentA}/spec-versions/${documentId}/reembed`,
      body,
    );

  it.each([undefined, {}, { dryRun: true }, { dryRun: null }])(
    'body %j is a dry run',
    async (body) => {
      const r = await reembed(body);
      expect(r.status).toBe(200);
      expect(r.json).toEqual(DRY);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        method: 'POST',
        url: `/v1/documents/${seed.specA}/reembed`,
        json: { dryRun: true, limit: 200 },
      });
      expect(sent[0].headers['x-request-id']).toBe(REQUEST_ID);
    },
  );

  it('dryRun false calls ai-api once and returns its counts, also when some remain', async () => {
    const counts = { chunks: 450, stale: 450, updated: 200, remaining: 250 };
    answer(200, { ...counts, addedLater: 'x' });
    const r = await reembed({ dryRun: false });
    expect(r.status).toBe(200);
    expect(r.json).toEqual(counts);
    expect(sent.map((s) => s.json)).toEqual([{ dryRun: false, limit: 200 }]);
  });

  it('rejects a dryRun that is not a boolean', async () => {
    expect((await reembed({ dryRun: 'false' })).status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it.each(['queued', 'running', 'failed'])(
    'refuses a %s version without calling ai-api',
    async (ingestStatus) => {
      const spec = loop
        .model(DocumentFile)
        .docs.find((d: any) => d._id === seed.specA);
      spec.ingestStatus = ingestStatus;
      const r = await reembed({ dryRun: false });
      expect(r.status).toBe(409);
      expect(r.json.code).toBe('spec_not_ready');
      expect(sent).toHaveLength(0);
    },
  );

  it('is for the lecturers of the assignment and admins', async () => {
    for (const who of [seed.student, seed.outsider]) {
      expect((await reembed({}, who)).status).toBe(403);
    }
    expect((await reembed({}, null)).status).toBe(401);
    expect(sent).toHaveLength(0);
    for (const who of [seed.colleague, seed.admin]) {
      expect((await reembed({}, who)).status).toBe(200);
    }
  });

  it('gives 404 for a version of another assignment and unknown ids', async () => {
    for (const id of [seed.specB, newId(), 'abc']) {
      expect((await reembed({}, seed.lecturer, id)).status).toBe(404);
    }
    expect(sent).toHaveLength(0);
  });

  it.each([
    [503, { code: 'provider_unavailable' }, 503, 'ai_unavailable'],
    [404, { code: 'document_not_found' }, 502, 'upstream_rejected'],
    [404, { detail: 'Not Found' }, 503, 'ai_unavailable'],
    [200, { chunks: 3 }, 503, 'ai_unavailable'],
    [422, { code: 'invalid_request' }, 502, 'upstream_rejected'],
  ])('maps %i %j of ai-api to %i %s', async (status, body, expected, code) => {
    answer(status, body);
    const r = await reembed({ dryRun: false });
    expect(r.status).toBe(expected);
    expect(r.json.code).toBe(code);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(logged)).toContain(seed.specA);
  });

  it('says to upload again when ai-api does not have the version', async () => {
    answer(404, { code: 'document_not_found', message: 'x' });
    const r = await reembed({ dryRun: false });
    expect(r.json.message).toContain('tải lại file đề');
    const log = JSON.stringify(logged);
    expect(log).toContain('document_not_found');
    expect(log).not.toContain('misconfigured');
  });

  it('requires the LLM consent, after the permission check', async () => {
    for (const user of loop.model(User).docs) user.llmConsentAt = null;
    const r = await reembed();
    expect(r.status).toBe(409);
    expect(r.json.code).toBe('llm_consent_required');
    const other = await reembed({}, seed.outsider);
    expect(other.status).toBe(403);
    expect(sent).toHaveLength(0);
  });

  it('waits longer than for an ordinary call', async () => {
    await loop.close();
    await boot(50);
    answer(200, DRY, 200);
    expect((await reembed({ dryRun: false })).status).toBe(200);
  });

  it('changes neither the current spec nor the notifications', async () => {
    await loop.model(ChatSession).insertMany([
      {
        userId: seed.student.userId,
        courseId: seed.courseId,
        assignmentId: seed.assignmentA,
      },
    ]);
    const state = () =>
      JSON.stringify([
        loop.model(Assignment).docs,
        loop.model(DocumentFile).docs,
        loop.model(Notification).docs,
      ]);
    const before = state();
    expect((await reembed({ dryRun: false })).status).toBe(200);
    expect(state()).toBe(before);
    expect(loop.model(Notification).docs).toHaveLength(0);
  });
});
