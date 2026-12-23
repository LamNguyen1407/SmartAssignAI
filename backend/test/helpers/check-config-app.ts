import {
  INestApplication,
  ModuleMetadata,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { MulterModule } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { model } from 'mongoose';
import {
  CHECK_CONFIG_LIMITS,
  resolveCheckConfigLimits,
  zipUploadLimits,
} from 'src/config/check-config';
import {
  Assignment,
  AssignmentSchema,
} from 'src/model/schemas/assignment.schema';
import { Criterion } from 'src/model/schemas/criterion.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { TestGroup } from 'src/model/schemas/testGroup.schema';
import {
  AssignmentAccess,
  AssignmentManageGuard,
} from 'src/modules/assignment/assignment-access';
import { CheckConfigController } from 'src/modules/check-config/check-config.controller';
import { CheckConfigService } from 'src/modules/check-config/check-config.service';
import { StarterService } from 'src/modules/check-config/starter.service';
import { TestGroupService } from 'src/modules/check-config/test-group.service';
import { FileStorage } from 'src/modules/storage/file-storage';
import { JwtStrategy } from 'src/modules/strategies/jwt.strategy';
import { listenLocal, TEST_JWT_SECRET } from './auth';
import { FakeFileStorage } from './fake-file-storage';
import { fakeModel } from './fake-model';

const AssignmentModel = model('CheckConfigTestAssignment', AssignmentSchema);

// Bản ghi bài tập lớn đi qua schema thật, nên có đúng giá trị mặc định của schema.
export const assignmentSeed = (fields: object) =>
  new AssignmentModel({
    semester: 'HK251',
    index: 1,
    title: 'Bài A',
    status: 'open',
    ...fields,
  }).toObject();

// App HTTP của module check-config trên model giả; dùng chung cho các spec của module.
export async function bootCheckConfigApp(
  seed: {
    assignments?: object[];
    documents?: object[];
    groups?: object[];
    criteria?: object[];
  } = {},
  opts: {
    testZipMaxBytes?: number;
    extra?: Pick<ModuleMetadata, 'controllers' | 'providers'>;
  } = {},
) {
  const limits = resolveCheckConfigLimits({});
  if (opts.testZipMaxBytes) limits.testZipMaxBytes = opts.testZipMaxBytes;
  const storage = new FakeFileStorage();
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  const assignmentModel = fakeModel((seed.assignments ?? []) as any[]);
  const documentModel = fakeModel((seed.documents ?? []) as any[]);
  const groupModel = fakeModel((seed.groups ?? []) as any[]);
  const criterionModel = fakeModel((seed.criteria ?? []) as any[]);
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ ignoreEnvFile: true }),
      MulterModule.register({ limits: zipUploadLimits(limits) }),
    ],
    controllers: [CheckConfigController, ...(opts.extra?.controllers ?? [])],
    providers: [
      CheckConfigService,
      StarterService,
      TestGroupService,
      AssignmentAccess,
      AssignmentManageGuard,
      JwtStrategy,
      { provide: getModelToken(Assignment.name), useValue: assignmentModel },
      { provide: getModelToken(DocumentFile.name), useValue: documentModel },
      { provide: getModelToken(TestGroup.name), useValue: groupModel },
      { provide: getModelToken(Criterion.name), useValue: criterionModel },
      { provide: CHECK_CONFIG_LIMITS, useValue: limits },
      { provide: FileStorage, useValue: storage },
      ...(opts.extra?.providers ?? []),
    ],
  }).compile();
  const app: INestApplication = moduleRef.createNestApplication();
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe());
  await listenLocal(app);
  return {
    app,
    assignmentModel,
    documentModel,
    groupModel,
    criterionModel,
    storage,
  };
}
