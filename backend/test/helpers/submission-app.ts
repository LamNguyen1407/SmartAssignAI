import { HttpModule } from '@nestjs/axios';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { MulterModule } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { MulterErrorFilter } from 'src/common/multer-error.filter';
import { requestIdMiddleware } from 'src/common/request-id.middleware';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import {
  ASSESSMENT_CONFIG,
  AssessmentConfig,
  resolveAssessmentConfig,
} from 'src/config/assessment';
import {
  CHECK_CONFIG_LIMITS,
  resolveCheckConfigLimits,
} from 'src/config/check-config';
import { SELF_CHECK_CONFIG, SelfCheckConfig } from 'src/config/self-check';
import { Assessment } from 'src/model/schemas/assessment.schema';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { Course } from 'src/model/schemas/course.schema';
import { Criterion } from 'src/model/schemas/criterion.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { PendingErasure } from 'src/model/schemas/pendingErasure.schema';
import { SelfCheckQuota } from 'src/model/schemas/selfCheckQuota.schema';
import { Submission } from 'src/model/schemas/submission.schema';
import { TestGroup } from 'src/model/schemas/testGroup.schema';
import { User } from 'src/model/schemas/user.schema';
import { AiClientService } from 'src/modules/ai/ai-client.service';
import { AssessmentController } from 'src/modules/assessment/assessment.controller';
import { AssessmentReviewService } from 'src/modules/assessment/assessment-review.service';
import { AssessmentService } from 'src/modules/assessment/assessment.service';
import { AssessmentSnapshotService } from 'src/modules/assessment/assessment-snapshot.service';
import { AssessmentSubmissionService } from 'src/modules/assessment/assessment-submission.service';
import { AssignmentAccess } from 'src/modules/assignment/assignment-access';
import { BulkUploadService } from 'src/modules/bulk/bulk-upload.service';
import { BulkController } from 'src/modules/bulk/bulk.controller';
import { CheckConfigService } from 'src/modules/check-config/check-config.service';
import { TestGroupService } from 'src/modules/check-config/test-group.service';
import { CriterionService } from 'src/modules/criterion/criterion.service';
import { AiErasureService } from 'src/modules/me/ai-erasure.service';
import { ConsentService } from 'src/modules/me/consent.service';
import { FileStorage } from 'src/modules/storage/file-storage';
import { JwtStrategy } from 'src/modules/strategies/jwt.strategy';
import {
  SELF_CHECK_CLOCK,
  SelfCheckQuotaService,
} from 'src/modules/submission/self-check-quota.service';
import { SubmissionController } from 'src/modules/submission/submission.controller';
import {
  SubmissionService,
  submitUploadLimits,
} from 'src/modules/submission/submission.service';
import { everyAccountExists } from './accounts';
import { listenLocal, TEST_JWT_SECRET } from './auth';
import { FakeAiHandler, sendJson, startFakeAiServer } from './fake-ai-server';
import { FakeFileStorage } from './fake-file-storage';
import { fakeModel, newId } from './fake-model';

export const STUDENT_REF_SECRET = 'R'.repeat(32);
export const SUBMIT_FILE_MAX_BYTES = 1024;

