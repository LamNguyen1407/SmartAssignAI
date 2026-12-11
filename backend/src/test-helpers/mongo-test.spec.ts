import { describeMongo, randomDbName } from '../../test/helpers/mongo-test';

describe('describeMongo', () => {
  const g = globalThis as any;
  const realDescribe = g.describe;
  const realIt = g.it;
  const saved = {
    uri: process.env.MONGODB_TEST_URI,
    require: process.env.REQUIRE_MONGO_TESTS,
  };

  afterEach(() => {
    g.describe = realDescribe;
    g.it = realIt;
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
