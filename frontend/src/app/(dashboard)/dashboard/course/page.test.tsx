import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "react-toastify";
import Swal from "sweetalert2";
import { afterEach, expect, it, vi } from "vitest";
import { getErrorMessage } from "@/lib/api-error";
import * as courses from "@/services/course.service";
import { axiosError } from "@/test/axios-error";
import CoursePage from "./page";

afterEach(() => vi.restoreAllMocks());

it.each([
  [400, "Môn học đang có tài liệu hoặc bài tập lớn nên chưa xoá được"],
  [500, getErrorMessage(axiosError(500, {}))],
])("tells why a course was not deleted: %i", async (status, message) => {
  vi.spyOn(courses, "getCourseWithFiles").mockResolvedValue([
    { _id: "c1", id: "CO1", name: "Môn A", fileList: [] },
  ]);
  vi.spyOn(courses, "deleteCourse").mockRejectedValue(axiosError(status, { statusCode: status }));
  vi.spyOn(Swal, "fire").mockResolvedValue({ isConfirmed: true } as never);
  const toastError = vi.spyOn(toast, "error").mockReturnValue("t");
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CoursePage />
    </QueryClientProvider>,
  );
  await screen.findByText("Môn A");
  await userEvent.click(screen.getByRole("button", { name: "delete" }));
  await waitFor(() => expect(toastError).toHaveBeenCalledExactlyOnceWith(message));
});
