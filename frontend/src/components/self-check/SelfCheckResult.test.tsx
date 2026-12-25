import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  FINDING_LABELS,
  MEMORY_REASON_LABELS,
  SKIP_REASON_LABELS,
  VERDICT_LABELS,
  violationText,
} from "@/const/self-check-labels";
import type { CheckResult, SubmissionView } from "@/interface/submission.interface";
import {
  questionForCase,
  questionForCompile,
  questionForFinding,
  questionForViolation,
} from "@/lib/self-check-question";
import { readJsonFixture } from "@/test/fixtures";
import { SelfCheckResult } from "./SelfCheckResult";

// F-M4-4, a fresh copy per call so a test can change it.
function doneView(change?: (result: CheckResult) => void): SubmissionView {
  const view = readJsonFixture<SubmissionView>("submission-view-done.json");
  if (!view.checkResult) throw new Error("F-M4-4 has a checkResult");
  change?.(view.checkResult);
  return view;
}

function caseRow(name: string): HTMLElement {
  const row = screen.getByText(name, { selector: "li *" }).closest("li");
  if (!row) throw new Error(`no row for ${name}`);
  return row;
}

describe("SelfCheckResult, finished", () => {
  it("shows the summary and the rule violation with its file and line", () => {
    render(<SelfCheckResult submission={doneView()} />);
    expect(screen.getByText("Đạt 2/3 test")).toBeInTheDocument();
    const violation = screen.getByText(/<vector>/);
    expect(violation).toHaveTextContent("charging.cpp");
    expect(violation).toHaveTextContent("dòng 3");
  });

  it("says that violations were cut at 100", () => {
    const CUT = "Chỉ hiện 100 vi phạm đầu tiên.";
    const withViolations = (count: number) =>
      doneView((r) => {
        r.rules.violations = Array.from({ length: count }, (_, i) => ({
          ...r.rules.violations[0],
          line: i + 1,
        }));
      });
    const { rerender } = render(<SelfCheckResult submission={withViolations(99)} />);
    expect(screen.queryByText(CUT)).not.toBeInTheDocument();
    rerender(<SelfCheckResult submission={withViolations(100)} />);
    expect(screen.getByText(CUT)).toBeInTheDocument();
  });

  it("shows the verdict, time and first difference of a failing case", () => {
    render(<SelfCheckResult submission={doneView()} />);
    const row = caseRow("edge-lines");
    expect(row).toHaveTextContent("Sai kết quả");
    expect(row).toHaveTextContent("12 ms");
    expect(row).toHaveTextContent("dòng 4");
    expect(within(row).getByText("Session 3 51A12345: 26300")).toBeInTheDocument();
    expect(within(row).getByText("Session 3 51A12345: 22100")).toBeInTheDocument();
    expect(caseRow("missing-file")).toHaveTextContent("Đạt");
  });

  it("shows a missing side of the difference and the stderr", () => {
    const view = doneView((r) => {
      r.tests.groups[0].cases[0].diff = { line: 7, expected: "Total: 5", actual: null };
      r.tests.groups[0].cases[0].stderr = "warning: early stop";
    });
    render(<SelfCheckResult submission={view} />);
    const row = caseRow("edge-lines");
    expect(within(row).getByText("(hết dữ liệu)")).toBeInTheDocument();
    expect(within(row).getByText("warning: early stop")).toBeInTheDocument();
  });

  it("shows both exit codes when the exit code is wrong", () => {
    const view = doneView((r) => {
      Object.assign(r.tests.groups[0].cases[0], {
        verdict: "wrong_exit_code",
        exitCode: 1,
        expectedExitCode: 2,
        diff: null,
      });
    });
    render(<SelfCheckResult submission={view} />);
    expect(caseRow("edge-lines")).toHaveTextContent("Mã thoát 1, mong đợi 2");
  });

  it("lists the memory findings", () => {
    render(<SelfCheckResult submission={doneView()} />);
    expect(screen.getByText("Có lỗi bộ nhớ")).toBeInTheDocument();
    expect(screen.getByText(/Rò rỉ bộ nhớ/)).toBeInTheDocument();
    expect(screen.getByText(/Direct leak of 4000 byte/)).toBeInTheDocument();
  });

  it("never calls memory clean when it could not be checked", () => {
    const view = doneView((r) => {
      r.summary.memoryClean = null;
      r.tests.memory = {
        checked: true,
        detected: false,
        skippedReason: "leak_check_unavailable",
        findings: [],
      };
    });
    render(<SelfCheckResult submission={view} />);
    expect(screen.getByText("Chưa kiểm được bộ nhớ")).toBeInTheDocument();
    expect(screen.getByText(MEMORY_REASON_LABELS.leak_check_unavailable)).toBeInTheDocument();
    expect(screen.queryByText("Không phát hiện lỗi bộ nhớ")).not.toBeInTheDocument();
  });

  it("labels cases that did not run and groups skipped for time", () => {
    const view = doneView((r) => {
      const group = r.tests.groups[0];
      Object.assign(group.cases[0], { verdict: "not_run", exitCode: null, durationMs: 0, diff: null });
      r.tests.groups.push({
        ...group,
        groupId: "65f0c0ffee000000000e0002",
        name: "Nhóm driver",
        kind: "driver",
        status: "skipped",
        skippedReason: "job_time_limit",
        passed: 0,
        total: 2,
        cases: [],
      });
    });
    render(<SelfCheckResult submission={view} />);
    expect(caseRow("edge-lines")).toHaveTextContent("Chưa chạy (cả lượt đã hết giờ)");
    expect(screen.getByText("Nhóm driver")).toBeInTheDocument();
    expect(screen.getByText("Bỏ qua")).toBeInTheDocument();
    expect(screen.getByText("Cả lượt đã hết giờ")).toBeInTheDocument();
  });

  it("shows the compiler log and the skipped groups when the build fails", () => {
    const view = doneView((r) => {
      r.summary.compileOk = false;
      Object.assign(r.compile, {
        ok: false,
        status: "failed",
        exitCode: 1,
        log: "charging.cpp:9:3: error: expected ';'",
        logTruncated: true,
      });
      Object.assign(r.tests.groups[0], {
        status: "skipped",
        skippedReason: "compile_failed",
        passed: 0,
        cases: [],
      });
    });
    render(<SelfCheckResult submission={view} />);
    expect(screen.getByText("charging.cpp:9:3: error: expected ';'")).toBeInTheDocument();
    expect(screen.getByText(/đã cắt bớt/)).toBeInTheDocument();
    expect(screen.getByText("Bỏ qua")).toBeInTheDocument();
    expect(screen.getByText(SKIP_REASON_LABELS.compile_failed)).toBeInTheDocument();
  });

  it("shows the build log of a driver group that does not compile", () => {
    const view = doneView((r) => {
      Object.assign(r.tests.groups[0], {
        kind: "driver",
        status: "skipped",
        skippedReason: "build_failed",
        cases: [],
        build: {
          ok: false,
          status: "failed",
          exitCode: 1,
          log: "driver.cpp:4: error: no member",
          logTruncated: false,
        },
      });
    });
    render(<SelfCheckResult submission={view} />);
    expect(screen.getByText("driver.cpp:4: error: no member")).toBeInTheDocument();
  });

  it("prints HTML in the program output as text", () => {
    const html = "<img src=x onerror=alert(1)>";
    const view = doneView((r) => {
      r.tests.groups[0].cases[0].diff = { line: 1, expected: "ok", actual: html };
      r.tests.groups[0].cases[0].stderr = html;
      r.compile.log = html;
    });
    render(<SelfCheckResult submission={view} />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getAllByText(html)).toHaveLength(3);
  });
});

