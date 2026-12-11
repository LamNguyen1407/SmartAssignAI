import { queryOptions } from "@tanstack/react-query";
import axiosClient from "@/config/axios.config";

// K9: the payload is returned directly (no { message, data } wrapper).
export interface LlmConsent {
  consentedAt: string | null;
  version: number;
}

export const getLlmConsent = async (): Promise<LlmConsent> => {
  const res = await axiosClient.get("/me/llm-consent");
  return res.data;
};

export const giveLlmConsent = async (): Promise<{ consentedAt: string; version: number }> => {
  const res = await axiosClient.post("/me/llm-consent");
  return res.data;
};

export const consentKeys = { llm: () => ["llmConsent"] as const };

export const llmConsentQueryOptions = () =>
  queryOptions({ queryKey: consentKeys.llm(), queryFn: getLlmConsent });
