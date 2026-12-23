import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { makeZip } from '../../../test/helpers/make-zip';
import { listZip, readEntry, ZipError } from './zip-reader';

const LIMITS = { maxEntries: 2000, maxUncompressedBytes: 20_971_520 };
const EOCD_SIZE = 22;

const reasonOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof ZipError ? error.reason : error;
  }
  return null;
};
const listReason = (zip: Buffer) => reasonOf(() => listZip(zip, LIMITS));
const names = (zip: Buffer) => listZip(zip, LIMITS).map((entry) => entry.name);

// Sửa EOCD của một zip hợp lệ (không có comment nên EOCD là 22 byte cuối).
const patchEocd = (zip: Buffer, patch: (eocd: Buffer) => void) => {
  const copy = Buffer.from(zip);
  patch(copy.subarray(copy.length - EOCD_SIZE));
  return copy;
};
const centralOffset = (zip: Buffer) => zip.readUInt32LE(zip.length - 6);

describe('listZip', () => {
  it('lists files, skipping directories and macOS junk', () => {
    const zip = makeZip({
      'x/': '',
      'x/a b.txt': 'a',
      '__MACOSX/._a': 'junk',
      'x/.DS_Store': 'junk',
    });
    expect(names(zip)).toEqual(['x/a b.txt']);
  });

  it('accepts a zip with an archive comment', () => {
    const zip = patchEocd(makeZip({ a: '1' }), (eocd) =>
      eocd.writeUInt16LE(5, 20),
    );
    expect(names(Buffer.concat([zip, Buffer.from('hello')]))).toEqual(['a']);
  });

  it('reads a zip written by the system zip tool', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-'));
    try {
      fs.mkdirSync(path.join(dir, 'initial'));
      fs.writeFileSync(
        path.join(dir, 'initial', 'main.cpp'),
        'int x;\n'.repeat(50),
      );
      try {
        execFileSync('zip', ['-qr', 'out.zip', 'initial'], { cwd: dir });
      } catch (error) {
        if (error.code === 'ENOENT') return; // máy không có lệnh zip
        throw error;
      }
      const zip = fs.readFileSync(path.join(dir, 'out.zip'));
      const [entry] = listZip(zip, LIMITS);
      expect(entry.name).toBe('initial/main.cpp');
      expect(readEntry(zip, entry, 1024).toString()).toBe(
        'int x;\n'.repeat(50),
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ['two bytes', Buffer.from('PK')],
    ['an empty buffer', Buffer.alloc(0)],
    [
      'a central directory cut in the middle',
      (() => {
        const zip = makeZip({ 'a.txt': '1', 'b.txt': '2' });
        const cut = centralOffset(zip) + 60;
        return Buffer.concat([
          zip.subarray(0, cut),
          zip.subarray(zip.length - EOCD_SIZE),
        ]);
      })(),
    ],
    [
      'a central directory outside the buffer',
      patchEocd(makeZip({ a: '1' }), (eocd) =>
        eocd.writeUInt32LE(0x7fffffff, 16),
      ),
    ],
    [
      'an entry count larger than the central directory',
      patchEocd(makeZip({ a: '1' }), (eocd) => eocd.writeUInt16LE(3, 10)),
    ],
    [
      'an entry hidden from the entry count',
      patchEocd(makeZip({ a: '1', '../b': '2' }), (eocd) =>
        eocd.writeUInt16LE(1, 10),
      ),
    ],
    [
      'a name length running past the central directory',
      (() => {
        const zip = makeZip({ a: '1' });
        zip.writeUInt16LE(0xfff0, centralOffset(zip) + 28);
        return zip;
      })(),
    ],
  ])('rejects %s as not_a_zip', (_, zip) => {
    expect(listReason(zip)).toBe('not_a_zip');
  });

  it.each(['../x', '/etc/x', 'a\\x', 'a/../../x', 'a/./x', 'a//x', 'đề/x'])(
    'rejects the path %s',
    (name) => {
      expect(listReason(makeZip({ ok: '1', [name]: 'x' }))).toBe('unsafe_path');
    },
  );

  it('rejects symlinks, encrypted entries and duplicate names', () => {
    expect(listReason(makeZip({ a: '/etc' }, { symlinks: ['a'] }))).toBe(
      'symlink',
    );
    expect(listReason(makeZip({ a: 'x' }, { encrypted: ['a'] }))).toBe(
      'encrypted',
    );
    const zip = makeZip({ 'one.txt': '1', 'two.txt': '2' });
    const twice = Buffer.from(
      zip.toString('latin1').replaceAll('two.txt', 'one.txt'),
      'latin1',
    );
    expect(listReason(twice)).toBe('duplicate_path');
  });

  it('rejects other compression methods', () => {
    const zip = makeZip({ a: '1' });
    zip.writeUInt16LE(14, centralOffset(zip) + 10);
    expect(listReason(zip)).toBe('unsupported_compression');
  });

  it('accepts 2000 entries and rejects 2001', () => {
    const many = (n: number) =>
      makeZip(
        Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}`, ''])),
        { method: 0 },
      );
    expect(names(many(2000))).toHaveLength(2000);
    expect(listReason(many(2001))).toBe('too_many_entries');
  });

  it('rejects a declared total above the limit', () => {
    const zip = makeZip(
      { a: '1', b: '2' },
      { declaredSize: { b: 30 * 1024 * 1024 } },
    );
    expect(listReason(zip)).toBe('too_large');
  });

  it('rejects zip64 markers in the end record and in an entry', () => {
    const inEocd = patchEocd(makeZip({ a: '1' }), (eocd) =>
      eocd.writeUInt16LE(0xffff, 10),
    );
    expect(listReason(inEocd)).toBe('zip64');
    const inEntry = makeZip({ a: '1' }, { declaredSize: { a: 0xffffffff } });
    expect(listReason(inEntry)).toBe('zip64');
  });
});

describe('listZip with unicodeNames', () => {
  const list = (zip: Buffer) => listZip(zip, LIMITS, { unicodeNames: true });
  const NAME = 'Nguyễn Văn Mẫu (2)/charging.cpp';

  it('reads UTF-8 names, with or without the UTF-8 flag', () => {
    const zip = makeZip({ [NAME]: 'int a;', '__MACOSX/đề/._a': 'junk' });
    const unflagged = Buffer.from(zip);
    unflagged.writeUInt16LE(0, centralOffset(zip) + 8);
    for (const data of [zip, unflagged]) {
      const entries = list(data);
      expect(entries.map((entry) => entry.name)).toEqual([NAME]);
      expect(readEntry(data, entries[0], 100).toString()).toBe('int a;');
    }
  });

  it('still refuses them without the option', () => {
    expect(listReason(makeZip({ [NAME]: 'int a;' }))).toBe('unsafe_path');
  });

  it.each([
    '../x',
    'sv/../x',
    'sv/./x',
    '/abs/x',
    'a//b',
    'sv/a\\b.cpp',
    'C:/x',
    'sv/a\u0000.cpp',
    'sv/a\u202e.cpp',
    `${'a'.repeat(256)}/x`,
  ])('rejects the path %j', (name) => {
    expect(reasonOf(() => list(makeZip({ ok: '1', [name]: 'x' })))).toBe(
      'unsafe_path',
    );
  });

  it('accepts a part of 255 characters', () => {
    const name = `${'ễ'.repeat(255)}/x`;
    expect(list(makeZip({ [name]: '1' }))[0].name).toBe(name);
  });

  it('rejects a name that is not UTF-8', () => {
    const zip = makeZip({ 'abc/x.cpp': '1' });
    zip[centralOffset(zip) + 46] = 0xff;
    expect(reasonOf(() => list(zip))).toBe('unsafe_path');
  });
});

describe('readEntry', () => {
  it.each([0, 8] as const)('limits the output with method %d', (method) => {
    const zip = makeZip(
      { a: 'x'.repeat(2000) },
      { method, declaredSize: { a: 10 } },
    );
    const [entry] = listZip(zip, LIMITS);
    expect(readEntry(zip, entry, 2000)).toHaveLength(2000);
    expect(reasonOf(() => readEntry(zip, entry, 1999))).toBe('too_large');
  });

  it('rejects offsets, lengths and data that do not fit', () => {
    const zip = makeZip({ a: 'hello' });
    const [entry] = listZip(zip, LIMITS);
    const reason = (change: object, data = zip) =>
      reasonOf(() => readEntry(data, { ...entry, ...change }, 1024));
    expect(reason({ localHeaderOffset: zip.length + 10 })).toBe('not_a_zip');
    expect(reason({ localHeaderOffset: 3 })).toBe('not_a_zip');
    expect(reason({ compressedSize: zip.length })).toBe('not_a_zip');
    const corrupt = Buffer.from(zip);
    corrupt.fill(0xff, 31, 31 + entry.compressedSize);
    expect(reason({}, corrupt)).toBe('not_a_zip');
  });
});