describe("SelfCheckResult, notes", () => {
  it("says why a wrong case has no detail", () => {
    const view = doneView((r) => {
      r.tests.groups[0].cases[0].diff = null;
    });
    render(<SelfCheckResult submission={view} />);
    expect(caseRow("edge-lines")).toHaveTextContent("20 test không đạt đầu tiên");
  });

  it("points out a difference that is only trailing whitespace", () => {
    const view = doneView((r) => {
      r.tests.groups[0].cases[0].diff = { line: 1, expected: "Total: 5", actual: "Total: 5  " };
    });
    render(<SelfCheckResult submission={view} />);
    expect(caseRow("edge-lines")).toHaveTextContent("khoảng trắng ở cuối dòng");
  });

  it("does not present an assignment without tests as passed", () => {
    const view = doneView((r) => {
      r.tests.groups = [];
      Object.assign(r.summary, { testsPassed: 0, testsTotal: 0 });
    });
    render(<SelfCheckResult submission={view} />);
    expect(screen.getByText("Bài tập lớn chưa có test công khai")).toBeInTheDocument();
    expect(screen.queryByText(/0\/0/)).not.toBeInTheDocument();
  });

  it("gives a limit as the memory reason only when there are tests", () => {
    const incomplete = (groups: CheckResult["tests"]["groups"]) =>
      doneView((r) => {
        r.summary.memoryClean = null;
        r.tests.groups = groups;
        r.tests.memory = {
          checked: false,
          detected: false,
          skippedReason: "run_incomplete",
          findings: [],
        };
      });
    const { groups } = doneView().checkResult!.tests;
    const { rerender } = render(<SelfCheckResult submission={incomplete(groups)} />);
    expect(screen.getByText(MEMORY_REASON_LABELS.run_incomplete)).toBeInTheDocument();
    rerender(<SelfCheckResult submission={incomplete([])} />);
    expect(screen.queryByText(MEMORY_REASON_LABELS.run_incomplete)).not.toBeInTheDocument();
    expect(screen.getByText("Chưa kiểm được bộ nhớ")).toBeInTheDocument();
  });

  // jsdom has no layout, so the class stands for the wrapping.
  it("lets long group and case names wrap", () => {
    const group = "g".repeat(100);
    const name = "c".repeat(64);
    const view = doneView((r) => {
      r.tests.groups[0].name = group;
      r.tests.memory.findings[0].case = name;
    });
    render(<SelfCheckResult submission={view} />);
    expect(screen.getByRole("heading", { name: group })).toHaveClass("wrap-anywhere");
    expect(screen.getByText(new RegExp(`test ${name}`))).toHaveClass("wrap-anywhere");
  });

  it("announces the result in the live region that announced the stages", () => {
    const { rerender } = render(
      <SelfCheckResult
        submission={{ ...doneView(), status: "running", stage: "tests", checkResult: null }}
      />,
    );
    const status = screen.getByRole("status");
    rerender(<SelfCheckResult submission={doneView()} />);
    expect(status).toBeInTheDocument();
    expect(status).toHaveTextContent("Đã có kết quả kiểm tra");
  });
});

