import { makeZip } from '../../../test/helpers/make-zip';
import {
  BulkZipError,
  BulkZipLimits,
  readClassZip,
  StudentFolder,
} from './bulk-zip';

const KB = 1024;
const MB = 1024 * KB;
const LIMITS: BulkZipLimits = {
  maxEntries: 2000,
  maxUncompressedBytes: 50 * MB,
  maxFileBytes: MB,
  maxStudents: 200,
};
const FILE = 'charging.cpp';

const read = (zip: Buffer, limits: Partial<BulkZipLimits> = {}) =>
  readClassZip(zip, [FILE], { ...LIMITS, ...limits });
const codeOf = (zip: Buffer, limits: Partial<BulkZipLimits> = {}) => {
  try {
    read(zip, limits);
  } catch (error) {
    return error instanceof BulkZipError ? error.code : error;
  }
  return null;
};
// Nội dung đổi thành chữ cho dễ so.
const show = ({ label, files, skipReason }: StudentFolder) => ({
  label,
  files: files.map(({ name, content }) => [name, content.toString()]),
  skipReason,
});
const skipped = (label: string, skipReason: string) => ({
  label,
  files: [],
  skipReason,
});

describe('readClassZip', () => {
  it('reads one submission per top folder, however deep the file is', () => {
    const zip = makeZip({
      'sv-02/src/charging.cpp': 'int b;',
      '0000001_Sinh_Vien_Mau/charging.cpp': 'int a;',
    });
    expect(read(zip).map(show)).toEqual([
      {
        label: '0000001_Sinh_Vien_Mau',
        files: [[FILE, 'int a;']],
        skipReason: null,
      },
      { label: 'sv-02', files: [[FILE, 'int b;']], skipReason: null },
    ]);
  });

  it('ignores junk and files that are not to be submitted', () => {
    const zip = makeZip({
      '__MACOSX/sv-02/._charging.cpp': 'junk',
      'sv-02/.DS_Store': 'junk',
      'sv-02/.git/charging.cpp': 'junk',
      '.hidden/charging.cpp': 'junk',
      'readme.txt': 'junk',
      'charging.cpp': 'junk',
      'sv-02/notes.txt': 'junk',
      'sv-02/charging.cpp': 'int b;',
    });
    expect(read(zip).map(show)).toEqual([
      { label: 'sv-02', files: [[FILE, 'int b;']], skipReason: null },
    ]);
  });

  it('skips folders without the file, with an empty one or with two of them', () => {
    const zip = makeZip({
      'sv-03/main.cpp': 'x',
      'sv-04/a/charging.cpp': 'x',
      'sv-04/b/charging.cpp': 'y',
      'sv-05/charging.cpp': '',
    });
    expect(read(zip).map(show)).toEqual([
      skipped('sv-03', 'no_files'),
      skipped('sv-04', 'duplicate_file'),
      skipped('sv-05', 'no_files'),
    ]);
  });

  it('names the folders that hold nothing or only hidden files', () => {
    const zip = makeZip({
      'sv-01/': '',
      'sv-01/charging.cpp': 'int a;',
      'sv-02/': '',
      'sv-03/.git/config': 'x',
      'sv-04/src/': '',
      '.hidden/': '',
      '__MACOSX/': '',
    });
    expect(read(zip).map(show)).toEqual([
      { label: 'sv-01', files: [[FILE, 'int a;']], skipReason: null },
      skipped('sv-02', 'no_files'),
      skipped('sv-03', 'no_files'),
      skipped('sv-04', 'no_files'),
    ]);
  });

  it('needs every file of the submission', () => {
    const zip = makeZip({
      'sv-01/a.h': 'h1',
      'sv-01/a.cpp': 'c1',
      'sv-02/a.cpp': 'c2',
    });
    const folders = readClassZip(zip, ['a.cpp', 'a.h'], LIMITS);
    expect(folders.map(show)).toEqual([
      {
        label: 'sv-01',
        files: [
          ['a.cpp', 'c1'],
          ['a.h', 'h1'],
        ],
        skipReason: null,
      },
      skipped('sv-02', 'no_files'),
    ]);
  });

  it('gives labels in NFC, without spaces around', () => {
    const zip = makeZip({
      [`${'Nguyễn Văn Mẫu'.normalize('NFD')} /charging.cpp`]: 'int a;',
    });
    expect(read(zip)[0].label).toBe('Nguyễn Văn Mẫu');
  });

  it('never merges two folders whose long names start alike', () => {
    const start = 'ễ'.repeat(100);
    const long = makeZip({
      [`${start}a/charging.cpp`]: 'int a;',
      [`${start}b/charging.cpp`]: 'int b;',
    });
    expect(read(long).map(show)).toEqual([
      skipped(`${start}…`, 'label_too_long'),
      skipped(`${start}…`, 'label_too_long'),
    ]);
    // Không đọc nội dung: mục hỏng trong thư mục bị bỏ không làm hỏng cả zip.
    const body = 30 + Buffer.byteLength(`${start}a/charging.cpp`);
    long.fill(0xff, body, body + 4);
    expect(read(long)).toHaveLength(2);

    const exact = makeZip({ [`${start}/charging.cpp`]: 'int a;' });
    expect(read(exact)[0]).toMatchObject({ label: start, skipReason: null });
  });

  it.each([
    ['a path outside', makeZip({ '../evil/charging.cpp': 'x' })],
    ['an absolute path', makeZip({ '/abs/charging.cpp': 'x' })],
    ['a backslash', makeZip({ 'sv\\charging.cpp': 'x' })],
    [
      'an encrypted entry',
      makeZip({ 'sv/charging.cpp': 'x' }, { encrypted: ['sv/charging.cpp'] }),
    ],
    [
      'a symlink',
      makeZip({ 'sv/charging.cpp': 'x' }, { symlinks: ['sv/charging.cpp'] }),
    ],
    ['no zip', Buffer.from('not a zip')],
  ])('answers invalid_zip for %s', (_, zip) => {
    expect(codeOf(zip)).toBe('invalid_zip');
  });

  it('answers invalid_zip when the data of a file is broken', () => {
    const name = 'sv/charging.cpp';
    const zip = makeZip({ [name]: 'int a;' });
    zip.fill(0xff, 30 + name.length, 30 + name.length + 4);
    expect(codeOf(zip)).toBe('invalid_zip');
  });

  it('answers zip_limits_exceeded for too many entries or too much declared content', () => {
    const three = makeZip({ 'a/1': 'x', 'b/1': 'x', 'c/1': 'x' });
    expect(codeOf(three, { maxEntries: 2 })).toBe('zip_limits_exceeded');
    const big = makeZip(
      { 'sv/charging.cpp': 'x' },
      { declaredSize: { 'sv/charging.cpp': 10 * MB } },
    );
    expect(codeOf(big, { maxUncompressedBytes: MB })).toBe(
      'zip_limits_exceeded',
    );
  });

  it('skips a file over the limit, whether it says so or not', () => {
    const zip = makeZip(
      {
        'sv-01/charging.cpp': 'x'.repeat(2 * MB),
        'sv-02/charging.cpp': 'x'.repeat(MB + 1),
        'sv-03/charging.cpp': 'x'.repeat(MB),
        'sv-04/charging.cpp': 'x',
      },
      {
        declaredSize: {
          'sv-01/charging.cpp': 10,
          'sv-04/charging.cpp': MB + 1,
        },
      },
    );
    expect(read(zip).map((folder) => folder.skipReason)).toEqual([
      'file_too_large',
      'file_too_large',
      null,
      'file_too_large',
    ]);
  });

  it('counts the bytes it really read', () => {
    const names = ['a', 'b', 'c'].map((label) => `${label}/charging.cpp`);
    const zip = makeZip(
      Object.fromEntries(names.map((name) => [name, 'x'.repeat(400 * KB)])),
      { declaredSize: Object.fromEntries(names.map((name) => [name, 10])) },
    );
    expect(codeOf(zip, { maxUncompressedBytes: MB })).toBe(
      'zip_limits_exceeded',
    );
    expect(codeOf(zip, { maxUncompressedBytes: 1200 * KB })).toBeNull();
  });

  it('stops at the student limit without reading further', () => {
    const last = 'sv-02/charging.cpp';
    const zip = makeZip({ [last]: 'int b;', 'sv-01/charging.cpp': 'int a;' });
    zip.fill(0xff, 30 + last.length, 30 + last.length + 4);
    expect(read(zip, { maxStudents: 1 }).map(show)).toEqual([
      { label: 'sv-01', files: [[FILE, 'int a;']], skipReason: null },
      skipped('sv-02', 'too_many_students'),
    ]);
    expect(codeOf(zip)).toBe('invalid_zip');
  });

  it('gives no place of the class to an empty folder', () => {
    const zip = makeZip({
      'sv-00/': '',
      'sv-01/charging.cpp': 'int a;',
      'sv-02/.git/config': 'x',
      'sv-03/src/': '',
      'sv-04/main.cpp': 'x',
      'sv-05/charging.cpp': 'int b;',
      'sv-06/': '',
    });
    const reasons = (maxStudents: number) =>
      read(zip, { maxStudents }).map(({ label, skipReason }) => [
        label,
        skipReason,
      ]);
    const upTo = (last: string | null) => [
      ['sv-00', 'no_files'],
      ['sv-01', null],
      ['sv-02', 'no_files'],
      ['sv-03', 'no_files'],
      ['sv-04', 'no_files'],
      ['sv-05', last],
      ['sv-06', 'no_files'],
    ];
    // sv-04 có file nên vẫn tính là một sinh viên.
    expect(reasons(3)).toEqual(upTo(null));
    expect(reasons(2)).toEqual(upTo('too_many_students'));
  });

  it('answers no_student_folders when every file is at the root', () => {
    expect(codeOf(makeZip({ 'charging.cpp': 'int a;' }))).toBe(
      'no_student_folders',
    );
  });
});
