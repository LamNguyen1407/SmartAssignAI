import { AxiosError, AxiosHeaders } from "axios";
import { describe, expect, it } from "vitest";
import { API_ERROR_MESSAGES } from "./api-error";
import {
  SUBMIT_FILE_MAX_BYTES,
  submitErrorMessage,
  validateSubmitFiles,
} from "./self-check-files";

function file(name: string, size = 1): File {
  return new File([new Uint8Array(size)], name);
}

function axiosError(status: number, data: unknown): AxiosError {
  return new AxiosError("Request failed", "ERR_BAD_REQUEST", undefined, undefined, {
    status,
    statusText: "",
    data,
    headers: {},
    config: { headers: new AxiosHeaders() },
  });
}

describe("validateSubmitFiles", () => {
  const wanted = ["charging.cpp", "charging.h"];

  it("accepts exactly the required files", () => {
    expect(validateSubmitFiles([file("charging.h"), file("charging.cpp")], wanted)).toBeNull();
  });

  it("names an unexpected file", () => {
    expect(validateSubmitFiles([file("main.cpp")], wanted)).toBe(
      "Tệp main.cpp không nằm trong danh sách phải nộp.",
    );
  });

  it("treats a different letter case as an unexpected file", () => {
    expect(validateSubmitFiles([file("Charging.cpp")], ["charging.cpp"])).toBe(
      "Tệp Charging.cpp không nằm trong danh sách phải nộp.",
    );
  });

  it("names a duplicate file", () => {
    expect(validateSubmitFiles([file("charging.h"), file("charging.h")], wanted)).toBe(
      "Có hai tệp cùng tên charging.h.",
    );
  });

  it("names an empty file", () => {
    expect(validateSubmitFiles([file("charging.cpp", 0), file("charging.h")], wanted)).toBe(
      "Tệp charging.cpp rỗng.",
    );
  });

  it("allows 256 KB and refuses one byte more", () => {
    expect(SUBMIT_FILE_MAX_BYTES).toBe(262144);
    expect(validateSubmitFiles([file("a.cpp", 262144)], ["a.cpp"])).toBeNull();
    expect(validateSubmitFiles([file("a.cpp", 262145)], ["a.cpp"])).toBe(
      "Tệp a.cpp quá 256 KB.",
    );
  });

  it("names every missing file", () => {
    expect(validateSubmitFiles([], wanted)).toBe("Còn thiếu tệp: charging.cpp, charging.h.");
    expect(validateSubmitFiles([file("charging.h")], wanted)).toBe(
      "Còn thiếu tệp: charging.cpp.",
    );
  });

  it("reports the unexpected file before the other problems", () => {
    expect(validateSubmitFiles([file("charging.h", 0), file("x.cpp")], wanted)).toContain("x.cpp");
  });
});

describe("submitErrorMessage", () => {
  it("gives the per-file limit for 413", () => {
    expect(submitErrorMessage(axiosError(413, { statusCode: 413, message: "RAW" }))).toBe(
      "Mỗi tệp tối đa 256 KB.",
    );
  });

  it("uses the shared message for the rest", () => {
    expect(submitErrorMessage(axiosError(400, { code: "missing_files" }))).toBe(
      API_ERROR_MESSAGES.missing_files,
    );
  });
});
