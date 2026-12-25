import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import type {
  AssignmentView,
  SpecVersionDetail,
  SpecVersionView,
} from "@/interface/assignment.interface";
import { ApiError } from "@/lib/api-error";
import * as assignments from "@/services/assignment.service";
import { readJsonFixture } from "@/test/fixtures";
import { AssignmentActions } from "./AssignmentActions";
import { SpecPreviewDrawer } from "./SpecPreviewDrawer";
import { SPEC_UPLOAD_NOTICE_VI, SpecUpload, validateSpecFile } from "./SpecUpload";
import { SpecVersionTable, specVersionsRefetchInterval } from "./SpecVersionTable";

afterEach(() => vi.restoreAllMocks());

const f7 = readJsonFixture<SpecVersionDetail>("spec-version-detail.json");
const f8 = readJsonFixture<AssignmentView>("assignment-view.json");

function renderWith(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function file(name: string, size: number): File {
  const f = new File(["x"], name);
  Object.defineProperty(f, "size", { value: size });
  return f;
}

describe("validateSpecFile (G13)", () => {
  it("rejects .pptx", () => {
    expect(validateSpecFile(file("de.pptx", 100))).toBeTruthy();
  });
  it("accepts .PDF of exactly 10 MiB and rejects one byte more", () => {
    expect(validateSpecFile(file("de.PDF", 10_485_760))).toBeNull();
    expect(validateSpecFile(file("de.PDF", 10_485_761))).toBeTruthy();
  });
});

describe("specVersionsRefetchInterval (G12)", () => {
  it("polls every 2 s while a version is queued or running", () => {
    expect(
      specVersionsRefetchInterval([f7, { ...f7, ingestStatus: "running" }]),
    ).toBe(2000);
    expect(
      specVersionsRefetchInterval([{ ...f7, ingestStatus: "queued" }]),
    ).toBe(2000);
  });
  it("stops when nothing is in flight or there is no data", () => {
    expect(
      specVersionsRefetchInterval([f7, { ...f7, ingestStatus: "failed" }]),
    ).toBe(false);
    expect(specVersionsRefetchInterval(undefined)).toBe(false);
  });
});

describe("SpecVersionTable", () => {
  it("shows the empty sentence", () => {
    renderWith(<SpecVersionTable assignmentId="a1" versions={[]} loading={false} onPreview={() => {}} />);
    expect(
      screen.getByText("Chưa có phiên bản đề nào. Tải tệp đề lên để bắt đầu."),
    ).toBeInTheDocument();
  });

  it("shows a spinner and not the empty sentence while the first load is pending", () => {
    const { container } = renderWith(
      <SpecVersionTable assignmentId="a1" versions={[]} loading onPreview={() => {}} />,
    );
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(
      screen.queryByText("Chưa có phiên bản đề nào. Tải tệp đề lên để bắt đầu."),
    ).not.toBeInTheDocument();
  });

  it("explains a file error and has no retry button", () => {
    const failed = {
      ...f7,
      ingestStatus: "failed" as const,
      ingestError: { code: "no_text_layer", message: "raw" },
      ingestSummary: null,
    };
    renderWith(<SpecVersionTable assignmentId="a1" versions={[failed]} loading={false} onPreview={() => {}} />);
    expect(screen.getByText(/PDF không có lớp chữ/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Thử lại" })).not.toBeInTheDocument();
  });

  it("retries a transient error once", async () => {
    const retry = vi.spyOn(assignments, "retrySpecVersion").mockResolvedValue(f7);
    const failed = {
      ...f7,
      ingestStatus: "failed" as const,
      ingestError: { code: "provider_unavailable", message: "raw" },
      ingestSummary: null,
    };
    renderWith(<SpecVersionTable assignmentId="a1" versions={[failed]} loading={false} onPreview={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(retry).toHaveBeenCalledWith("a1", f7.documentId);
  });

  it("marks the current version", () => {
    renderWith(<SpecVersionTable assignmentId="a1" versions={[f7]} loading={false} onPreview={() => {}} />);
    expect(screen.getByText("Đang dùng")).toBeInTheDocument();
    expect(screen.getByText("Sẵn sàng")).toBeInTheDocument();
  });

  // The ai contract sends count: null for warnings that have no count (no_headings).
  it("shows a warning whose count is null without printing null, and a count above 1", () => {
    const v = {
      ...f7,
      ingestWarnings: [
        { code: "no_headings", count: null },
        { code: "tables", count: 3 },
      ],
    };
    renderWith(<SpecVersionTable assignmentId="a1" versions={[v]} loading={false} onPreview={() => {}} />);
    expect(
      screen.getByText("Đề không có tiêu đề rõ ràng nên trích dẫn chỉ tới đoạn."),
    ).toBeInTheDocument();
    expect(screen.getByText(/\(3\)/)).toBeInTheDocument();
    expect(screen.queryByText(/null/)).not.toBeInTheDocument();
  });
});

describe("SpecUpload", () => {
  function consent(consentedAt: string | null) {
    vi.spyOn(axiosClient, "get").mockResolvedValue({
      data: { consentedAt, version: 1 },
    } as never);
  }

  it("shows the single-file note and the Gemini notice", async () => {
    consent("2026-12-11T00:00:00Z");
    renderWith(<SpecUpload assignmentId="a1" />);
    expect(
      await screen.findByText(
        "Mỗi phiên bản chỉ có một file chính; bản dịch chưa được hỗ trợ.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(SPEC_UPLOAD_NOTICE_VI)).toBeInTheDocument();
  });

  it("shows the consent card instead of the upload button when not consented", async () => {
    consent(null);
    renderWith(<SpecUpload assignmentId="a1" />);
    expect(await screen.findByRole("button", { name: "Tôi đồng ý" })).toBeInTheDocument();
    expect(screen.queryByText("Chọn tệp đề")).not.toBeInTheDocument();
  });

  it("shows a Vietnamese message when the server answers 415", async () => {
    consent("2026-12-11T00:00:00Z");
    vi.spyOn(assignments, "uploadSpecVersion").mockRejectedValue(
      new ApiError(415, "unsupported_format"),
    );
    const { container } = renderWith(<SpecUpload assignmentId="a1" />);
    await screen.findByText("Chọn tệp đề");
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await userEvent.upload(input, new File(["x"], "de.pdf", { type: "application/pdf" }), {
      applyAccept: false,
    });
    expect(await screen.findByText(/Định dạng tệp không được hỗ trợ/)).toBeInTheDocument();
  });

  it("says the upload is running, then names the uploaded file", async () => {
    consent("2026-12-11T00:00:00Z");
    let finish: (v: SpecVersionView) => void = () => {};
    vi.spyOn(assignments, "uploadSpecVersion").mockImplementation(
      () =>
        new Promise<SpecVersionView>((r) => {
          finish = r;
        }),
    );
    const { container } = renderWith(<SpecUpload assignmentId="a1" />);
    await screen.findByText("Chọn tệp đề");
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await userEvent.upload(input, new File(["x"], "de.pdf", { type: "application/pdf" }), {
      applyAccept: false,
    });
    expect(await screen.findByText("Đang tải lên…")).toBeInTheDocument();
    await act(async () => finish(f7));
    expect(await screen.findByText(/Đã tải lên “de\.pdf”/)).toBeInTheDocument();
    expect(screen.queryByText("Đang tải lên…")).not.toBeInTheDocument();
  });

  it("a wrong file clears the old success message, and the next upload clears the error", async () => {
    consent("2026-12-11T00:00:00Z");
    vi.spyOn(assignments, "uploadSpecVersion").mockResolvedValue(f7);
    const { container } = renderWith(<SpecUpload assignmentId="a1" />);
    await screen.findByText("Chọn tệp đề");
    const pick = (name: string) =>
      userEvent.upload(
        container.querySelector('input[type="file"]') as HTMLInputElement,
        new File(["x"], name),
        { applyAccept: false },
      );
    await pick("de.pdf");
    expect(await screen.findByText(/Đã tải lên “de\.pdf”/)).toBeInTheDocument();
    await pick("de.pptx");
    expect(await screen.findByText(/Chỉ nhận tệp/)).toBeInTheDocument();
    expect(screen.queryByText(/Đã tải lên/)).not.toBeInTheDocument();
    await pick("de-2.pdf");
    expect(await screen.findByText(/Đã tải lên “de-2\.pdf”/)).toBeInTheDocument();
    expect(screen.queryByText(/Chỉ nhận tệp/)).not.toBeInTheDocument();
  });

  it("rejects a .pptx locally without calling the server", async () => {
    consent("2026-12-11T00:00:00Z");
    const upload = vi.spyOn(assignments, "uploadSpecVersion");
    const { container } = renderWith(<SpecUpload assignmentId="a1" />);
    await screen.findByText("Chọn tệp đề");
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await userEvent.upload(input, new File(["x"], "de.pptx"), { applyAccept: false });
    expect(await screen.findByText(/chỉ nhận/i)).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
  });
});

describe("SpecPreviewDrawer", () => {
  // A first version: nothing to compare with (spec-diff.test.tsx has the other cases).
  beforeEach(() => {
    vi.spyOn(assignments, "fetchSpecVersionDiff").mockResolvedValue({
      documentId: f7.documentId,
      version: 1,
      previous: null,
      state: "none",
      sections: [],
      unchangedCount: 0,
      truncated: false,
      changeSummary: null,
    });
  });

  function renderDrawer() {
    renderWith(
      <SpecPreviewDrawer
        assignmentId="a1"
        currentSpecId={f8.currentSpecId}
        documentId={f7.documentId}
        onConfirmed={() => {}}
        onClose={() => {}}
      />,
    );
  }

  it("shows the outline, token estimate and pre-fills the protected identifiers of F7", async () => {
    vi.spyOn(assignments, "fetchSpecVersion").mockResolvedValue(f7);
    renderDrawer();
    expect(await screen.findByText("p2")).toBeInTheDocument();
    expect(screen.getByText(/3\.1\. Nhiệm vụ 1: Chuẩn hoá biển số xe/)).toBeInTheDocument();
    expect(screen.getByText(/2950/)).toBeInTheDocument();
    expect(screen.getByText("normalizePlate")).toBeInTheDocument();
    expect(screen.getByText("calculateFee")).toBeInTheDocument();
    expect(screen.queryByText("totalFeeByPlate")).not.toBeInTheDocument();
  });

  it("falls back to the three suggestions when protectedIdentifiers is empty", async () => {
    vi.spyOn(assignments, "fetchSpecVersion").mockResolvedValue({ ...f7, protectedIdentifiers: [] });
    renderDrawer();
    expect(await screen.findByText("totalFeeByPlate")).toBeInTheDocument();
    expect(screen.getByText("normalizePlate")).toBeInTheDocument();
    expect(screen.getByText("calculateFee")).toBeInTheDocument();
  });

  it("confirms with the identifiers currently in the box", async () => {
    vi.spyOn(assignments, "fetchSpecVersion").mockResolvedValue(f7);
    const confirm = vi.spyOn(assignments, "confirmSpecVersion").mockResolvedValue(f8);
    renderDrawer();
    await screen.findByText("normalizePlate");
    await userEvent.click(screen.getByRole("button", { name: "Xác nhận phiên bản này" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenCalledWith("a1", f7.documentId, ["normalizePlate", "calculateFee"]);
  });
});

describe("AssignmentActions", () => {
  it("disables opening and explains why when there is no confirmed spec", () => {
    renderWith(<AssignmentActions assignment={{ ...f8, status: "draft", currentSpecId: null }} />);
    expect(screen.getByRole("button", { name: "Mở cho sinh viên" })).toBeDisabled();
    expect(screen.getByText("Cần xác nhận một phiên bản đề trước khi mở.")).toBeInTheDocument();
  });

  it("enables opening when a spec is current", () => {
    renderWith(<AssignmentActions assignment={f8} />);
    expect(screen.getByRole("button", { name: "Mở cho sinh viên" })).toBeEnabled();
  });
});
