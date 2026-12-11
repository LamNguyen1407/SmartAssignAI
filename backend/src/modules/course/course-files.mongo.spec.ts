import { MongooseModule, getConnectionToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Connection, Types } from 'mongoose';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { CourseModule } from './course.module';
import { CourseService } from './course.service';

describeMongo('CourseService.getCourseWithFiles (MongoDB)', (uri) => {
  let moduleRef: TestingModule;
  let connection: Connection;
  let service: CourseService;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(uri, { dbName: randomDbName() }),
        CourseModule,
      ],
    }).compile();
    connection = moduleRef.get<Connection>(getConnectionToken());
    service = moduleRef.get(CourseService);
  });

  afterAll(async () => {
    try {
      await connection?.dropDatabase();
    } finally {
      await moduleRef?.close();
    }
  });

  it('lists legacy files per course and leaves out assignment spec files', async () => {
    const courseA = new Types.ObjectId();
    const courseB = new Types.ObjectId();
    const userId = new Types.ObjectId();
    await connection.collection('courses').insertMany([
      { _id: courseA, id: 'A', name: 'Mon A' },
      { _id: courseB, id: 'B', name: 'Mon B' },
    ]);
    const file = (courseId: Types.ObjectId, extra: object = {}) => ({
      _id: new Types.ObjectId(),
      courseId,
      filename: 'f.md',
      mimetype: 'text/markdown',
      size: 1,
      userId,
      ...extra,
    });
    const legacyA = file(courseA);
    await connection
      .collection('documentfiles')
      .insertMany([
        legacyA,
        file(courseA, { assignmentId: new Types.ObjectId() }),
        file(courseB),
      ]);

    const result = await service.getCourseWithFiles();
    const a = result.find((c) => c.id === 'A');
    const b = result.find((c) => c.id === 'B');

    expect(a.totalFiles).toBe(1);
    expect(a.fileList[0]._id.equals(legacyA._id)).toBe(true);
    expect(b.totalFiles).toBe(1);
  });
});
