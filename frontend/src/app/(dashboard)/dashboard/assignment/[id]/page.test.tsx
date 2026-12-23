import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import type { AssignmentView, SpecVersionView } from "@/interface/assignment.interface";
import * as assignments from "@/services/assignment.service";
import { useAuthStore } from "@/stores/useAuthStore";
import { readJsonFixture } from "@/test/fixtures";
import AssignmentDetailPage from "./page";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "a1" }) }));

const f8 = readJsonFixture<AssignmentView>("assignment-view.json");
const LECTURER_OF_F8 = f8.lecturerIds[0];
const EMPTY = "Chưa có phiên bản đề nào. Tải tệp đề lên để bắt đầu.";

beforeEach(() => {
  vi.spyOn(assignments, "fetchAssignment").mockResolvedValue(f8);
  // SpecUpload reads the LLM consent.
  vi.spyOn(axiosClient, "get").mockResolvedValue({
    data: { consentedAt: "2026-12-11T00:00:00Z", version: 1 },
  } as never);
});
afterEach(() => vi.restoreAllMocks());

function renderAs(user: string, role: string) {
  useAuthStore.setState({ user, role });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AssignmentDetailPage />
    </QueryClientProvider>,
  );
}

// Write routes need AssignmentManageGuard: a lecturer of the assignment or an admin.
describe("AssignmentDetailPage permissions", () => {
  function expectManageControls() {
    expect(screen.getByRole("button", { name: "Mở cho sinh viên" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lưu trữ" })).toBeInTheDocument();
    expect(screen.getByText("Tải đề lên")).toBeInTheDocument();
    expect(screen.getByText("Các phiên bản đề")).toBeInTheDocument();
  }

  it("gives a lecturer of the assignment the actions, the upload and the versions", async () => {
    const list = vi.spyOn(assignments, "fetchSpecVersions").mockResolvedValue([]);
    renderAs(LECTURER_OF_F8, "lecture");
    expect(await screen.findByText(f8.title)).toBeInTheDocument();
    expectManageControls();
    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith("a1");
  });

  it("gives an admin who is not a lecturer of the assignment the same controls", async () => {
    vi.spyOn(assignments, "fetchSpecVersions").mockResolvedValue([]);
    renderAs("665f00000000000000000999", "admin");
    expect(await screen.findByText(f8.title)).toBeInTheDocument();
    expectManageControls();
  });

  it("shows another lecturer a read-only view and does not ask for the versions", async () => {
    const list = vi.spyOn(assignments, "fetchSpecVersions").mockResolvedValue([]);
    renderAs("665f00000000000000000999", "lecture");
    expect(await screen.findByText(f8.title)).toBeInTheDocument();
    expect(screen.getByText("Kỹ thuật lập trình")).toBeInTheDocument();
    expect(screen.getByText(/chỉ giảng viên phụ trách hoặc quản trị viên/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mở cho sinh viên" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Lưu trữ" })).not.toBeInTheDocument();
    expect(screen.queryByText("Tải đề lên")).not.toBeInTheDocument();
    expect(screen.queryByText("Các phiên bản đề")).not.toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
  });
});

describe("AssignmentDetailPage links (M3)", () => {
  const links = ["FAQ", "Thống kê câu hỏi"];

  it("leads a lecturer of the assignment to its FAQ and its statistics", async () => {
    vi.spyOn(assignments, "fetchSpecVersions").mockResolvedValue([]);
    renderAs(LECTURER_OF_F8, "lecture");
    await screen.findByText(f8.title);
    expect(links.map((name) => screen.getByRole("link", { name }).getAttribute("href"))).toEqual([
      "/dashboard/assignment/a1/faq",
      "/dashboard/assignment/a1/reports",
    ]);
  });

  it("does not show them to another lecturer", async () => {
    renderAs("665f00000000000000000999", "lecture");
    await screen.findByText(f8.title);
    for (const name of links) expect(screen.queryByRole("link", { name })).not.toBeInTheDocument();
  });
});

describe("AssignmentDetailPage versions table", () => {
  it("shows the table as loading, not empty, until the first list arrives", async () => {
    vi.spyOn(assignments, "fetchSpecVersions").mockReturnValue(
      new Promise<SpecVersionView[]>(() => {}),
    );
    renderAs(LECTURER_OF_F8, "lecture");
    expect(await screen.findByText("Các phiên bản đề")).toBeInTheDocument();
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
  });
});
