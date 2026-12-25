import { Test, TestingModule } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import { getModelToken } from '@nestjs/mongoose';
import { UserService } from './user.service';
import { User } from 'src/model/schemas/user.schema';
import { ResetToken } from 'src/model/schemas/resetToken.schema';
import { RefreshToken } from 'src/model/schemas/refreshToken.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Notification } from 'src/model/schemas/notification.schema';
import { fakeModel, newId } from '../../../test/helpers/fake-model';

describe('UserService', () => {
  let service: UserService;
  let model: (entity: { name: string }) => any;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserService,
        { provide: HttpService, useValue: {} },
        ...[
          User,
          ResetToken,
          RefreshToken,
          ChatSession,
          Message,
          Notification,
        ].map((schema) => ({
          provide: getModelToken(schema.name),
          useValue: fakeModel(),
        })),
      ],
    }).compile();

    service = module.get<UserService>(UserService);
    model = ({ name }) => module.get(getModelToken(name));
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('deleteUser', () => {
    const a = newId();
    const b = newId();
    const sessionA = newId();
    const sessionB = newId();

    beforeEach(async () => {
      await model(User).insertMany([{ _id: a }, { _id: b }]);
      await model(ChatSession).insertMany([
        { _id: sessionA, userId: a },
        { _id: sessionB, userId: b },
      ]);
      await model(Message).insertMany([
        { sessionId: sessionA },
        { sessionId: sessionA },
        { sessionId: sessionB },
      ]);
      await model(Notification).insertMany([{ userId: a }, { userId: b }]);
      await model(RefreshToken).insertMany([{ userId: a }]);
    });

    it('deleting an account removes its messages and notifications', async () => {
      const result = await service.deleteUser({ id: a });
      expect(model(User).docs.map(({ _id }) => _id)).toEqual([b]);
      expect(model(ChatSession).docs.map(({ _id }) => _id)).toEqual([sessionB]);
      expect(model(Message).docs.map((m) => m.sessionId)).toEqual([sessionB]);
      expect(model(Notification).docs.map((n) => n.userId)).toEqual([b]);
      // Hình response như trước: tài khoản, reset token, refresh token, phiên.
      expect(result).toEqual([
        expect.objectContaining({ _id: a }),
        { deletedCount: 0 },
        { deletedCount: 1 },
        { deletedCount: 1 },
      ]);
    });

    it('keeps the account when a step fails, so the admin can retry', async () => {
      model(Message).deleteMany.mockImplementationOnce(() => {
        throw new Error('mongo down');
      });
      await expect(service.deleteUser({ id: a })).rejects.toThrow('mongo down');
      expect(model(User).docs).toHaveLength(2);
      expect(model(ChatSession).docs).toHaveLength(2);

      await service.deleteUser({ id: a });
      expect(model(Message).docs).toHaveLength(1);
    });
  });
});
