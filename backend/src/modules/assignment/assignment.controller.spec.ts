import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { Course } from 'src/model/schemas/course.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Role, User } from 'src/model/schemas/user.schema';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { ConsentService } from '../me/consent.service';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { AssignmentAccess, AssignmentManageGuard } from './assignment-access';
import { AssignmentController } from './assignment.controller';
import { AssignmentService } from './assignment.service';
import { SpecVersionService } from './spec-version.service';

const VIEW_KEYS = [
  'courseId',
  'courseName',
  'createdAt',
  'currentSpecId',
  'id',
  'index',
  'lecturerIds',
  'protectedIdentifiers',
  'semester',
  'status',
  'title',
  'updatedAt',
];

const err = (statusCode: number, code: string) => ({
  statusCode,
  code,
  message: expect.any(String),
});

describe('AssignmentController (HTTP)', () => {
  let app: INestApplication;
  let assignmentModel: any;

  const courseA = newId();
  const courseB = newId();
  const student = { userId: newId(), role: Role.USER };
  const lecturerA = { userId: newId(), role: Role.LECTURE };
  const lecturerB = { userId: newId(), role: Role.LECTURE };
  const admin = { userId: newId(), role: Role.ADMIN };

  const openA = newId();
  const draftA = newId();
  const openB = newId();
  const draftB = newId();
  const specId = newId();

  const seed = (
    _id: string,
    courseId: string,
    status: string,
    lecturerIds: string[],
    extra: object = {},
  ) => ({
    _id,
    courseId,
    semester: 'HK251',
    index: 1,
    title: `Bài ${_id.slice(-4)}`,
    status,
    lecturerIds,
    protectedIdentifiers: [],
    currentSpecId: null,
    createdAt: new Date('2026-12-11T07:50:00.000Z'),
    updatedAt: new Date('2026-12-11T07:50:00.000Z'),
    ...extra,
  });

  async function boot(assignments: object[], files: object[] = []) {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    assignmentModel = fakeModel(assignments as any[]);
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
      controllers: [AssignmentController],
      providers: [
        AssignmentService,
        AssignmentAccess,
        AssignmentManageGuard,
        // Route spec-versions được kiểm ở spec-version.controller.spec.ts.
        {
          provide: SpecVersionService,
          useValue: { announceOnOpen: async () => undefined },
        },
        // Guard đồng ý của route tải đề được kiểm ở spec-version.controller.spec.ts.
        {
          provide: ConsentService,
          useValue: { hasConsented: async () => true },
        },
        JwtStrategy,
        { provide: getModelToken(Assignment.name), useValue: assignmentModel },
        {
          provide: getModelToken(Course.name),
          useValue: fakeModel([
            { _id: courseA, id: 'CO1', name: 'Môn A' },
            { _id: courseB, id: 'CO2', name: 'Môn B' },
          ]),
        },
        {
          provide: getModelToken(User.name),
          useValue: fakeModel([
            { _id: lecturerA.userId, role: 'lecture' },
            { _id: lecturerB.userId, role: 'lecture' },
            { _id: student.userId, role: 'user' },
            { _id: admin.userId, role: 'admin' },
          ]),
        },
        {
          provide: getModelToken(DocumentFile.name),
          useValue: fakeModel(files as any[]),
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    await listenLocal(app);
  }

  const defaultSeed = () => [
    seed(openA, courseA, 'open', [lecturerA.userId], {
      currentSpecId: specId,
    }),
    seed(draftA, courseA, 'draft', [lecturerA.userId], { index: 2 }),
    seed(openB, courseB, 'open', [lecturerB.userId]),
    seed(draftB, courseB, 'draft', [lecturerB.userId], { index: 2 }),
  ];

  afterEach(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const as = (who: { userId: string; role: Role }) => authCookie(who);

  describe('reading', () => {
    beforeEach(() => boot(defaultSeed()));

    it('returns 401 without a cookie', async () => {
      await http().get('/assignments').expect(401);
      await http().get(`/assignments/${openA}`).expect(401);
    });

    it('shows a student only open assignments', async () => {
      const res = await http()
        .get('/assignments')
        .set('Cookie', as(student))
        .expect(200);
      expect(res.body.map((a) => a.id).sort()).toEqual([openA, openB].sort());
      await http()
        .get(`/assignments/${draftA}`)
        .set('Cookie', as(student))
        .expect(404);
    });

    it('shows a lecturer open ones plus their own drafts only', async () => {
      const res = await http()
        .get('/assignments')
        .set('Cookie', as(lecturerA))
        .expect(200);
      expect(res.body.map((a) => a.id).sort()).toEqual(
        [openA, draftA, openB].sort(),
      );
      await http()
        .get(`/assignments/${draftB}`)
        .set('Cookie', as(lecturerA))
        .expect(404);
    });

    it('filters by course and status for an admin and fills the view', async () => {
      const res = await http()
        .get(`/assignments?courseId=${courseA}&status=open`)
        .set('Cookie', as(admin))
        .expect(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0].id).toBe(openA);
      expect(res.body[0].courseName).toBe('Môn A');
      expect(Object.keys(res.body[0]).sort()).toEqual(VIEW_KEYS);
    });

    it('returns 400 for a malformed courseId or unknown status filter', async () => {
      await http()
        .get('/assignments?courseId=abc')
        .set('Cookie', as(admin))
        .expect(400);
      await http()
        .get('/assignments?status=zzz')
        .set('Cookie', as(admin))
        .expect(400);
    });

    it('returns 404 for a malformed assignment id', async () => {
      await http().get('/assignments/abc').set('Cookie', as(admin)).expect(404);
    });
  });

  describe('POST /assignments', () => {
    const body = (extra: object = {}) => ({
      courseId: courseA,
      semester: 'HK252',
      index: 1,
      title: 'Trạm sạc',
      ...extra,
    });
    beforeEach(() => boot(defaultSeed()));

    it('makes the creating lecturer the lecturer of the assignment', async () => {
      const res = await http()
        .post('/assignments')
        .set('Cookie', as(lecturerA))
        .send(body())
        .expect(201);
      expect(res.body.lecturerIds).toEqual([lecturerA.userId]);
      expect(res.body.status).toBe('draft');
      expect(res.body.courseName).toBe('Môn A');
    });

    it('returns 403 for a student', async () => {
      await http()
        .post('/assignments')
        .set('Cookie', as(student))
        .send(body())
        .expect(403);
    });

    it('returns 409 assignment_exists for a duplicate {course, semester, index}', async () => {
      const res = await http()
        .post('/assignments')
        .set('Cookie', as(admin))
        .send(body({ semester: 'HK251', index: 1 }))
        .expect(409);
      expect(res.body).toEqual(err(409, 'assignment_exists'));
    });

    it('returns 404 when the course does not exist', async () => {
      await http()
        .post('/assignments')
        .set('Cookie', as(admin))
        .send(body({ courseId: newId() }))
        .expect(404);
    });

    it('returns 403 when a lecturer sends lecturerIds', async () => {
      await http()
        .post('/assignments')
        .set('Cookie', as(lecturerA))
        .send(body({ lecturerIds: [lecturerB.userId] }))
        .expect(403);
    });

    it('lets an admin set lecturerIds but rejects ids that are not lecturers', async () => {
      const ok = await http()
        .post('/assignments')
        .set('Cookie', as(admin))
        .send(body({ lecturerIds: [lecturerB.userId] }))
        .expect(201);
      expect(ok.body.lecturerIds).toEqual([lecturerB.userId]);
      await http()
        .post('/assignments')
        .set('Cookie', as(admin))
        .send(body({ index: 5, lecturerIds: [student.userId] }))
        .expect(400);
    });

    it('validates the body', async () => {
      await http()
        .post('/assignments')
        .set('Cookie', as(admin))
        .send(body({ index: 0 }))
        .expect(400);
    });
  });

  describe('PATCH /assignments/:id', () => {
    beforeEach(() => boot(defaultSeed()));
    const patch = (
      id: string,
      who: { userId: string; role: Role },
      b: object,
    ) => http().patch(`/assignments/${id}`).set('Cookie', as(who)).send(b);

    it('returns 401 without a cookie', async () => {
      await http()
        .patch(`/assignments/${openA}`)
        .send({ title: 'x' })
        .expect(401);
    });

    it('refuses status=open while there is no confirmed spec', async () => {
      const res = await patch(draftA, lecturerA, { status: 'open' }).expect(
        409,
      );
      expect(res.body).toEqual(err(409, 'spec_not_confirmed'));
      expect(assignmentModel.docs.find((d) => d._id === draftA).status).toBe(
        'draft',
      );
    });

    it('opens an assignment that has a current spec', async () => {
      assignmentModel.docs.find((d) => d._id === draftA).currentSpecId = specId;
      const res = await patch(draftA, lecturerA, { status: 'open' }).expect(
        200,
      );
      expect(res.body.status).toBe('open');
    });

    it('returns 403 for another lecturer on a visible (open) assignment', async () => {
      await patch(openA, lecturerB, { title: 'Hack' }).expect(403);
      expect(assignmentModel.docs.find((d) => d._id === openA).title).not.toBe(
        'Hack',
      );
    });

    it('returns 404 for another lecturer on a draft they cannot see', async () => {
      await patch(draftA, lecturerB, { title: 'Hack' }).expect(404);
    });

    it('returns 403 for a student', async () => {
      await patch(openA, student, { title: 'Hack' }).expect(403);
    });

    it('lets the owning lecturer and an admin update', async () => {
      await patch(openA, lecturerA, { title: 'Mới' }).expect(200);
      const res = await patch(openA, admin, { title: 'Admin sửa' }).expect(200);
      expect(res.body.title).toBe('Admin sửa');
    });

    it('rejects invalid protected identifiers', async () => {
      await patch(openA, admin, { protectedIdentifiers: ['1abc'] }).expect(400);
      await patch(openA, admin, {
        protectedIdentifiers: ['calculateFee'],
      }).expect(200);
    });

    it('only lets an admin change lecturerIds', async () => {
      await patch(openA, lecturerA, { lecturerIds: [lecturerB.userId] }).expect(
        403,
      );
      await patch(openA, admin, { lecturerIds: [lecturerB.userId] }).expect(
        200,
      );
    });
  });

  describe('contract F8', () => {
    it('matches browser-contract/assignment-view.json', async () => {
      const f8 = readContractJson('browser-contract/assignment-view.json');
      await boot(
        [
          {
            _id: f8.id,
            courseId: f8.courseId,
            semester: f8.semester,
            index: f8.index,
            title: f8.title,
            status: f8.status,
            lecturerIds: f8.lecturerIds,
            protectedIdentifiers: f8.protectedIdentifiers,
            currentSpecId: f8.currentSpecId,
            createdAt: new Date(f8.createdAt),
            updatedAt: new Date(f8.updatedAt),
          },
        ],
        [
          {
            _id: f8.currentSpec.documentId,
            assignmentId: f8.id,
            kind: 'spec',
            version: f8.currentSpec.version,
            format: f8.currentSpec.format,
            filename: f8.currentSpec.filename,
          },
        ],
      );
      // Course của F8 có _id …0301 và tên "Kỹ thuật lập trình".
      const courseModel: any = app.get(getModelToken(Course.name));
      courseModel.docs.push({
        _id: f8.courseId,
        id: 'KTLT',
        name: f8.courseName,
      });
      const res = await http()
        .get(`/assignments/${f8.id}`)
        .set('Cookie', as(admin))
        .expect(200);
      expect(res.body).toEqual(f8);
    });
  });
});
