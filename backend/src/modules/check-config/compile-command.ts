import { apiError } from 'src/common/api-error';

// Luật C7 của hợp đồng M4; runner có bản Python kiểm cùng bảng ví dụ, cùng thứ tự.
export const COMPILE_COMMAND_MAX_LENGTH = 2000;

const MAX_TOKENS = 64;
const TOKEN_RE = /^[A-Za-z0-9_./=+,:-]+$/;
const OUTPUT_RE = /^[A-Za-z0-9._-]{1,64}$/;
const FORBIDDEN_PREFIXES = [
  '-fplugin',
  '-iplugindir',
  '-wrapper',
  '-B',
  '-specs',
  '--specs',
  '@',
];

export class CompileCommandError extends Error {}

// Tách như shlex.split của runner nhưng chỉ hiểu khoảng trắng, nháy đơn, nháy kép. `\` ngoài
// nháy đơn là ký tự thoát của shlex nên bị từ chối, để hai bên không tách khác nhau.
export function splitArgs(text: string): string[] {
  const args: string[] = [];
  let current: string | null = null;
  let quote: string | null = null;
  for (const char of text) {
    if (char === '\\' && quote !== "'") {
      throw new CompileCommandError('không hỗ trợ ký tự "\\"');
    }
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      current ??= '';
    } else if (' \t\r\n'.includes(char)) {
      if (current !== null) args.push(current);
      current = null;
    } else {
      current = (current ?? '') + char;
    }
  }
  if (quote) throw new CompileCommandError('dấu nháy chưa đóng');
  if (current !== null) args.push(current);
  return args;
}

export function parseCompileCommand(text: string): {
  argv: string[];
  output: string;
} {
  if (text.length > COMPILE_COMMAND_MAX_LENGTH) {
    throw new CompileCommandError(
      `dài quá ${COMPILE_COMMAND_MAX_LENGTH} ký tự`,
    );
  }
  const argv = splitArgs(text);
  if (argv.length > MAX_TOKENS) {
    throw new CompileCommandError(`có quá ${MAX_TOKENS} thành phần`);
  }
  if (argv[0] !== 'g++') {
    throw new CompileCommandError('phải bắt đầu bằng g++');
  }
  for (const token of argv) {
    if (!TOKEN_RE.test(token)) {
      throw new CompileCommandError(`"${token}" có ký tự không được phép`);
    }
    if (token.startsWith('/')) {
      throw new CompileCommandError(
        `không dùng đường dẫn tuyệt đối "${token}"`,
      );
    }
    if (token.includes('..')) {
      throw new CompileCommandError(`không dùng ".." trong "${token}"`);
    }
    if (FORBIDDEN_PREFIXES.some((prefix) => token.startsWith(prefix))) {
      throw new CompileCommandError(`không được dùng "${token}"`);
    }
  }
  if (argv.filter((token) => token === '-o').length !== 1) {
    throw new CompileCommandError('phải có đúng một "-o <tên file chạy>"');
  }
  const output = argv[argv.indexOf('-o') + 1] ?? '';
  if (!OUTPUT_RE.test(output) || output.startsWith('-') || output === '.') {
    throw new CompileCommandError('tên file chạy sau "-o" không hợp lệ');
  }
  const attached = argv.find(
    (token) =>
      token !== '-o' &&
      (token.startsWith('-o') || token.startsWith('--output')),
  );
  if (attached) {
    throw new CompileCommandError(`viết "-o <tên>" thay cho "${attached}"`);
  }
  return { argv, output };
}

export function requireCompileCommand(text: string): string {
  const command = text.trim();
  try {
    parseCompileCommand(command);
  } catch (error) {
    if (!(error instanceof CompileCommandError)) throw error;
    throw apiError(
      'invalid_compile_command',
      `Lệnh biên dịch không hợp lệ: ${error.message}`,
    );
  }
  return command;
}
