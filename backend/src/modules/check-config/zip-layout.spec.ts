import * as zlib from 'zlib';
import { makeZip } from '../../../test/helpers/make-zip';
import { inspectStarter, inspectTestGroup, LayoutError } from './zip-layout';
import { ZipError } from './zip-reader';

const LIMITS = { maxEntries: 2000, maxUncompressedBytes: 20_971_520 };

const errorOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error;
  }
  return null;
};

describe('inspectStarter', () => {
  const files = (n: number) =>
    makeZip(
      Object.fromEntries(
        Array.from({ length: n }, (_, i) => [`initial/f${i}.h`, '']),
      ),
    );

  it('counts the files', () => {
    const zip = makeZip({
      'initial/': '',
      'initial/main.cpp': 'int main() {}',
      'initial/charging.h': '',
      '__MACOSX/initial/._main.cpp': '',
    });
    expect(inspectStarter(zip, LIMITS)).toEqual({ fileCount: 2 });
  });

  it('accepts 200 files and rejects 201', () => {
    expect(inspectStarter(files(200), LIMITS)).toEqual({ fileCount: 200 });
    expect(errorOf(() => inspectStarter(files(201), LIMITS))).toBeInstanceOf(
      LayoutError,
    );
  });

  it.each([
    [{ a: '', 'a/b': '' }, 'a'],
    [{ 'initial/lib/x.h': '', 'initial/lib': '' }, 'initial/lib'],
  ])('rejects a path that is both a file and a folder: %j', (entries, path) => {
    const error = errorOf(() =>
      inspectStarter(makeZip(entries as Record<string, string>), LIMITS),
    );
    expect(error).toBeInstanceOf(LayoutError);
    expect(error.message).toContain(`"${path}"`);
  });

  it('accepts a file whose name starts like a folder', () => {
    const zip = makeZip({ lib: '', 'lib.h': '', 'lib2/x.h': '' });
    expect(inspectStarter(zip, LIMITS)).toEqual({ fileCount: 3 });
  });
});

