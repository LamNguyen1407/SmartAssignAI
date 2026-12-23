import axiosClient from "@/config/axios.config";
import type { CheckConfigView, CheckRules } from "@/interface/checkConfig.interface";

export const fetchCheckConfig = async (
  assignmentId: string,
): Promise<CheckConfigView> => {
  const res = await axiosClient.get(`/assignments/${assignmentId}/check-config`);
  return res.data;
};

export const updateCheckConfig = async (
  assignmentId: string,
  body: { compileCommand: string | null; submitFiles: string[]; rules: CheckRules },
): Promise<CheckConfigView> => {
  const res = await axiosClient.put(`/assignments/${assignmentId}/check-config`, body);
  return res.data;
};
