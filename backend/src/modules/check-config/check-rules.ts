import { apiError } from 'src/common/api-error';

export const FILE_NAME_RE = /^[A-Za-z0-9._-]{1,64}$/;
export const SUBMIT_EXTENSIONS = ['.cpp', '.cc', '.cxx', '.h', '.hpp'] as const;

const MAX_SUBMIT_FILES = 10;
const MAX_INCLUDES = 100;
const MAX_BANNED_PATTERNS = 50;

// Luật C8 của hợp đồng M4.
const INCLUDE_RE = /^(<[A-Za-z0-9_./+-]{1,100}>|"[A-Za-z0-9_./+-]{1,100}")$/;
const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const BUILT_IN_RULES = ['rule:no_main', 'rule:no_output'];

export interface CheckRules {
  allowedIncludes: string[];
  bannedPatterns: string[];
}

export function validateSubmitFiles(files: string[]): string[] {
  if (files.length > MAX_SUBMIT_FILES) {
    throw apiError(
      'invalid_submit_files',
      `Tối đa ${MAX_SUBMIT_FILES} file phải nộp`,
    );
  }
  const bad = files.find(
    (name) =>
      !FILE_NAME_RE.test(name) ||
      !SUBMIT_EXTENSIONS.some((extension) => name.endsWith(extension)),
  );
  if (bad !== undefined) {
    throw apiError(
      'invalid_submit_files',
      `Tên file "${bad}" không hợp lệ: chỉ chữ không dấu, số, ".", "_", "-" và đuôi ${SUBMIT_EXTENSIONS.join(', ')}`,
    );
  }
  if (new Set(files).size !== files.length) {
    throw apiError('invalid_submit_files', 'Tên file phải nộp bị trùng');
  }
  return files;
}

export function validateRules(rules: CheckRules): CheckRules {
  const { allowedIncludes, bannedPatterns } = rules;
  if (allowedIncludes.length > MAX_INCLUDES) {
    throw apiError(
      'invalid_rules',
      `Tối đa ${MAX_INCLUDES} thư viện được phép`,
    );
  }
  if (bannedPatterns.length > MAX_BANNED_PATTERNS) {
    throw apiError('invalid_rules', `Tối đa ${MAX_BANNED_PATTERNS} mục bị cấm`);
  }
  const badInclude = allowedIncludes.find((spec) => !INCLUDE_RE.test(spec));
  if (badInclude !== undefined) {
    throw apiError(
      'invalid_rules',
      `Thư viện "${badInclude}" không hợp lệ: ghi kèm dấu, ví dụ <vector> hoặc "charging.h"`,
    );
  }
  const badPattern = bannedPatterns.find(
    (pattern) =>
      !BUILT_IN_RULES.includes(pattern) && !IDENTIFIER_RE.test(pattern),
  );
  if (badPattern !== undefined) {
    throw apiError(
      'invalid_rules',
      `Mục cấm "${badPattern}" không hợp lệ: dùng ${BUILT_IN_RULES.join(', ')} hoặc một tên định danh C++`,
    );
  }
  return { allowedIncludes, bannedPatterns };
}
