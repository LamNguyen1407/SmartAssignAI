import { ChildProcess, spawn } from 'child_process';
import * as http from 'http';
import { gzipSync } from 'zlib';

// App chạy ở tiến trình con: lỗi không ai bắt chỉ làm đổ tiến trình đó, không đổ jest.
const SERVER = `
  const { Module } = require('@nestjs/common');
  const { NestFactory } = require('@nestjs/core');
  const { configureApp } = require('./src/app.setup');
  class App {}
  Module({})(App);
  NestFactory.create(App, { logger: false }).then(async (app) => {
    configureApp(app, {});
    await app.listen(0, '127.0.0.1');
    process.send(app.getHttpServer().address().port);
  });
`;

describe('request bodies in a separate process', () => {
  let child: ChildProcess;
  let port: number;
  let agent: http.Agent;

  beforeAll(async () => {
    child = spawn(
      process.execPath,
      [
        '-r',
        'ts-node/register/transpile-only',
        '-r',
        'tsconfig-paths/register',
        '-e',
        SERVER,
      ],
      { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] },
    );
    port = await new Promise<number>((resolve, reject) => {
      child.once('message', (message) => resolve(message as number));
      child.once('exit', (code) => reject(new Error(`exit ${code}`)));
    });
    agent = new http.Agent({ keepAlive: true });
  }, 60_000);

  afterAll(() => {
    agent?.destroy();
    child?.kill('SIGKILL');
  });

  const send = (
    method: string,
    headers: http.OutgoingHttpHeaders,
    chunks: Buffer[],
  ) =>
    new Promise<number | undefined>((resolve, reject) => {
      const options = { host: '127.0.0.1', port, method, headers, agent };
      const req = http.request(options, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.setTimeout(3000, () => req.destroy(new Error('timeout')));
      req.on('error', reject);
      void (async () => {
        for (const chunk of chunks) {
          req.write(chunk);
          await new Promise((r) => setTimeout(r, 50));
        }
        req.end();
      })();
    });

  it.each([
    ['application/json', '{"a":1}'],
    ['application/x-www-form-urlencoded', 'a=1'],
  ])(
    'keeps serving after a malformed compressed %s body',
    async (type, text) => {
      const body = gzipSync(text);
      await send('POST', { 'content-type': type, 'content-encoding': 'gzip' }, [
        Buffer.concat([body, Buffer.alloc(24)]),
        body,
      ]);
      await new Promise((r) => setTimeout(r, 300));
      expect(child.exitCode).toBeNull();
      await expect(send('GET', {}, [])).resolves.toBe(404);
    },
  );
});
