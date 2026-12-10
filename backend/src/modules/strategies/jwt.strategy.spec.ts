import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { JwtStrategy } from './jwt.strategy';

describe('JwtStrategy', () => {
  const original = process.env.JWT_SECRET;

  afterEach(() => {
    if (original === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = original;
  });

  const compile = () =>
    Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
      providers: [JwtStrategy],
    }).compile();

  it('dừng khởi động với thông báo nêu JWT_SECRET khi thiếu biến', async () => {
    delete process.env.JWT_SECRET;
    await expect(compile()).rejects.toThrow('JWT_SECRET');
  });

  it('khởi động được khi có JWT_SECRET', async () => {
    process.env.JWT_SECRET = 'some-secret';
    const moduleRef = await compile();
    expect(moduleRef.get(JwtStrategy)).toBeInstanceOf(JwtStrategy);
  });
});
