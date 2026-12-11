import { afterEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import { getLlmConsent, giveLlmConsent } from "./consent.service";

afterEach(() => vi.restoreAllMocks());

describe("consent.service (K9)", () => {
  it("getLlmConsent calls GET /me/llm-consent and returns res.data", async () => {
    const get = vi
      .spyOn(axiosClient, "get")
      .mockResolvedValue({ data: { consentedAt: null, version: 1 } } as never);
    await expect(getLlmConsent()).resolves.toEqual({ consentedAt: null, version: 1 });
    expect(get).toHaveBeenCalledWith("/me/llm-consent");
  });

  it("giveLlmConsent calls POST /me/llm-consent and returns res.data", async () => {
    const post = vi
      .spyOn(axiosClient, "post")
      .mockResolvedValue({ data: { consentedAt: "2026-12-11T00:00:00Z", version: 1 } } as never);
    await expect(giveLlmConsent()).resolves.toEqual({
      consentedAt: "2026-12-11T00:00:00Z",
      version: 1,
    });
    expect(post).toHaveBeenCalledWith("/me/llm-consent");
  });
});
