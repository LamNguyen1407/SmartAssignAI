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
