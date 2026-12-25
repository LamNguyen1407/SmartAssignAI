import { HttpException, Logger } from '@nestjs/common';
import { Role } from 'src/model/schemas/user.schema';
import { everyAccountExists } from '../../../test/helpers/accounts';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { ChatQuotaService } from './chat-quota.service';

const REQUEST_ID = 'req-test-0001';

describe('ChatQuotaService', () => {
  const student = { userId: newId(), role: Role.USER };
  let now: Date;
  let model: any;
  let service: ChatQuotaService;

  beforeEach(() => {
    now = new Date('2026-12-11T10:00:00Z');
    model = fakeModel();
    service = new ChatQuotaService(
      model,
      {
        dailyQuota: 2,
        ipLimitPerMinute: 600,
        userLimitPerMinute: 20,
        exemptRoles: [Role.LECTURE, Role.ADMIN],
      },
      () => now,
      everyAccountExists.useValue,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  const rejection = async (): Promise<HttpException> => {
    try {
      await service.consume(student);
    } catch (error) {
      return error as HttpException;
    }
    throw new Error('consume không ném lỗi');
  };

  it('gives tickets up to the limit, then 429 with limit and resetAt', async () => {
    const ticket = { userId: student.userId, day: '2026-12-11' };
    expect(await service.consume(student)).toEqual(ticket);
    expect(await service.consume(student)).toEqual(ticket);
    const error = await rejection();
    expect(error).toBeInstanceOf(HttpException);
    expect(error.getStatus()).toBe(429);
    expect(error.getResponse()).toEqual({
      statusCode: 429,
      code: 'daily_quota_exceeded',
      message:
        'Bạn đã dùng hết 2 câu hỏi của hôm nay. Lượt hỏi được làm mới lúc 00:00 giờ Việt Nam.',
      limit: 2,
      resetAt: '2026-12-11T17:00:00.000Z',
    });
    expect(model.docs).toHaveLength(1);
    expect(model.docs[0].count).toBe(2);
  });

  it('lets the next question through after a refund', async () => {
    const first = await service.consume(student);
    await service.consume(student);
    expect(await service.refund(first, REQUEST_ID)).toBe(true);
    expect(await service.consume(student)).not.toBeNull();
    expect((await rejection()).getStatus()).toBe(429);
  });

  it('starts a new count at midnight Vietnam time', async () => {
    await service.consume(student);
    await service.consume(student);
    now = new Date('2026-12-11T17:01:00Z');
    expect(await service.consume(student)).toEqual({
      userId: student.userId,
      day: '2026-12-12',
    });
  });

  it('counts each student separately', async () => {
    await service.consume(student);
    await service.consume(student);
    const other = { userId: newId(), role: Role.USER };
    expect(await service.consume(other)).not.toBeNull();
  });

  it('gives exempt roles null without touching the database', async () => {
    expect(
      await service.consume({ userId: newId(), role: Role.LECTURE }),
    ).toBeNull();
    expect(await service.refund(null, REQUEST_ID)).toBe(false);
    expect(model.updateOne).not.toHaveBeenCalled();
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('ignores a duplicate key on the first step but not another error', async () => {
    await service.consume(student);
    model.updateOne.mockReturnValueOnce({
      exec: () =>
        Promise.reject(Object.assign(new Error('E11000'), { code: 11000 })),
    });
    expect(await service.consume(student)).not.toBeNull();
    model.updateOne.mockReturnValueOnce({
      exec: () => Promise.reject(new Error('db down')),
    });
    await expect(service.consume(student)).rejects.toThrow('db down');
  });

  it('never refunds below zero', async () => {
    const ticket = await service.consume(student);
    await service.refund(ticket, REQUEST_ID);
    await service.refund(ticket, REQUEST_ID);
    expect(model.docs[0].count).toBe(0);
  });

  it('logs a failed refund instead of throwing', async () => {
    const logged = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const ticket = await service.consume(student);
    model.updateOne.mockReturnValueOnce({
      exec: () => Promise.reject(new Error('db down')),
    });
    await expect(service.refund(ticket, REQUEST_ID)).resolves.toBe(false);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0][0]).toContain(
      'quota_refund_failed day=2026-12-11',
    );
    expect(logged.mock.calls[0][0]).toContain(`requestId=${REQUEST_ID}`);
    expect(logged.mock.calls[0][0]).not.toContain(student.userId);
  });
});
