import { mongo } from 'mongoose';
import { describeMongo, randomDbName } from '../../test/helpers/mongo-test';

describe('describeMongo', () => {
  const g = globalThis as any;
  const realDescribe = g.describe;
  const realIt = g.it;
  const realAfterAll = g.afterAll;
  const saved = {
    uri: process.env.MONGODB_TEST_URI,
    require: process.env.REQUIRE_MONGO_TESTS,
  };

  afterEach(() => {
    g.describe = realDescribe;
    g.it = realIt;
    g.afterAll = realAfterAll;
    restore('MONGODB_TEST_URI', saved.uri);
    restore('REQUIRE_MONGO_TESTS', saved.require);
  });

  const restore = (key: string, value: string | undefined) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };

  function stubGlobals() {
    const skip = jest.fn((_name: string, fn: () => void) => fn());
    const main: any = jest.fn((_name: string, fn: () => void) => fn());
    main.skip = skip;
    const it = jest.fn();
    g.describe = main;
    g.it = it;
    g.afterAll = jest.fn();
    return { main, skip, it };
  }

  it('runs the suite with the uri when MONGODB_TEST_URI is set', () => {
    process.env.MONGODB_TEST_URI = 'mongodb://127.0.0.1:27017/';
    const { main, skip } = stubGlobals();
    const inner = jest.fn();
    describeMongo('suite', inner);
    expect(main).toHaveBeenCalledWith('suite', expect.any(Function));
    expect(inner).toHaveBeenCalledWith('mongodb://127.0.0.1:27017/');
    expect(skip).not.toHaveBeenCalled();
  });

  it('skips when the variable is missing', () => {
    delete process.env.MONGODB_TEST_URI;
    delete process.env.REQUIRE_MONGO_TESTS;
    const { skip } = stubGlobals();
    describeMongo('suite', jest.fn());
    expect(skip).toHaveBeenCalledWith('suite', expect.any(Function));
  });

  it('fails loudly when REQUIRE_MONGO_TESTS=1 and the variable is missing', () => {
    delete process.env.MONGODB_TEST_URI;
    process.env.REQUIRE_MONGO_TESTS = '1';
    const { it, skip } = stubGlobals();
    const inner = jest.fn();
    describeMongo('suite', inner);
    expect(skip).not.toHaveBeenCalled();
    expect(inner).not.toHaveBeenCalled();
    const body = it.mock.calls[0][1];
    expect(body).toThrow(/MONGODB_TEST_URI/);
  });

  it('randomDbName is t_ plus 12 hex', () => {
    expect(randomDbName()).toMatch(/^t_[0-9a-f]{12}$/);
  });
});

describe('describeMongo drops what a suite leaves behind', () => {
  let left: string;
  const withClient = async <T>(
    uri: string,
    use: (client: mongo.MongoClient) => Promise<T>,
  ): Promise<T> => {
    const client = await mongo.MongoClient.connect(uri);
    try {
      return await use(client);
    } finally {
      await client.close();
    }
  };

  describeMongo('a suite that never drops its database', (uri) => {
    it('writes', async () => {
      left = randomDbName();
      await withClient(uri, (client) =>
        client.db(left).collection('x').insertOne({ a: 1 }),
      );
    });
  });

  describeMongo('the next suite', (uri) => {
    it('does not find that database', async () => {
      const { databases } = await withClient(uri, (client) =>
        client.db().admin().listDatabases({ nameOnly: true }),
      );
      expect(left).toMatch(/^t_/);
      expect(databases.map(({ name }) => name)).not.toContain(left);
    });
  });
});
