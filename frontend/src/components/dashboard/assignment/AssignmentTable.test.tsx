import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AssignmentView } from "@/interface/assignment.interface";
import { readJsonFixture } from "@/test/fixtures";
import { AssignmentTable } from "./AssignmentTable";

const f8 = readJsonFixture<AssignmentView>("assignment-view.json");

function query(over: Partial<Parameters<typeof AssignmentTable>[0]["query"]>) {
  return { data: undefined, isLoading: false, isError: false, refetch: vi.fn(), ...over };
}

describe("AssignmentTable", () => {
  it("shows the F8 assignment with its labels", () => {
    render(<AssignmentTable query={query({ data: [f8] })} />);
    expect(screen.getByText("Trạm sạc xe điện")).toBeInTheDocument();
    expect(screen.getByText("Kỹ thuật lập trình")).toBeInTheDocument();
    expect(screen.getByText("Đang mở")).toBeInTheDocument();
  });

  it("explains an empty list", () => {
    render(<AssignmentTable query={query({ data: [] })} />);
    expect(
      screen.getByText("Chưa có bài tập lớn nào. Bấm “Tạo bài tập lớn” để bắt đầu."),
    ).toBeInTheDocument();
  });

  it("shows an error with a retry button", async () => {
    const refetch = vi.fn();
    render(<AssignmentTable query={query({ isError: true, refetch })} />);
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
