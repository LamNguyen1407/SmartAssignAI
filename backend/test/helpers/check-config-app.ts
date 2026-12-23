import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { model } from 'mongoose';
import {
  Assignment,
  AssignmentSchema,
} from 'src/model/schemas/assignment.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import {
  AssignmentAccess,
  AssignmentManageGuard,
} from 'src/modules/assignment/assignment-access';
import { CheckConfigController } from 'src/modules/check-config/check-config.controller';
import { CheckConfigService } from 'src/modules/check-config/check-config.service';
import { JwtStrategy } from 'src/modules/strategies/jwt.strategy';
import { listenLocal, TEST_JWT_SECRET } from './auth';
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
  seed: { assignments?: object[]; documents?: object[] } = {},
) {
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  const assignmentModel = fakeModel((seed.assignments ?? []) as any[]);
  const documentModel = fakeModel((seed.documents ?? []) as any[]);
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
    controllers: [CheckConfigController],
    providers: [
      CheckConfigService,
      AssignmentAccess,
      AssignmentManageGuard,
      JwtStrategy,
      { provide: getModelToken(Assignment.name), useValue: assignmentModel },
      { provide: getModelToken(DocumentFile.name), useValue: documentModel },
    ],
  }).compile();
  const app: INestApplication = moduleRef.createNestApplication();
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe());
  await listenLocal(app);
  return { app, assignmentModel, documentModel };
}
