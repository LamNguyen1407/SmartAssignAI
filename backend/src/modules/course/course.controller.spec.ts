import { Test } from '@nestjs/testing';
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { CourseController } from './course.controller';
import { CourseService } from './course.service';
import { CourseOutcomesService } from './course-outcomes.service';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { Course } from 'src/model/schemas/course.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { Role } from 'src/model/schemas/user.schema';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';

describe('CourseController (HTTP)', () => {
  let app: INestApplication;
  let courseModel: any;
  let fileModel: any;
  let assignmentModel: any;

  const courseId = newId();
  const user = { userId: newId(), role: Role.USER };
  const stranger = { userId: newId(), role: Role.USER };
  const lecturer = { userId: newId(), role: Role.LECTURE };
  const admin = { userId: newId(), role: Role.ADMIN };
  const sessionId = newId();

  beforeEach(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    courseModel = fakeModel([{ _id: courseId, id: 'CO1', name: 'KTLT' }]);
    fileModel = fakeModel();
    assignmentModel = fakeModel();

    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
      controllers: [CourseController],
      providers: [
        CourseService,
        CourseOutcomesService,
        JwtStrategy,
        { provide: getModelToken(Course.name), useValue: courseModel },
        { provide: getModelToken(DocumentFile.name), useValue: fileModel },
        { provide: getModelToken(Assignment.name), useValue: assignmentModel },
        {
          provide: getModelToken(ChatSession.name),
          useValue: fakeModel([
            { _id: sessionId, userId: user.userId, courseId, title: 'Phiên' },
          ]),
        },
        { provide: getModelToken(Message.name), useValue: fakeModel() },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    await listenLocal(app);
  });

  afterEach(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  describe('GET /course', () => {
    it('trả 401 khi chưa đăng nhập', async () => {
      await http().get('/course').expect(401);
    });

    it('trả danh sách môn cho người đã đăng nhập', async () => {
      const res = await http()
        .get('/course')
        .set('Cookie', authCookie(user))
        .expect(200);
      expect(res.body).toHaveLength(1);
    });
  });

  describe('GET /course/:id', () => {
    it('trả 401 khi chưa đăng nhập', async () => {
      await http().get(`/course/${courseId}`).expect(401);
    });

    it('trả môn học cho người đã đăng nhập', async () => {
      const res = await http()
        .get(`/course/${courseId}`)
        .set('Cookie', authCookie(user))
        .expect(200);
      expect(res.body.name).toBe('KTLT');
    });

    it.each([['not-an-id'], [newId()]])(
      'trả 404 với id %s không có môn tương ứng',
      async (id) => {
        await http()
          .get(`/course/${id}`)
          .set('Cookie', authCookie(user))
          .expect(404);
      },
    );
  });

  describe('PATCH /course/:id', () => {
    const update = () =>
      http().patch(`/course/${courseId}`).send({ name: 'Tên mới', id: 'CO1' });

    it('trả 401 khi chưa đăng nhập', async () => {
      await update().expect(401);
      expect(courseModel.docs[0].name).toBe('KTLT');
    });

    it.each([[lecturer], [user]])('trả 403 với vai trò %j', async (who) => {
      await update().set('Cookie', authCookie(who)).expect(403);
      expect(courseModel.docs[0].name).toBe('KTLT');
    });

    it('cho admin sửa', async () => {
      await update().set('Cookie', authCookie(admin)).expect(200);
      expect(courseModel.docs[0].name).toBe('Tên mới');
    });
  });

  describe('DELETE /course/:id', () => {
    const remove = () => http().delete(`/course/${courseId}`);

    it('trả 401 khi chưa đăng nhập', async () => {
      await remove().expect(401);
      expect(courseModel.docs).toHaveLength(1);
    });

    it.each([[lecturer], [user]])('trả 403 với vai trò %j', async (who) => {
      await remove().set('Cookie', authCookie(who)).expect(403);
      expect(courseModel.docs).toHaveLength(1);
    });

    it('cho admin xoá', async () => {
      await remove().set('Cookie', authCookie(admin)).expect(200);
      expect(courseModel.docs).toHaveLength(0);
    });

    it('trả 400 khi môn còn bài tập lớn', async () => {
      assignmentModel.docs.push({ _id: newId(), courseId });
      await remove().set('Cookie', authCookie(admin)).expect(400);
      expect(courseModel.docs).toHaveLength(1);
    });

    it('trả 500 khi database hỏng, không phải 400 của môn còn dữ liệu', async () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      courseModel.findByIdAndDelete.mockReturnValue({
        exec: () => Promise.reject(new Error('connection lost')),
      });
      const res = await remove().set('Cookie', authCookie(admin)).expect(500);
      expect(res.text).not.toContain('connection lost');
      jest.restoreAllMocks();
    });
  });

  describe('DELETE /course/file', () => {
    it('does not take a query operator as the id', async () => {
      fileModel.docs.push({ _id: newId(), courseId });
      const res = await http()
        .delete('/course/file?id[$ne]=665f00000000000000000001')
        .set('Cookie', authCookie(admin))
        .expect(200);
      expect(res.body.message).toBe('File not found');
      expect(fileModel.findById).not.toHaveBeenCalled();
      expect(fileModel.docs).toHaveLength(1);
    });

    const fileId = newId();
    const del = (id: string) =>
      http()
        .delete(`/course/file?id=${id}`)
        .set('Cookie', authCookie(lecturer));

    it('từ chối xoá tài liệu của bài tập lớn (400) và giữ nguyên file', async () => {
      fileModel.docs.push({ _id: fileId, courseId, assignmentId: newId() });
      await del(fileId).expect(400);
      expect(fileModel.docs).toHaveLength(1);
    });

    it('vẫn xoá tài liệu không thuộc bài tập lớn như cũ', async () => {
      fileModel.docs.push({ _id: fileId, courseId });
      await del(fileId).expect(200);
      expect(fileModel.docs).toHaveLength(0);
    });
  });

  describe('GET /course/sessions/:sessionId', () => {
    const get = () => http().get(`/course/sessions/${sessionId}`);

    it('trả 401 khi chưa đăng nhập', async () => {
      await get().expect(401);
    });

    it('trả 404 khi không phải chủ phiên chat', async () => {
      await get().set('Cookie', authCookie(stranger)).expect(404);
    });

    it('trả môn học của phiên chat cho chủ phiên', async () => {
      const res = await get().set('Cookie', authCookie(user)).expect(200);
      expect(res.body).toEqual([
        expect.objectContaining({ _id: courseId, name: 'KTLT' }),
      ]);
    });

    it('trả 404 khi sessionId không đúng định dạng ObjectId', async () => {
      await http()
        .get('/course/sessions/not-an-id')
        .set('Cookie', authCookie(user))
        .expect(404);
    });
  });
});
