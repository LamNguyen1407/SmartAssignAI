import { randomBytes } from 'crypto';
import { mongo } from 'mongoose';

// Test cần MongoDB thật: có MONGODB_TEST_URI thì chạy, không có thì skip,
// trừ khi REQUIRE_MONGO_TESTS=1 (máy dev khi verify, CI) thì fail.
export function describeMongo(name: string, fn: (uri: string) => void): void {
  const uri = process.env.MONGODB_TEST_URI;
  if (uri) {
    describe(name, () => {
      fn(uri);
      // Sau mọi afterAll của suite: suite hỏng giữa chừng hay index tạo muộn cũng không để database lại.
      afterAll(() => dropCreated(uri));
    });
  } else if (process.env.REQUIRE_MONGO_TESTS === '1') {
    describe(name, () => {
      it('cần MONGODB_TEST_URI', () => {
        throw new Error('REQUIRE_MONGO_TESTS=1 nhưng thiếu MONGODB_TEST_URI');
      });
    });
  } else {
    describe.skip(name, () => fn(''));
  }
}

const created: string[] = [];

export const randomDbName = (): string => {
  const name = `t_${randomBytes(6).toString('hex')}`;
  created.push(name);
  return name;
};

async function dropCreated(uri: string): Promise<void> {
  const names = created.splice(0);
  if (names.length === 0) return;
  const client = await mongo.MongoClient.connect(uri);
  try {
    for (const name of names) await client.db(name).dropDatabase();
  } finally {
    await client.close();
  }
}
