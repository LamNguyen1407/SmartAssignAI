export interface SseEvent {
  event: string;
  data: string;
}

const LINE_END = /\r\n|\n|\r/;

// Bộ tách khung SSE thuần theo đoạn "Khung SSE" của K6 (chỉ mục M1). Nhận chuỗi
// đã giải mã (ký tự nhiều byte không bị cắt), trả các khung đã đủ.
export class SseParser {
  private buffer = '';
  private event = '';
  private data: string[] = [];

  push(chunk: string): SseEvent[] {
    this.buffer += chunk;
    const events: SseEvent[] = [];
    for (;;) {
      const match = LINE_END.exec(this.buffer);
      if (!match) break;
      const end = match.index + match[0].length;
      // `\r` ở cuối chunk: chưa biết có `\n` theo sau không.
      if (match[0] === '\r' && end === this.buffer.length) break;
      const line = this.buffer.slice(0, match.index);
      this.buffer = this.buffer.slice(end);
      const emitted = this.line(line);
      if (emitted) events.push(emitted);
    }
    return events;
  }

  private line(line: string): SseEvent | null {
    if (line === '') {
      const emitted =
        this.data.length > 0
          ? { event: this.event || 'message', data: this.data.join('\n') }
          : null;
      this.event = '';
      this.data = [];
      return emitted;
    }
    if (line.startsWith(':')) return null;
    const colon = line.indexOf(':');
    const name = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (name === 'event') this.event = value;
    else if (name === 'data') this.data.push(value);
    return null;
  }
}
