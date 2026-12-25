import { AxiosError } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import * as refreshModule from "@/lib/refresh";
import { axiosError } from "@/test/axios-error";
import { deleteMyData } from "./me-data.service";

afterEach(() => vi.restoreAllMocks());

it("deleteMyData calls DELETE /me/data and returns res.data (C8)", async () => {
  const body = { deleted: { messages: 4, account: 1 }, gradingJobs: "pending" };
  const del = vi.spyOn(axiosClient, "delete").mockResolvedValue({ data: body } as never);
  await expect(deleteMyData()).resolves.toEqual(body);
  expect(del).toHaveBeenCalledExactlyOnceWith("/me/data");
});

describe("when the access token is not accepted", () => {
  const adapter = axiosClient.defaults.adapter;
  afterEach(() => {
    axiosClient.defaults.adapter = adapter;
  });

  // Answers the requests in order; a status of 0 is a lost connection.
  function answer(...statuses: number[]) {
    const sent: string[] = [];
    axiosClient.defaults.adapter = async (config) => {
      sent.push(`${config.method} ${config.url}`);
      const status = statuses.shift()!;
      if (status === 0) throw new AxiosError("offline", "ERR_NETWORK", config);
      const response = { status, statusText: "", data: "body", headers: {}, config };
      if (status >= 400) throw new AxiosError("no", undefined, config, null, response);
      return response;
    };
    return sent;
  }

  it("renews the session and deletes", async () => {
    const sent = answer(401, 201, 200);
    await expect(deleteMyData()).resolves.toBe("body");
    expect(sent).toEqual(["delete /me/data", "post /auth/refresh", "delete /me/data"]);
  });

  it("passes the 401 on when there is no session to renew", async () => {
    const sent = answer(401, 400);
    await expect(deleteMyData()).rejects.toMatchObject({ response: { status: 401 } });
    expect(sent).toEqual(["delete /me/data", "post /auth/refresh"]);
  });

  it("does not renew the session of an account that is gone", async () => {
    const refresh = vi.spyOn(refreshModule, "refreshAccessToken");
    const gone = axiosError(401, { statusCode: 401, code: "account_gone", message: "x" });
    vi.spyOn(axiosClient, "delete").mockRejectedValue(gone);
    await expect(deleteMyData()).rejects.toBe(gone);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("does not take a lost connection for a refusal", async () => {
    answer(401, 0);
    await expect(deleteMyData()).rejects.toMatchObject({ code: "ERR_NETWORK" });
  });
});
