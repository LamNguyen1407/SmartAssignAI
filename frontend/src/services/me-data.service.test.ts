import { afterEach, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import { deleteMyData } from "./me-data.service";

afterEach(() => vi.restoreAllMocks());

it("deleteMyData calls DELETE /me/data and returns res.data (C8)", async () => {
  const body = { deleted: { messages: 4, account: 1 }, gradingJobs: "pending" };
  const del = vi.spyOn(axiosClient, "delete").mockResolvedValue({ data: body } as never);
  await expect(deleteMyData()).resolves.toEqual(body);
  expect(del).toHaveBeenCalledExactlyOnceWith("/me/data");
});