// App HTTP của bài nộp trên ai-api giả; model mặc định là model giả, test tranh chấp truyền model thật.
export async function bootSubmissionApp(
  seed: {
    assignments?: object[];
    documents?: object[];
    groups?: object[];
    submissions?: object[];
    quotas?: object[];
    criteria?: object[];
    courses?: object[];
    users?: object[];
    assessments?: object[];
  } = {},
  opts: {
    dailyQuota?: number;
    maxSubmissions?: number;
    submissionViewMaxBytes?: number;
    submitFileMaxBytes?: number;
    bulkLimits?: Partial<AssessmentConfig>;
    // Một MulterModule cho mọi controller ở đây; mặc định là giới hạn của route nộp bài.
    uploadLimits?: object;
    clock?: () => Date;
    models?: { submission: any; quota: any; assessment?: any };
  } = {},
) {
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  const jobs = new Map<string, object>();
  const respond: FakeAiHandler = (req, res) => {
    if (req.url === '/v1/jobs/query') {
      return sendJson(res, 200, {
        jobs: req.json.ids.map((id: string) => jobs.get(id)).filter(Boolean),
      });
    }
    // Như ai-api: job đã nhận thì hỏi lại phải thấy. Test xoá khỏi `jobs` để giả job bị mất.
    const jobId = newId();
    const { submissionId } = req.json;
    const waiting = { status: 'queued', stage: 'queued', result: null };
    jobs.set(jobId, { jobId, submissionId, ...waiting });
    return sendJson(res, 202, { jobId });
  };
  // Test đổi `ai.handler` để giả ai-api hỏng hay từ chối.
  const ai = { handler: respond };
  const server = await startFakeAiServer((req, res) => ai.handler(req, res));

  const storage = new FakeFileStorage();
  const assignmentModel = fakeModel((seed.assignments ?? []) as any[]);
  const documentModel = fakeModel((seed.documents ?? []) as any[]);
  const groupModel = fakeModel((seed.groups ?? []) as any[]);
  const criterionModel = fakeModel((seed.criteria ?? []) as any[]);
  const courseModel = fakeModel((seed.courses ?? []) as any[]);
  const userModel = fakeModel((seed.users ?? []) as any[]);
  const submissionModel =
    opts.models?.submission ?? fakeModel((seed.submissions ?? []) as any[]);
  const assessmentModel =
    opts.models?.assessment ?? fakeModel((seed.assessments ?? []) as any[]);
  const quotaModel =
    opts.models?.quota ?? fakeModel((seed.quotas ?? []) as any[]);
  const aiConfig: AiServiceConfig = {
    baseUrl: server.url,
    token: 'T'.repeat(40),
    requestTimeoutMs: 2000,
    streamIdleTimeoutMs: 1000,
    draftTimeoutMs: 2000,
    specMaxBytes: 1024,
    chatMaxCodeLines: 10,
    chatHistoryMaxMessages: 40,
    userRefSecret: 'S'.repeat(32),
  };
  const config: SelfCheckConfig = {
    studentRefSecret: STUDENT_REF_SECRET,
    dailyQuota: opts.dailyQuota ?? 10,
    submitFileMaxBytes: opts.submitFileMaxBytes ?? SUBMIT_FILE_MAX_BYTES,
  };
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ ignoreEnvFile: true }),
      HttpModule,
      MulterModule.register({
        limits: opts.uploadLimits ?? submitUploadLimits(config),
      }),
    ],
    controllers: [SubmissionController, AssessmentController, BulkController],
    providers: [
      SubmissionService,
      AssessmentSubmissionService,
      AssessmentSnapshotService,
      AssessmentService,
      AssessmentReviewService,
      BulkUploadService,
      CriterionService,
      ConsentService,
      everyAccountExists,
      AiErasureService,
      SelfCheckQuotaService,
      CheckConfigService,
      TestGroupService,
      AssignmentAccess,
      AiClientService,
      JwtStrategy,
      { provide: getModelToken(Assignment.name), useValue: assignmentModel },
      { provide: getModelToken(DocumentFile.name), useValue: documentModel },
      { provide: getModelToken(TestGroup.name), useValue: groupModel },
      { provide: getModelToken(Criterion.name), useValue: criterionModel },
      { provide: getModelToken(Course.name), useValue: courseModel },
      { provide: getModelToken(User.name), useValue: userModel },
      { provide: getModelToken(PendingErasure.name), useValue: fakeModel() },
      { provide: getModelToken(Submission.name), useValue: submissionModel },
      { provide: getModelToken(Assessment.name), useValue: assessmentModel },
      { provide: getModelToken(SelfCheckQuota.name), useValue: quotaModel },
      { provide: AI_SERVICE_CONFIG, useValue: aiConfig },
      { provide: SELF_CHECK_CONFIG, useValue: config },
      {
        provide: ASSESSMENT_CONFIG,
        useValue: {
          ...resolveAssessmentConfig({}),
          submissionViewMaxBytes: opts.submissionViewMaxBytes ?? 1048576,
          maxSubmissions: opts.maxSubmissions ?? 5,
          ...opts.bulkLimits,
        },
      },
      { provide: SELF_CHECK_CLOCK, useValue: opts.clock ?? (() => new Date()) },
      { provide: CHECK_CONFIG_LIMITS, useValue: resolveCheckConfigLimits({}) },
      { provide: FileStorage, useValue: storage },
    ],
  }).compile();
  const app: INestApplication = moduleRef.createNestApplication();
  app.use(requestIdMiddleware);
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe());
  app.useGlobalFilters(new MulterErrorFilter(app.getHttpAdapter()));
  await listenLocal(app);
  return {
    app,
    ai,
    jobs,
    storage,
    assignmentModel,
    documentModel,
    groupModel,
    criterionModel,
    courseModel,
    userModel,
    submissionModel,
    assessmentModel,
    quotaModel,
    requestsTo: (url: string) => server.requests.filter((r) => r.url === url),
    stopAi: () => server.close(),
    close: async () => {
      await app.close();
      await server.close();
    },
  };
}
