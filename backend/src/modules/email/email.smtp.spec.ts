import { AddressInfo, createServer, Server, Socket } from 'net';
import { EmailService } from './email.service';

// Máy chủ SMTP tối giản trên máy này: nhận mọi thư, ghi lại phong bì và nội dung.
class SmtpSink {
  connections = 0;
  envelopeFrom = '';
  message = '';
  private readonly server: Server = createServer((socket) => this.talk(socket));

  listen(): Promise<number> {
    return new Promise((resolve) =>
      this.server.listen(0, '127.0.0.1', () =>
        resolve((this.server.address() as AddressInfo).port),
      ),
    );
  }

  close(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  header(name: string): string | undefined {
    const [head] = this.message.split('\r\n\r\n');
    return head
      .split('\r\n')
      .find((line) => line.startsWith(`${name}: `))
      ?.slice(name.length + 2);
  }

  private talk(socket: Socket): void {
    this.connections += 1;
    let buffer = '';
    let inData = false;
    const reply = (line: string) => socket.write(`${line}\r\n`);
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      for (;;) {
        const end = buffer.indexOf(inData ? '\r\n.\r\n' : '\r\n');
        if (end < 0) return;
        const text = buffer.slice(0, end);
        buffer = buffer.slice(end + (inData ? 5 : 2));
        if (inData) {
          this.message = text;
          inData = false;
          reply('250 ok');
        } else if (text.startsWith('EHLO')) {
          reply('250-sink\r\n250 AUTH PLAIN');
        } else if (text.startsWith('AUTH')) {
          reply('235 ok');
        } else if (text === 'DATA') {
          inData = true;
          reply('354 go on');
        } else if (text === 'QUIT') {
          reply('221 bye');
          socket.end();
        } else {
          if (text.startsWith('MAIL FROM:')) {
            this.envelopeFrom = text.slice('MAIL FROM:'.length);
          }
          reply('250 ok');
        }
      }
    });
    reply('220 sink');
  }
}

describe('EmailService trên SMTP thật', () => {
  const NAMES = [
    'SMTP_HOST',
    'SMTP_PORT',
    'MAIL_USER',
    'MAIL_PASS',
    'MAIL_FROM',
  ] as const;
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  let sink: SmtpSink;

  beforeEach(async () => {
    sink = new SmtpSink();
    process.env.SMTP_HOST = '127.0.0.1';
    process.env.SMTP_PORT = String(await sink.listen());
    process.env.MAIL_USER = 'mailer@example.invalid';
    process.env.MAIL_PASS = 'mail-pass';
    delete process.env.MAIL_FROM;
  });

  afterEach(async () => {
    await sink.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const send = () =>
    new EmailService().sendMail(
      'student@example.invalid',
      'Chủ đề',
      '<p>x</p>',
    );

  it.each([
    ['MAIL_FROM', 'relay-login', ' no-reply@example.invalid '],
    [
      'MAIL_FROM trước MAIL_USER',
      'mailer@example.invalid',
      'no-reply@example.invalid',
    ],
  ])('gửi từ địa chỉ trong %s', async (_, user, from) => {
    process.env.MAIL_USER = user;
    process.env.MAIL_FROM = from;
    await send();
    expect(sink.envelopeFrom).toBe('<no-reply@example.invalid>');
    expect(sink.header('From')).toBe(
      'SmartAssignAI System <no-reply@example.invalid>',
    );
  });

  it.each([undefined, '', ' '])(
    'MAIL_FROM là %p thì gửi từ MAIL_USER',
    async (from) => {
      if (from !== undefined) process.env.MAIL_FROM = from;
      await send();
      expect(sink.envelopeFrom).toBe('<mailer@example.invalid>');
      expect(sink.header('From')).toBe(
        'SmartAssignAI System <mailer@example.invalid>',
      );
    },
  );

  it.each([
    ['relay-login', undefined],
    [undefined, undefined],
    ['relay-login', 'SmartAssignAI'],
  ])(
    'MAIL_USER %p, MAIL_FROM %p: hỏng với một mã rõ ràng, không nối tới máy chủ',
    async (user, from) => {
      if (user === undefined) delete process.env.MAIL_USER;
      else process.env.MAIL_USER = user;
      if (from !== undefined) process.env.MAIL_FROM = from;
      const error = await send().catch((e: unknown) => e);
      expect(error).toMatchObject({ code: 'MAIL_FROM_INVALID' });
      expect(String(error)).not.toContain('student@example.invalid');
      expect(sink.connections).toBe(0);
    },
  );
});