describe("SelfCheckResult, asking the chatbot", () => {
  const ASK = { name: "Hỏi chatbot về lỗi này" };

  it("has no ask button without onAsk", () => {
    render(<SelfCheckResult submission={doneView()} />);
    expect(screen.queryByRole("button", ASK)).not.toBeInTheDocument();
  });

  it("asks about the failing case, the violation and the memory finding", async () => {
    const onAsk = vi.fn();
    const view = doneView();
    const result = view.checkResult;
    if (!result) throw new Error("F-M4-4 has a checkResult");
    render(<SelfCheckResult submission={view} onAsk={onAsk} />);
    expect(screen.getAllByRole("button", ASK)).toHaveLength(3);
    expect(within(caseRow("missing-file")).queryByRole("button")).not.toBeInTheDocument();

    const group = result.tests.groups[0];
    await userEvent.click(within(caseRow("edge-lines")).getByRole("button", ASK));
    expect(onAsk).toHaveBeenLastCalledWith(questionForCase(group.name, group.cases[0]));

    const [violation, , finding] = screen.getAllByRole("button", ASK);
    await userEvent.click(violation);
    expect(onAsk).toHaveBeenLastCalledWith(questionForViolation(result.rules.violations[0]));
    await userEvent.click(finding);
    expect(onAsk).toHaveBeenLastCalledWith(questionForFinding(result.tests.memory.findings[0]));
  });

  it("offers no question for a case that did not run", () => {
    const view = doneView((r) => {
      Object.assign(r.tests.groups[0].cases[0], { verdict: "not_run", exitCode: null, diff: null });
    });
    render(<SelfCheckResult submission={view} onAsk={vi.fn()} />);
    expect(within(caseRow("edge-lines")).queryByRole("button")).not.toBeInTheDocument();
  });

  it("asks about a compile error, but not about warnings of a good build", async () => {
    const onAsk = vi.fn();
    const failed = {
      ok: false,
      status: "failed" as const,
      exitCode: 1,
      log: "a.cpp:1:1: error: x",
      logTruncated: false,
    };
    const view = doneView((r) => {
      Object.assign(r.compile, failed);
      r.rules.violations = [];
      r.tests.groups = [];
      r.tests.memory.findings = [];
    });
    const { unmount } = render(<SelfCheckResult submission={view} onAsk={onAsk} />);
    await userEvent.click(screen.getByRole("button", ASK));
    expect(onAsk).toHaveBeenCalledWith(questionForCompile(failed));
    unmount();

    const warned = doneView((r) => {
      r.compile.log = "a.cpp:1:1: warning: x";
      r.rules.violations = [];
      r.tests.groups = [];
      r.tests.memory.findings = [];
    });
    render(<SelfCheckResult submission={warned} onAsk={onAsk} />);
    expect(screen.queryByRole("button", ASK)).not.toBeInTheDocument();
  });

  it("asks about a compile failure that left no log", async () => {
    const onAsk = vi.fn();
    const view = doneView((r) => {
      Object.assign(r.compile, { ok: false, status: "time_limit", exitCode: null, log: "" });
      r.rules.violations = [];
      r.tests.groups = [];
      r.tests.memory.findings = [];
    });
    render(<SelfCheckResult submission={view} onAsk={onAsk} />);
    await userEvent.click(screen.getByRole("button", ASK));
    expect(onAsk).toHaveBeenCalledWith(expect.stringContaining("Quá thời gian"));
  });
});

