import { readContractFixture } from '../../../test/helpers/contract-fixtures';
import { SseEvent, SseParser } from './sse-parser';

const F5 = readContractFixture('ai-contract/answer-stream.sse');
const NAMES = ['step', 'step', 'delta', 'delta', 'step', 'final', 'memory'];

const parseAll = (chunks: string[]): SseEvent[] => {
  const parser = new SseParser();
  return chunks.flatMap((c) => parser.push(c));
};

const splitEverywhere = (text: string) =>
  Array.from({ length: text.length + 1 }, (_, i) => [
    text.slice(0, i),
    text.slice(i),
  ]);

describe('SseParser', () => {
  it('reads the 7 events of the contract fixture in order, skipping the ping', () => {
    const events = parseAll([F5]);
    expect(events.map((e) => e.event)).toEqual(NAMES);
    const final = events.find((e) => e.event === 'final');
    const finalFrame = F5.split('\n\n')
      .find((f) => f.startsWith('event: final'))!
      .split('\n')[1]
      .slice('data: '.length);
    expect(JSON.parse(final!.data)).toEqual(JSON.parse(finalFrame));
    expect(JSON.parse(final!.data).citations[0].sectionNo).toBe('3.1');
  });

  it.each([
    ['LF', F5],
    ['CRLF', F5.replace(/\n/g, '\r\n')],
    // Một `\r` cuối stream phải chờ byte sau; thêm `\n` để khung cuối đủ.
    ['CR', F5.replace(/\n/g, '\r') + '\n'],
  ])(
    'gives the same 7 events when %s input is cut at every position',
    (_n, text) => {
      for (const parts of splitEverywhere(text)) {
        const events = parseAll(parts);
        expect(events.map((e) => e.event)).toEqual(NAMES);
        expect(events.map((e) => e.data)).toEqual(
          parseAll([text]).map((e) => e.data),
        );
      }
    },
  );

  it('reads the retrieval fixture the same way when cut at every position', () => {
    const f9 = readContractFixture('ai-contract/answer-stream-retrieval.sse');
    const whole = parseAll([f9]);
    expect(whole.map((e) => e.event)).toEqual([
      'step',
      'step',
      'step',
      'step',
      'delta',
      'delta',
      'step',
      'final',
    ]);
    expect(JSON.parse(whole.at(-1)!.data).retrieval.unitRefs).toHaveLength(4);
    for (const parts of splitEverywhere(f9)) {
      expect(parseAll(parts)).toEqual(whole);
    }
  });

  it('waits for the next chunk when a chunk ends with a lone CR', () => {
    const parser = new SseParser();
    expect(parser.push('event: step\r')).toEqual([]);
    expect(parser.push('\ndata: {"a":1}\r\n\r')).toEqual([]);
    expect(parser.push('\n')).toEqual([{ event: 'step', data: '{"a":1}' }]);
  });

  it('strips exactly one space after the colon', () => {
    expect(parseAll(['data:{"a":1}\n\n'])[0].data).toBe('{"a":1}');
    expect(parseAll(['data: {"a":1}\n\n'])[0].data).toBe('{"a":1}');
    expect(parseAll(['data:  x\n\n'])[0].data).toBe(' x');
  });

  it('joins several data lines with a newline', () => {
    expect(parseAll(['data: a\ndata: b\n\n'])).toEqual([
      { event: 'message', data: 'a\nb' },
    ]);
  });

  it('drops a frame without data and a trailing unterminated frame', () => {
    expect(parseAll(['event: step\n\n'])).toEqual([]);
    expect(parseAll(['event: step\ndata: {}\n'])).toEqual([]);
  });

  it('ignores id, retry and unknown fields', () => {
    expect(
      parseAll(['id: 5\nretry: 100\nfoo: bar\nevent: delta\ndata: {}\n\n']),
    ).toEqual([{ event: 'delta', data: '{}' }]);
  });

  it('treats a line without a colon as a field name with an empty value', () => {
    expect(parseAll(['data\n\n'])).toEqual([{ event: 'message', data: '' }]);
  });

  it('keeps a multibyte character cut between two chunks intact (stream decoder)', () => {
    const bytes = Buffer.from('event: delta\ndata: {"text":"Tiếng Việt"}\n\n');
    const cut = bytes.indexOf(Buffer.from('ệ')) + 1; // giữa ba byte của "ệ"
    const decoder = new TextDecoder('utf-8');
    const parser = new SseParser();
    const events = [
      ...parser.push(decoder.decode(bytes.subarray(0, cut), { stream: true })),
      ...parser.push(decoder.decode(bytes.subarray(cut), { stream: true })),
    ];
    expect(JSON.parse(events[0].data).text).toBe('Tiếng Việt');
  });

  it('parses FastAPI-style JSON (spaces, escapes) into the same value', () => {
    const events = parseAll([
      'event: delta\ndata: {"text": "Theo m\\u1ee5c 3.1"}\n\n',
    ]);
    expect(JSON.parse(events[0].data)).toEqual({ text: 'Theo mục 3.1' });
  });
});
