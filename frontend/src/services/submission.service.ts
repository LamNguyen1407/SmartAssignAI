import axiosClient from "@/config/axios.config";
import type {
  QuotaStatus,
  SubmissionListItem,
  SubmissionView,
} from "@/interface/submission.interface";

export const submitSelfCheck = async (
  assignmentId: string,
  files: File[],
): Promise<SubmissionView> => {
  const formData = new FormData();
  formData.append("mode", "self_check");
  for (const file of files) formData.append("files", file);
  const res = await axiosClient.post(
    `/assignments/${assignmentId}/submissions`,
    formData,
    { headers: { "Content-Type": "multipart/form-data" } },
  );
  return res.data;
};

export const fetchSubmission = async (id: string): Promise<SubmissionView> => {
  const res = await axiosClient.get(`/submissions/${id}`);
  return res.data;
};

export const fetchSelfCheckSubmissions = async (
  assignmentId: string,
): Promise<SubmissionListItem[]> => {
  const res = await axiosClient.get(`/assignments/${assignmentId}/submissions`, {
    params: { mode: "self_check", mine: true },
  });
  return res.data;
};

export const fetchSelfCheckQuota = async (): Promise<QuotaStatus> => {
  const res = await axiosClient.get("/self-check/quota");
  return res.data;
};
