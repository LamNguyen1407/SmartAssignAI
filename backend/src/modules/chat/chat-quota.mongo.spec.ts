import mongoose, { Connection, Model } from 'mongoose';
import {
  ChatQuota,
  ChatQuotaDocument,
  ChatQuotaSchema,
} from 'src/model/schemas/chatQuota.schema';
import { Role } from 'src/model/schemas/user.schema';
import { everyAccountExists } from '../../../test/helpers/accounts';
import { newId } from '../../../test/helpers/fake-model';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { ChatQuotaService } from './chat-quota.service';

describeMongo('ChatQuotaService on MongoDB', (uri) => {
  let connection: Connection;
  let model: Model<ChatQuotaDocument>;

  beforeAll(async () => {
    connection = await mongoose
      .createConnection(uri, { dbName: randomDbName() })
      .asPromise();
    model = connection.model<ChatQuotaDocument>(
      ChatQuota.name,
      ChatQuotaSchema as any,
    );
    await model.syncIndexes();
  }, 30000);

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  it('creates the unique (userId, day) index and the 3 day TTL index', async () => {
    expect(model.collection.collectionName).toBe('chatquotas');
    const indexes = await model.collection.indexes();
    expect(indexes).toContainEqual(
      expect.objectContaining({ key: { userId: 1, day: 1 }, unique: true }),
    );
    expect(indexes).toContainEqual(
      expect.objectContaining({
        key: { createdAt: 1 },
        expireAfterSeconds: 259200,
      }),
    );
  });

  it('lets exactly the daily quota through when 20 questions arrive at once', async () => {
    // Đồng hồ thật: createdAt cũ hơn 3 ngày thì TTL monitor xoá bản ghi giữa test.
    const service = new ChatQuotaService(
      model,
      {
        dailyQuota: 3,
        ipLimitPerMinute: 60,
        userLimitPerMinute: 20,
        exemptRoles: [],
      },
      () => new Date(),
      everyAccountExists.useValue,
    );
    const user = { userId: newId(), role: Role.USER };
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => service.consume(user)),
    );
    const refused = results.filter((r) => r.status === 'rejected');
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(refused).toHaveLength(17);
    for (const r of refused) expect(r.reason.getStatus()).toBe(429);
    const docs = await model.find({}).exec();
    expect(docs).toHaveLength(1);
    expect(docs[0].count).toBe(3);
    expect(String(docs[0].userId)).toBe(user.userId);
    expect(docs[0].createdAt).toBeInstanceOf(Date);
  });
});
