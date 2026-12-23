import axiosClient from "@/config/axios.config";
import type { CheckConfigView } from "@/interface/checkConfig.interface";

export const fetchCheckConfig = async (
  assignmentId: string,
): Promise<CheckConfigView> => {
  const res = await axiosClient.get(`/assignments/${assignmentId}/check-config`);
  return res.data;
};
