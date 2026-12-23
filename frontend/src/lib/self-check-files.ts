import { isAxiosError } from "axios";
import { getErrorMessage } from "./api-error";

export const SUBMIT_FILE_MAX_BYTES = 262144;

// The `accept` value of the file input: the extensions of the required files.
export function acceptOf(submitFiles: string[]): string {
  return [...new Set(submitFiles.map((name) => name.slice(name.lastIndexOf("."))))].join(",");
}

// Early feedback only; the server decides. Returns the first problem found.
export function validateSubmitFiles(files: File[], submitFiles: string[]): string | null {
  const names = files.map((f) => f.name);

  const unexpected = names.find((name) => !submitFiles.includes(name));
  if (unexpected) return `Tệp ${unexpected} không nằm trong danh sách phải nộp.`;

  const duplicate = names.find((name, i) => names.indexOf(name) !== i);
  if (duplicate) return `Có hai tệp cùng tên ${duplicate}.`;

  const empty = files.find((f) => f.size === 0);
  if (empty) return `Tệp ${empty.name} rỗng.`;

  const tooLarge = files.find((f) => f.size > SUBMIT_FILE_MAX_BYTES);
  if (tooLarge) return `Tệp ${tooLarge.name} quá 256 KB.`;

  const missing = submitFiles.filter((name) => !names.includes(name));
  if (missing.length > 0) return `Còn thiếu tệp: ${missing.join(", ")}.`;

  return null;
}

// The shared 413 sentence is about the 10 MB spec upload.
export function submitErrorMessage(err: unknown): string {
  if (isAxiosError(err) && err.response?.status === 413) return "Mỗi tệp tối đa 256 KB.";
  return getErrorMessage(err);
}
