import { Response } from 'express';

// Đầu ra SSE tối thiểu cho ChatStreamService: logic nghiệp vụ không biết Express.
export interface SseSink {
  open(): void;
  send(event: string, data: unknown): void;
  end(): void;
  onClose(cb: () => void): void;
  readonly closed: boolean;
}

// Trình duyệt ngắt được phát hiện trên `res` (không phải `req`: request đã đọc xong
// body nên `req` không bắn 'close' khi client ngắt, spike backend.md B6).
export function expressSseSink(res: Response): SseSink {
  const listeners: Array<() => void> = [];
  res.on('close', () => {
    if (!res.writableFinished) listeners.forEach((cb) => cb());
  });
  return {
    open() {
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();
    },
    send(event, data) {
      if (!res.destroyed) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    },
    end() {
      if (!res.writableEnded) res.end();
    },
    onClose(cb) {
      listeners.push(cb);
    },
    get closed() {
      return res.destroyed;
    },
  };
}
