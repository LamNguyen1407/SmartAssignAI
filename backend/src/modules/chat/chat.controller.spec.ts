import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { ChatIpThrottlerGuard } from './chat-ip-throttler.guard';
import { ChatUserThrottlerGuard } from './chat-user-throttler.guard';
import { ChatController } from './chat.controller';
import { ChatStreamService } from './chat-stream.service';
import { ChatService } from './chat.service';
import { AssignmentAccess } from '../assignment/assignment-access';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Role } from 'src/model/schemas/user.schema';
import { everyAccountExists } from '../../../test/helpers/accounts';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';

describe('ChatController (HTTP)', () => {
  let app: INestApplication;
  let chatSessionModel: any;
  let messageModel: any;

  const courseId = newId();
  const owner = { userId: newId(), role: Role.USER };
  const stranger = { userId: newId(), role: Role.USER };
  const admin = { userId: newId(), role: Role.ADMIN };
  const ownSessionId = newId();

  beforeEach(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    chatSessionModel = fakeModel([
      { _id: ownSessionId, userId: owner.userId, courseId, title: 'Phiên' },
    ]);
    messageModel = fakeModel();

    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
      controllers: [ChatController],
      providers: [
        ChatService,
        everyAccountExists,
        JwtStrategy,
        { provide: AssignmentAccess, useValue: {} },
        { provide: ChatStreamService, useValue: {} },
        {
          provide: getModelToken(ChatSession.name),
          useValue: chatSessionModel,
        },
        { provide: getModelToken(Message.name), useValue: messageModel },
      ],
    })
      .overrideGuard(ChatIpThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(ChatUserThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    await listenLocal(app);
  });

  afterEach(async () => {
    await app.close();
    jest.mocked(console.log).mockRestore();
    jest.mocked(console.warn).mockRestore();
    jest.mocked(console.error).mockRestore();
  });

  const http = () => request(app.getHttpServer());

  describe('DELETE /chat/deleteChatSession', () => {
    const remove = () =>
      http()
        .delete('/chat/deleteChatSession')
        .send({ chatSessionID: ownSessionId });

    it('trả 401 khi chưa đăng nhập', async () => {
      await remove().expect(401);
      expect(chatSessionModel.docs).toHaveLength(1);
    });

    it('trả 404 và không xoá khi không phải chủ phiên', async () => {
      await remove().set('Cookie', authCookie(stranger)).expect(404);
      expect(chatSessionModel.docs).toHaveLength(1);
    });

    it('cho chủ phiên xoá', async () => {
      await remove().set('Cookie', authCookie(owner)).expect(200);
      expect(chatSessionModel.docs).toHaveLength(0);
    });
  });

  describe.each([['get-session-by-id'], ['get-messages']])(
    'GET /chat/%s/:chatSessionID',
    (path) => {
      const get = () => http().get(`/chat/${path}/${ownSessionId}`);

      it('trả 401 khi chưa đăng nhập', async () => {
        await get().expect(401);
      });

      it('trả 404 khi không phải chủ phiên', async () => {
        await get().set('Cookie', authCookie(stranger)).expect(404);
      });

      it('trả dữ liệu cho chủ phiên', async () => {
        const res = await get().set('Cookie', authCookie(owner)).expect(200);
        expect(res.body.data).toBeTruthy();
      });

      it('trả 404 khi id không đúng định dạng ObjectId', async () => {
        await http()
          .get(`/chat/${path}/not-an-id`)
          .set('Cookie', authCookie(owner))
          .expect(404);
      });
    },
  );

  describe('legacy routes are gone', () => {
    it.each([
      '/chat/question',
      '/chat/create',
      '/chat/semantic-chunk',
      '/chat/test-chunk',
    ])('POST %s trả 404', async (path) => {
      await http()
        .post(path)
        .set('Cookie', authCookie(admin))
        .send({})
        .expect(404);
    });
  });
});
