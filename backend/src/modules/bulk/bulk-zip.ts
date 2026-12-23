import {
  listZip,
  readEntry,
  ZipEntry,
  ZipError,
  ZipLimits,
} from '../check-config/zip-reader';

// Zip bài nộp cả lớp: mỗi thư mục cấp một là bài của một sinh viên. Đọc trong bộ nhớ, không ghi đĩa.
const MAX_LABEL_LENGTH = 100;

export interface BulkZipLimits extends ZipLimits {
  maxFileBytes: number;
  maxStudents: number;
}

export class BulkZipError extends Error {
  constructor(
    readonly code: 'invalid_zip' | 'zip_limits_exceeded' | 'no_student_folders',
    message: string,
  ) {
    super(message);
  }
}

export type SkipReason =
  | 'no_files'
  | 'file_too_large'
  | 'duplicate_file'
  | 'too_many_students'
  | 'label_too_long';

export interface StudentFolder {
  label: string;
  files: { name: string; content: Buffer }[];
  skipReason: SkipReason | null;
}

export function readClassZip(
  zip: Buffer,
  submitFiles: string[],
  limits: BulkZipLimits,
): StudentFolder[] {
  try {
    return readFolders(zip, submitFiles, limits);
  } catch (error) {
    if (!(error instanceof ZipError)) throw error;
    const overLimit = ['too_many_entries', 'too_large'].includes(error.reason);
    throw new BulkZipError(
      overLimit ? 'zip_limits_exceeded' : 'invalid_zip',
      error.message,
    );
  }
}

function readFolders(
  zip: Buffer,
  submitFiles: string[],
  limits: BulkZipLimits,
): StudentFolder[] {
  const folders = groupByFolder(
    listZip(zip, limits, { unicodeNames: true, directories: true }),
  );
  if (folders.length === 0) {
    throw new BulkZipError(
      'no_student_folders',
      'Zip không có thư mục bài nộp nào: mỗi sinh viên cần một thư mục ở cấp một',
    );
  }

  let total = 0;
  let students = 0;
  return folders.map(([label, entries]) => {
    const skip = (skipReason: SkipReason) => ({
      label: shorten(label),
      files: [],
      skipReason,
    });
    // Thư mục không có file nào không phải bài của ai, nên không chiếm chỗ trong giới hạn.
    if (entries.some(isFile)) students += 1;
    if ([...label].length > MAX_LABEL_LENGTH) return skip('label_too_long');
    if (!entries.some(isFile)) return skip('no_files');
    if (students > limits.maxStudents) return skip('too_many_students');

    const wanted = entries.filter((entry) =>
      submitFiles.includes(baseName(entry)),
    );
    if (new Set(wanted.map(baseName)).size < wanted.length) {
      return skip('duplicate_file');
    }
    const files: StudentFolder['files'] = [];
    for (const name of submitFiles) {
      const entry = wanted.find((item) => baseName(item) === name);
      if (!entry) return skip('no_files');
      const content = readFile(zip, entry, limits.maxFileBytes);
      if (!content) return skip('file_too_large');
      // Cỡ khai trong mục lục có thể nói dối, nên đếm byte thật.
      total += content.length;
      if (total > limits.maxUncompressedBytes) {
        throw new ZipError('too_large');
      }
      if (content.length === 0) return skip('no_files');
      files.push({ name, content });
    }
    return { label, files, skipReason: null };
  });
}

const isFile = (entry: ZipEntry) => !entry.name.endsWith('/');
const baseName = (entry: ZipEntry) => entry.name.split('/').pop();

// Chỉ gộp khi trùng trọn tên: cắt rồi gộp có thể trộn bài của hai sinh viên.
function groupByFolder(entries: ZipEntry[]): [string, ZipEntry[]][] {
  const folders = new Map<string, ZipEntry[]>();
  for (const entry of entries) {
    const parts = entry.name.split('/');
    if (parts.length < 2 || parts[0].startsWith('.')) continue;
    const label = parts[0].normalize('NFC').trim();
    if (!folders.has(label)) folders.set(label, []);
    // Thư mục rỗng hoặc chỉ có file ẩn vẫn được nêu tên, với lý do `no_files`.
    if (parts.some((part) => part.startsWith('.'))) continue;
    folders.get(label).push(entry);
  }
  return [...folders].sort(([a], [b]) => (a < b ? -1 : 1));
}

function shorten(label: string): string {
  const chars = [...label];
  return chars.length > MAX_LABEL_LENGTH
    ? `${chars.slice(0, MAX_LABEL_LENGTH).join('')}…`
    : label;
}

// null khi nội dung thật dài hơn giới hạn.
function readFile(
  zip: Buffer,
  entry: ZipEntry,
  maxBytes: number,
): Buffer | null {
  if (entry.size > maxBytes) return null;
  try {
    return readEntry(zip, entry, maxBytes);
  } catch (error) {
    if (error instanceof ZipError && error.reason === 'too_large') return null;
    throw error;
  }
}
