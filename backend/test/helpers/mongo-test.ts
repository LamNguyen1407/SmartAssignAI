import { randomBytes } from 'crypto';

// Test cần MongoDB thật: có MONGODB_TEST_URI thì chạy, không có thì skip,
// trừ khi REQUIRE_MONGO_TESTS=1 (máy dev khi verify, CI) thì fail.
export function describeMongo(name: string, fn: (uri: string) => void): void {
  const uri = process.env.MONGODB_TEST_URI;
  if (uri) {
    describe(name, () => fn(uri));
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

export const randomDbName = (): string => `t_${randomBytes(6).toString('hex')}`;
