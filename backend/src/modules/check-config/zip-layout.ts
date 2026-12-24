import { FILE_NAME_RE } from './check-rules';
import { CompileCommandError, splitArgs } from './compile-command';
import {
  listZip,
  readEntry,
  ZipEntry,
  ZipError,
  ZipLimits,
} from './zip-reader';

// Bố cục file khung và nhóm test theo luật C6 (hợp đồng M4).
const MAX_STARTER_FILES = 200;
const MAX_CASES = 200;
const MAX_EXPECTED_BYTES = 1_048_576;
const MAX_ARGS_BYTES = 1024;
const MAX_ARGS = 16;
const MAX_EXIT_CODE = 119;
const MAX_EXIT_CODE_BYTES = 5; // ba chữ số và \r\n

export class LayoutError extends Error {}

export function inspectStarter(
  data: Buffer,
  limits: ZipLimits,
): { fileCount: number } {
  // Bỏ thư mục gốc duy nhất (runner làm lúc giải nén) không đổi số file.
  const names = listZip(data, limits).map((entry) => entry.name);
  const fileCount = names.length;
  if (fileCount > MAX_STARTER_FILES) {
    throw new LayoutError(`File khung có quá ${MAX_STARTER_FILES} file`);
  }
  const clash = names.find((name) =>
    names.some((other) => other.startsWith(`${name}/`)),
  );
  if (clash !== undefined) {
    throw new LayoutError(`"${clash}" vừa là file vừa là thư mục`);
  }
  return { fileCount };
}

export function inspectTestGroup(
  data: Buffer,
  kind: 'io' | 'driver',
  limits: ZipLimits,
): { caseNames: string[]; uncompressedSize: number } {
  const entries = listZip(data, limits);
  const cases = new Map<string, Map<string, ZipEntry>>();
  let sourceCount = 0;

  for (const entry of entries) {
    const parts = entry.name.split('/');
    if (kind === 'driver' && parts[0] === 'src' && parts.length === 2) {
      sourceCount++;
      continue;
    }
    if (parts[0] !== 'cases' || parts.length < 3) {
      throw new LayoutError(`"${entry.name}" không đúng chỗ`);
    }
    const [, caseName, file] = parts;
    if (!FILE_NAME_RE.test(caseName)) {
      throw new LayoutError(`cases/${caseName}: tên case không hợp lệ`);
    }
    if (parts.length > 3) {
      throw new LayoutError(`cases/${caseName}: không nhận thư mục con`);
    }
    if (!cases.has(caseName)) cases.set(caseName, new Map());
    cases.get(caseName).set(file, entry);
  }

  if (kind === 'driver' && sourceCount === 0) {
    throw new LayoutError('Nhóm driver cần ít nhất một file trong src/');
  }
  if (cases.size === 0) throw new LayoutError('Không có case nào trong cases/');
  if (cases.size > MAX_CASES) {
    throw new LayoutError(`Có quá ${MAX_CASES} case`);
  }
  for (const [name, files] of cases) {
    const problem = findCaseProblem(data, kind, files);
    if (problem) throw new LayoutError(`cases/${name}: ${problem}`);
  }
  return {
    caseNames: [...cases.keys()].sort(),
    uncompressedSize: entries.reduce((sum, entry) => sum + entry.size, 0),
  };
}

function findCaseProblem(
  data: Buffer,
  kind: 'io' | 'driver',
  files: Map<string, ZipEntry>,
): string | null {
  for (const file of files.keys()) {
    const known =
      ['expected', 'args', 'exit_code'].includes(file) ||
      file.startsWith('input');
    if (!known) return `file "${file}" không được hỗ trợ`;
  }
  const expected = files.get('expected');
  if (!expected) return 'thiếu file expected';
  if (expected.size > MAX_EXPECTED_BYTES) return 'expected lớn hơn 1 MiB';

  const args = files.get('args');
  if (args && kind === 'driver') return 'nhóm driver không dùng args';
  return (
    (args && findArgsProblem(data, args)) ??
    (files.has('exit_code')
      ? findExitCodeProblem(data, files.get('exit_code'))
      : null)
  );
}

function findArgsProblem(data: Buffer, entry: ZipEntry): string | null {
  const text = readText(data, entry, MAX_ARGS_BYTES);
  if (text === undefined || text.includes('\0')) {
    return `args phải là chữ UTF-8, tối đa ${MAX_ARGS_BYTES} byte`;
  }
  const line = text.replace(/\r?\n$/, '');
  if (/[\r\n]/.test(line)) return 'args phải nằm trên một dòng';
  try {
    if (splitArgs(line).length > MAX_ARGS) {
      return `args có quá ${MAX_ARGS} đối số`;
    }
  } catch (error) {
    if (!(error instanceof CompileCommandError)) throw error;
    return `args: ${error.message}`;
  }
  return null;
}

function findExitCodeProblem(data: Buffer, entry: ZipEntry): string | null {
  const text = readText(data, entry, MAX_EXIT_CODE_BYTES);
  if (
    !/^[0-9]{1,3}(\r?\n)?$/.test(text ?? '') ||
    Number(text) > MAX_EXIT_CODE
  ) {
    return `exit_code phải là số nguyên từ 0 đến ${MAX_EXIT_CODE}`;
  }
  return null;
}

// undefined khi file dài quá giới hạn hoặc không phải UTF-8.
function readText(
  data: Buffer,
  entry: ZipEntry,
  maxBytes: number,
): string | undefined {
  let bytes: Buffer;
  try {
    bytes = readEntry(data, entry, maxBytes);
  } catch (error) {
    if (error instanceof ZipError && error.reason === 'too_large') {
      return undefined;
    }
    throw error;
  }
  const text = bytes.toString('utf8');
  return Buffer.from(text).equals(bytes) ? text : undefined;
}
