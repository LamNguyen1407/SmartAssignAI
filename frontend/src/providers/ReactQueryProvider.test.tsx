import { useQuery } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { AxiosError, type AxiosResponse } from "axios";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getErrorMessage } from "@/lib/api-error";
import ReactQueryProvider from "./ReactQueryProvider";

const failure = (status: number) =>
  new AxiosError("SECRET", undefined, undefined, undefined, { status, data: {} } as AxiosResponse);

function Page({ load }: { load: () => Promise<string> }) {
  const query = useQuery({ queryKey: ["page"], queryFn: load });
  return <p>{query.isError ? getErrorMessage(query.error) : (query.data ?? "Đang tải")}</p>;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const renderPage = (load: () => Promise<string>) =>
  render(
    <ReactQueryProvider>
      <Page load={load} />
    </ReactQueryProvider>,
  );

it("a 403 is shown after one request", async () => {
  const load = vi.fn().mockRejectedValue(failure(403));
  renderPage(load);
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(screen.getByText("Bạn không có quyền thực hiện thao tác này")).toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(load).toHaveBeenCalledTimes(1);
});

it("a 503 is tried again", async () => {
  const load = vi.fn().mockRejectedValueOnce(failure(503)).mockResolvedValue("nội dung");
  renderPage(load);
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(screen.getByText("Đang tải")).toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(2_000));
  expect(screen.getByText("nội dung")).toBeInTheDocument();
  expect(load).toHaveBeenCalledTimes(2);
});
