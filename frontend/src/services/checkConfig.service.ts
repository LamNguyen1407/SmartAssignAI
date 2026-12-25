import axiosClient from "@/config/axios.config";
import type { CheckConfigView, CheckRules, StarterView } from "@/interface/checkConfig.interface";

export const fetchCheckConfig = async (
  assignmentId: string,
): Promise<CheckConfigView> => {
  const res = await axiosClient.get(`/assignments/${assignmentId}/check-config`);
  return res.data;
};

export const updateCheckConfig = async (
  assignmentId: string,
  // C15: with `revision` the server refuses to overwrite a newer configuration.
  body: {
    compileCommand: string | null;
    submitFiles: string[];
    rules: CheckRules;
    revision?: number;
  },
): Promise<CheckConfigView> => {
  const res = await axiosClient.put(`/assignments/${assignmentId}/check-config`, body);
  return res.data;
};

export const uploadStarter = async (
  assignmentId: string,
  file: File,
): Promise<StarterView> => {
  const formData = new FormData();
  formData.append("file", file);
  const res = await axiosClient.put(`/assignments/${assignmentId}/starter`, formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data;
};

export const deleteStarter = async (assignmentId: string): Promise<void> => {
  await axiosClient.delete(`/assignments/${assignmentId}/starter`);
};
