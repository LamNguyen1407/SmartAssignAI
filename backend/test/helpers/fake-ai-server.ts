import * as http from 'http';
import { AddressInfo } from 'net';

export interface RecordedRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
  json: any;
  // true khi client đóng kết nối trước khi response kết thúc (res close + !writableFinished,
  // không dùng req: spike backend.md B6).
  clientClosed: boolean;
  closed: Promise<void>;
}

export type FakeAiHandler = (
  req: RecordedRequest,
  res: http.ServerResponse,
) => void | Promise<void>;

// Server HTTP cục bộ thật đóng vai ai-api; ghi lại mọi request nhận được.
export async function startFakeAiServer(handler: FakeAiHandler): Promise<{
  url: string;
  requests: RecordedRequest[];
  close(): Promise<void>;
}> {
  const requests: RecordedRequest[] = [];
  const sockets = new Set<import('net').Socket>();
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      let json: any;
      try {
        json = body ? JSON.parse(body) : undefined;
      } catch {
        json = undefined;
      }
      let markClosed!: () => void;
      const recorded: RecordedRequest = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body,
        json,
        clientClosed: false,
        closed: new Promise<void>((resolve) => (markClosed = resolve)),
      };
      res.on('close', () => {
        if (!res.writableFinished) {
          recorded.clientClosed = true;
          markClosed();
        }
      });
      requests.push(recorded);
      // Như ai-api thật (K5): requestId trong body phải bằng header X-Request-Id.
      if (
        recorded.method === 'POST' &&
        recorded.url === '/v1/answers/stream' &&
        recorded.json?.requestId !== req.headers['x-request-id']
      ) {
        sendJson(res, 422, {
          code: 'invalid_request',
          message: 'requestId: value_error',
        });
        return;
      }
      Promise.resolve(handler(recorded, res)).catch(() => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
    });
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        sockets.forEach((s) => s.destroy());
        server.close(() => resolve());
      }),
  };
}

export const sendJson = (
  res: http.ServerResponse,
  status: number,
  body?: unknown,
) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body === undefined ? undefined : JSON.stringify(body));
};

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export const sseHeaders = (res: http.ServerResponse) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  res.flushHeaders();
};

// Ghi `text` theo từng đoạn `chunkBytes` byte (cắt được giữa ký tự UTF-8), cách nhau `delayMs`.
export async function writeChunks(
  res: http.ServerResponse,
  text: string,
  {
    chunkBytes = 0,
    delayMs = 0,
  }: { chunkBytes?: number; delayMs?: number } = {},
): Promise<void> {
  const bytes = Buffer.from(text, 'utf8');
  const size = chunkBytes > 0 ? chunkBytes : bytes.length;
  for (let i = 0; i < bytes.length; i += size) {
    if (res.destroyed) return;
    res.write(bytes.subarray(i, i + size));
    if (delayMs > 0) await sleep(delayMs);
  }
}

// Một khung SSE theo dạng FastAPI/ai-api gửi.
export const sseFrame = (event: string, data: unknown) =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