describe('inspectTestGroup', () => {
  const inspect = (
    entries: Record<string, string>,
    kind: 'io' | 'driver' = 'io',
  ) => inspectTestGroup(makeZip(entries), kind, LIMITS);

  it('returns the sorted case names and the declared size of an io group', () => {
    expect(
      inspect({
        'cases/usage/expected': '',
        'cases/usage/exit_code': '119\n',
        'cases/sample/args': `input.txt "hai từ"\n`,
        'cases/sample/input.txt': 'abc',
        'cases/sample/input': 'xy',
        'cases/sample/expected': 'ok\n',
      }),
    ).toEqual({
      caseNames: ['sample', 'usage'],
      uncompressedSize: 4 + Buffer.byteLength('input.txt "hai từ"\n') + 8,
    });
  });

  const lines = (n: number) => Array(n).fill('a').join(' ');
  const withFile = (name: string, content: string) => ({
    'cases/c1/expected': '',
    [`cases/c1/${name}`]: content,
  });

  it.each([
    ['16 arguments', withFile('args', lines(16))],
    [
      '1024 bytes with the newline',
      withFile('args', 'a'.repeat(1022) + '\r\n'),
    ],
    ['exit code 007 with a newline', withFile('exit_code', '007\r\n')],
    ['an empty args file', withFile('args', '')],
  ])('accepts %s', (_, entries) => {
    expect(inspect(entries).caseNames).toEqual(['c1']);
  });

  it.each<[string, Record<string, string>, string]>([
    ['a missing expected', { 'cases/c1/input': 'x' }, 'c1'],
    ['an unknown file', withFile('out', 'x'), 'c1'],
    ['a nested file', withFile('input/x', 'x'), 'c1'],
    ['a case name with a space', { 'cases/a b/expected': '' }, 'a b'],
    ['two lines of args', withFile('args', 'a\nb\n'), 'c1'],
    ['17 arguments', withFile('args', lines(17)), 'c1'],
    ['1025 bytes of args', withFile('args', 'a'.repeat(1025)), 'c1'],
    [
      '1024 bytes of args plus a newline',
      withFile('args', 'a'.repeat(1024) + '\n'),
      'c1',
    ],
    ['a NUL byte in args', withFile('args', 'a\0b'), 'c1'],
    ['an unclosed quote in args', withFile('args', `'a`), 'c1'],
    ['a backslash in args', withFile('args', 'a\\b'), 'c1'],
    [
      'a backslash inside single quotes in args',
      withFile('args', `'a\\b'`),
      'c1',
    ],
    ['exit code 120', withFile('exit_code', '120'), 'c1'],
    ['exit code 300', withFile('exit_code', '300'), 'c1'],
    ['exit code -1', withFile('exit_code', '-1'), 'c1'],
    ['exit code abc', withFile('exit_code', 'abc'), 'c1'],
    ['exit code 0001', withFile('exit_code', '0001'), 'c1'],
    ['an exit code with a BOM', withFile('exit_code', '\ufeff1'), 'c1'],
    ['an exit code after a space', withFile('exit_code', ' 1'), 'c1'],
    ['an exit code with two newlines', withFile('exit_code', '1\n\n'), 'c1'],
    ['an empty exit code', withFile('exit_code', ''), 'c1'],
    ['a huge exit code file', withFile('exit_code', ' '.repeat(5000)), 'c1'],
    [
      'an expected above 1 MiB',
      { 'cases/c1/expected': 'x'.repeat(1024 * 1024 + 1) },
      'c1',
    ],
    [
      'src/ in an io group',
      { 'cases/c1/expected': '', 'src/driver.cpp': '' },
      'src/driver.cpp',
    ],
    ['a file outside cases/', { 'readme.txt': '' }, 'readme.txt'],
  ])('rejects %s and names it', (_, entries, named) => {
    const error = errorOf(() => inspect(entries));
    expect(error).toBeInstanceOf(LayoutError);
    expect(error.message).toContain(named);
  });

  it('accepts 1 to 200 cases', () => {
    const cases = (n: number) =>
      Object.fromEntries(
        Array.from({ length: n }, (_, i) => [`cases/c${i}/expected`, '']),
      );
    expect(inspect(cases(200)).caseNames).toHaveLength(200);
    expect(errorOf(() => inspect(cases(201)))).toBeInstanceOf(LayoutError);
    expect(errorOf(() => inspect({}))).toBeInstanceOf(LayoutError);
  });

  it('requires flat src/ files and forbids args in a driver group', () => {
    const ok = { 'src/driver.cpp': 'int main() {}', 'cases/c1/expected': '' };
    expect(inspect(ok, 'driver').caseNames).toEqual(['c1']);
    for (const bad of [
      { 'cases/c1/expected': '' },
      { ...ok, 'cases/c1/args': 'x' },
      { ...ok, 'src/a/b.cpp': '' },
    ]) {
      expect(errorOf(() => inspect(bad, 'driver'))).toBeInstanceOf(LayoutError);
    }
  });

  it('lets zip errors through', () => {
    expect(errorOf(() => inspect({ '../x': '' }))).toBeInstanceOf(ZipError);
  });

  it('does not inflate a large body shared by many small entries', () => {
    // Khối deflate rỗng: đầu ra 0 byte nên trần đầu ra không bao giờ chạm tới.
    const body = Buffer.concat([
      ...Array(40_000).fill(Buffer.from([0, 0, 0, 0xff, 0xff])),
      Buffer.from([1, 0, 0, 0xff, 0xff]),
    ]);
    const entries: Record<string, string | Buffer> = {
      'cases/c0/args': body,
      'cases/c0/expected': '',
    };
    for (let i = 1; i < 200; i++) {
      entries[`cases/c${i}/args`] = '';
      entries[`cases/c${i}/expected`] = '';
    }
    const zip = makeZip(entries, { method: 0 });
    // Mọi mục args trỏ tới cùng một thân nén nằm ở offset 0.
    let at = zip.readUInt32LE(zip.length - 6);
    for (let i = 0; i < 400; i++) {
      const nameLength = zip.readUInt16LE(at + 28);
      if (zip.toString('latin1', at, at + 46 + nameLength).endsWith('/args')) {
        zip.writeUInt16LE(8, at + 10);
        zip.writeUInt32LE(body.length, at + 20);
        zip.writeUInt32LE(0, at + 24);
        zip.writeUInt32LE(0, at + 42);
      }
      at += 46 + nameLength;
    }
    const inflate = jest.spyOn(zlib, 'inflateRawSync');
    try {
      const error = errorOf(() => inspectTestGroup(zip, 'io', LIMITS));
      const bytesIn = inflate.mock.calls.reduce(
        (sum, [data]) => sum + (data as Buffer).length,
        0,
      );
      expect(bytesIn).toBe(0);
      expect(error).toBeInstanceOf(LayoutError);
    } finally {
      inflate.mockRestore();
    }
  });
});
