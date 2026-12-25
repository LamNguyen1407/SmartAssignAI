import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { Connection } from 'mongoose';
import * as request from 'supertest';
import { MulterErrorFilter } from 'src/common/multer-error.filter';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { Role } from 'src/model/schemas/user.schema';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { newId } from '../../../test/helpers/fake-model';
import { makeZip } from '../../../test/helpers/make-zip';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { CheckConfigModule } from './check-config.module';

// Module thật (không phải bản dựng của test-helper): giới hạn upload nằm ở MulterModule của nó.
describeMongo('CheckConfigModule (MongoDB)', (uri) => {
  const savedEnv = process.env;
  let app: INestApplication;
  let connection: Connection;

  beforeAll(async () => {
    process.env = {
      ...savedEnv,
      JWT_SECRET: TEST_JWT_SECRET,
      AI_SERVICE_TOKEN: 'T'.repeat(32),
      USER_REF_SECRET: 'S'.repeat(32),
      TEST_ZIP_MAX_BYTES: '1024',
    };
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        MongooseModule.forRoot(uri, { dbName: randomDbName() }),
        CheckConfigModule,
      ],
      providers: [JwtStrategy],
    }).compile();
    connection = moduleRef.get<Connection>(getConnectionToken());
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    app.useGlobalFilters(new MulterErrorFilter(app.getHttpAdapter()));
    await listenLocal(app);
  });

  afterAll(async () => {
    process.env = savedEnv;
    try {
      // Đợi dựng index xong, nếu không index tạo sau khi drop làm database sống lại.
      await Promise.all(
        Object.values(connection?.models ?? {}).map((m) => m.init()),
      );
      await connection?.dropDatabase();
    } finally {
      await app?.close();
    }
  });

  it('limits both zip uploads to TEST_ZIP_MAX_BYTES', async () => {
    const lecturer = { userId: newId(), role: Role.LECTURE };
    const assignment = await connection.model(Assignment.name).create({
      courseId: newId(),
      semester: 'HK251',
      index: 1,
      title: 'Bài A',
      lecturerIds: [lecturer.userId],
    });
    const send = (method: 'put' | 'post', route: string, bytes: number) =>
      request(app.getHttpServer())
        [method](`/assignments/${assignment._id}/${route}`)
        .set('Cookie', authCookie(lecturer))
        .field({ name: 'a', kind: 'io', compare: 'trim' })
        .attach(
          'file',
          makeZip({ 'cases/a/expected': 'x'.repeat(bytes) }, { method: 0 }),
          'a.zip',
        );

    await send('put', 'starter', 2000).expect(413);
    await send('post', 'test-groups', 2000).expect(413);
    await send('put', 'starter', 100).expect(200);
    await send('post', 'test-groups', 100).expect(201);
  });

  // `name[4000000000]` thành mảng dài bốn tỉ phần tử trong `req.body`.
  it.each(['name[4000000000]', 'name[a][b]'])(
    'refuses the field name %s',
    async (name) => {
      const lecturer = { userId: newId(), role: Role.LECTURE };
      const assignment = await connection.model(Assignment.name).create({
        courseId: newId(),
        semester: 'HK251',
        index: 1,
        title: 'Bài B',
        lecturerIds: [lecturer.userId],
      });
      const { body } = await request(app.getHttpServer())
        .post(`/assignments/${assignment._id}/test-groups`)
        .set('Cookie', authCookie(lecturer))
        .field({ kind: 'io', compare: 'trim', [name]: 'a' })
        .attach('file', makeZip({ 'cases/a/expected': 'x' }), 'a.zip')
        .timeout(3000)
        .expect(400);
      expect(body.message).toBe('Field name nesting too deep');
    },
  );
});