describe("SelfCheckResult, not finished", () => {
  it("announces the running stage", () => {
    render(
      <SelfCheckResult
        submission={{ ...doneView(), status: "running", stage: "compile", checkResult: null }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Biên dịch");
  });

  it("announces a queued submission that has no stage yet", () => {
    render(
      <SelfCheckResult
        submission={{ ...doneView(), status: "queued", stage: null, checkResult: null }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Đang chờ");
  });

  it.each([
    ["invalid_test_group", "Bộ test hoặc bộ khởi đầu của bài có lỗi; hãy báo giảng viên."],
    ["attempts_exhausted", "Hệ thống chấm gặp lỗi; hãy nộp lại sau."],
  ])("explains the job error %s without the raw message", (code, text) => {
    render(
      <SelfCheckResult
        submission={{
          ...doneView(),
          status: "failed",
          checkResult: null,
          error: { code, message: "SECRET detail" },
        }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(text);
    expect(screen.queryByText(/SECRET/)).not.toBeInTheDocument();
  });
});

describe("self-check labels", () => {
  it.each([
    "passed",
    "wrong_output",
    "wrong_exit_code",
    "runtime_error",
    "time_limit",
    "memory_limit",
    "output_limit",
    "not_run",
  ])("has a verdict label for %s", (key) => {
    expect(VERDICT_LABELS).toHaveProperty(key, expect.stringMatching(/\S/));
  });

  it.each(["rules_blocked", "compile_failed", "build_failed", "job_time_limit"])(
    "has a group skip reason for %s",
    (key) => {
      expect(SKIP_REASON_LABELS).toHaveProperty(key, expect.stringMatching(/\S/));
    },
  );

  it.each([
    "rules_blocked",
    "compile_failed",
    "sanitizer_build_failed",
    "run_incomplete",
    "leak_check_unavailable",
  ])("has a memory reason for %s", (key) => {
    expect(MEMORY_REASON_LABELS).toHaveProperty(key, expect.stringMatching(/\S/));
  });

  it.each(["memory_leak", "memory_error", "undefined_behavior"])(
    "has a finding label for %s",
    (key) => {
      expect(FINDING_LABELS).toHaveProperty(key, expect.stringMatching(/\S/));
    },
  );

  it("tells the student to simplify a file that took too long to analyse", () => {
    expect(
      violationText({ code: "analysis_timeout", file: "a.cpp", line: null, detail: "a.cpp" }),
    ).toBe("a.cpp: tệp quá phức tạp nên không phân tích kịp; hãy viết đơn giản hơn");
    expect(SKIP_REASON_LABELS.rules_blocked).toContain("quá phức tạp");
  });

  it("stays readable for a violation code this version does not know", () => {
    const view = doneView((r) => {
      Object.assign(r.rules.violations[0], { code: "future_code", detail: "x" });
    });
    render(<SelfCheckResult submission={view} />);
    expect(screen.getByText("charging.cpp, dòng 3: vi phạm quy định")).toBeInTheDocument();
  });

  it("describes every violation code", () => {
    const base = { file: "a.cpp", line: null, detail: "" };
    expect(violationText({ ...base, code: "missing_file", detail: "a.cpp" })).toBe(
      "a.cpp: thiếu tệp phải nộp",
    );
    expect(violationText({ ...base, code: "file_too_large" })).toBe("a.cpp: tệp quá lớn");
    expect(
      violationText({ ...base, code: "banned_pattern", line: 2, detail: "rule:no_main" }),
    ).toBe("a.cpp, dòng 2: không được định nghĩa hàm main");
    expect(
      violationText({ ...base, code: "banned_pattern", line: 5, detail: "rule:no_output" }),
    ).toBe("a.cpp, dòng 5: không được in ra màn hình");
    expect(violationText({ ...base, code: "banned_pattern", line: 6, detail: "goto" })).toBe(
      "a.cpp, dòng 6: không được dùng goto",
    );
  });
});
