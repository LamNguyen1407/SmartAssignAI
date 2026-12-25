import { describe, expect, it } from "vitest";
import type { BuildResult, CaseResult, SubmissionView } from "@/interface/submission.interface";
import { readJsonFixture } from "@/test/fixtures";
import {
  questionForCase,
  questionForCompile,
  questionForFinding,
  questionForViolation,
} from "./self-check-question";

const ENDING = "Phần nào của đề nói về yêu cầu này?";
const result = readJsonFixture<SubmissionView>("submission-view-done.json").checkResult;
if (!result) throw new Error("F-M4-4 has a checkResult");
const group = result.tests.groups[0];
const edgeLines = group.cases[0];

function build(over: Partial<BuildResult>): BuildResult {
  return { ok: false, status: "failed", exitCode: 1, log: "", logTruncated: false, ...over };
}

describe("questionForCase", () => {
  it("names the group, the case, the line and both strings", () => {
    const q = questionForCase(group.name, edgeLines);
    expect(q).toContain("Ví dụ trong đề");
    expect(q).toContain("edge-lines");
    expect(q).toContain("dòng 4");
    expect(q).toContain("Session 3 51A12345: 26300");
    expect(q).toContain("Session 3 51A12345: 22100");
    expect(q.endsWith(ENDING)).toBe(true);
  });

  it("cuts long strings, never the question", () => {
    const long: CaseResult = {
      ...edgeLines,
      diff: { line: 1, expected: "😀".repeat(3000), actual: "y".repeat(3000) },
    };
    const q = questionForCase(group.name, long);
    expect(Array.from(q).length).toBeLessThanOrEqual(2000);
    expect(q).toContain("yyy");
    expect(q.endsWith(ENDING)).toBe(true);
  });

  it("says when one side has no more data", () => {
    const q = questionForCase(group.name, {
      ...edgeLines,
      diff: { line: 9, expected: "Total: 1", actual: null },
    });
    expect(q).toContain("(hết dữ liệu)");
  });

  it("uses the exit codes without a difference and leaves stderr out", () => {
    const q = questionForCase(group.name, {
      ...edgeLines,
      verdict: "wrong_exit_code",
      exitCode: 1,
      expectedExitCode: 2,
      diff: null,
      stderr: "PRIVATE",
    });
    expect(q).toContain("mã thoát 1");
    expect(q).toContain("mong đợi 2");
    expect(q).not.toContain("PRIVATE");
  });
});

describe("questionForCase, the stated cause", () => {
  it.each([
    ["wrong_exit_code" as const, 0, 2],
    ["runtime_error" as const, 139, 0],
  ])("keeps the exit codes of %s when the output differs too", (verdict, exitCode, expected) => {
    const q = questionForCase(group.name, {
      ...edgeLines,
      verdict,
      exitCode,
      expectedExitCode: expected,
    });
    expect(edgeLines.diff).not.toBeNull();
    expect(q).toContain(`mã thoát ${exitCode}, test mong đợi ${expected}`);
    expect(q).toContain("dòng 4");
    expect(q.endsWith(ENDING)).toBe(true);
  });

  it("says when a crashed case has no exit code", () => {
    const q = questionForCase(group.name, {
      ...edgeLines,
      verdict: "runtime_error",
      exitCode: null,
      diff: null,
    });
    expect(q).toContain("không có mã thoát");
  });

  it("does not blame the exit code of a case killed by the time limit", () => {
    const q = questionForCase(group.name, {
      ...edgeLines,
      verdict: "time_limit",
      exitCode: 124,
      diff: null,
    });
    expect(q).toContain("Quá thời gian");
    expect(q).not.toContain("124");
  });
});

describe("questionForCompile, link errors", () => {
  const undefinedRef = (symbol: string) =>
    `main.cpp:(.text+0x1f): undefined reference to \`${symbol}'`;

  it("names each missing symbol once instead of the collect2 line", () => {
    const log = [
      "/usr/bin/ld: /tmp/ccA1.o: in function `main':",
      undefinedRef("readPrices(int*)"),
      undefinedRef("readPrices(int*)"),
      undefinedRef("totalCost(int)"),
      "collect2: error: ld returned 1 exit status",
    ].join("\n");
    const q = questionForCompile(build({ log }));
    expect(q.split("undefined reference to `readPrices(int*)'")).toHaveLength(2);
    expect(q).toContain("undefined reference to `totalCost(int)'");
    expect(q).not.toContain("collect2");
  });

  it("names a symbol that is defined twice", () => {
    const log = [
      "/usr/bin/ld: /tmp/ccB.o: in function `totalCost(int)':",
      "charging.cpp:(.text+0x0): multiple definition of `totalCost(int)'; /tmp/ccA.o:main.cpp:(.text+0x0): first defined here",
      "collect2: error: ld returned 1 exit status",
    ].join("\n");
    expect(questionForCompile(build({ log }))).toContain(
      "multiple definition of `totalCost(int)'.",
    );
  });

  it("finds the cause when the log was cut before the collect2 line", () => {
    const q = questionForCompile(build({ log: undefinedRef("f()"), logTruncated: true }));
    expect(q).toContain("undefined reference to `f()'");
  });

  it("stays under the limit with many missing symbols", () => {
    const log = Array.from({ length: 200 }, (_, i) => undefinedRef(`function${i}()`)).join("\n");
    const q = questionForCompile(build({ log }));
    expect(Array.from(q).length).toBeLessThanOrEqual(2000);
    expect(q.endsWith(ENDING)).toBe(true);
  });

  it("quoted source is not the cause", () => {
    const log = [
      "main.cpp:5:18: warning: unused variable 'n' [-Wunused-variable]",
      '    5 |     std::cerr << "error: bad input\\n"; // undefined reference to `quoted()\'',
      "      |     ^~~~ error: not here either",
      "/usr/bin/ld: main.cpp:(.text+0x1f): undefined reference to `charge()'",
      "collect2: error: ld returned 1 exit status",
    ].join("\n");
    const q = questionForCompile(build({ log }));
    expect(q).toContain("charge()");
    expect(q).not.toMatch(/bad input|quoted|not here/);
  });

  it("keeps the collect2 line when it is all there is", () => {
    const log = "collect2: error: ld returned 1 exit status";
    expect(questionForCompile(build({ log }))).toContain(log);
  });
});

describe("questionForCompile", () => {
  it("takes the first error line only, not the quoted source below it", () => {
    const log = [
      "charging.cpp:2:1: warning: unused",
      "charging.cpp:9:3: error: expected ';'",
      "    9 | int secret_code()",
      "charging.cpp:12:3: error: second",
    ].join("\n");
    const q = questionForCompile(build({ log }));
    expect(q).toContain("charging.cpp:9:3: error: expected ';'");
    expect(q).not.toContain("secret_code");
    expect(q).not.toContain("second");
    expect(q.endsWith(ENDING)).toBe(true);
  });

  it("falls back to the build status without an error line", () => {
    expect(questionForCompile(build({ status: "time_limit" }))).toContain("Quá thời gian");
  });

  it("stays under the limit for a very long error line", () => {
    const q = questionForCompile(build({ log: `error: ${"x".repeat(5000)}` }));
    expect(Array.from(q).length).toBeLessThanOrEqual(2000);
    expect(q.endsWith(ENDING)).toBe(true);
  });
});

it("questionForViolation names the file, the line and the rule", () => {
  const q = questionForViolation(result.rules.violations[0]);
  expect(q).toContain("charging.cpp, dòng 3");
  expect(q).toContain("<vector>");
  expect(q.endsWith(ENDING)).toBe(true);
});

it("questionForFinding names the test and the kind of memory error", () => {
  const q = questionForFinding(result.tests.memory.findings[0]);
  expect(q).toContain("sample");
  expect(q).toContain("Rò rỉ bộ nhớ");
  expect(q.endsWith(ENDING)).toBe(true);
});
