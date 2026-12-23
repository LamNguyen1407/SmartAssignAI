import axiosClient from "@/config/axios.config";
import type {
  OwnAssessmentItem,
  QuotaStatus,
  SubmissionListItem,
  SubmissionMode,
  SubmissionView,
} from "@/interface/submission.interface";

const submit = async (
  mode: SubmissionMode,
  assignmentId: string,
  files: File[],
): Promise<SubmissionView> => {
  const formData = new FormData();
  formData.append("mode", mode);
  for (const file of files) formData.append("files", file);
  const res = await axiosClient.post(
    `/assignments/${assignmentId}/submissions`,
    formData,
    { headers: { "Content-Type": "multipart/form-data" } },
  );
  return res.data;
};

export const submitSelfCheck = (assignmentId: string, files: File[]) =>
  submit("self_check", assignmentId, files);

// `reused` in the answer: the same files were already the latest submission.
export const submitForAssessment = (assignmentId: string, files: File[]) =>
  submit("assessment", assignmentId, files);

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

export interface AssessmentListFilters {
  source?: "student" | "bulk";
  latestOnly?: boolean;
  limit?: number;
}

export const fetchAssessmentSubmissions = async (
  assignmentId: string,
  { source, latestOnly, limit }: AssessmentListFilters,
): Promise<SubmissionListItem[]> => {
  const res = await axiosClient.get(`/assignments/${assignmentId}/submissions`, {
    params: { mode: "assessment", source, latestOnly: latestOnly || undefined, limit },
  });
  return res.data;
};

export const fetchMyAssessments = async (assignmentId: string): Promise<SubmissionListItem[]> => {
  const res = await axiosClient.get(`/assignments/${assignmentId}/submissions`, {
    params: { mode: "assessment", mine: true },
  });
  return res.data;
};

// Across all assignments, the ones no longer open included.
export const fetchOwnAssessments = async (): Promise<OwnAssessmentItem[]> => {
  const res = await axiosClient.get("/me/assessment-submissions");
  return res.data;
};

export const fetchSubmissionFile = async (
  id: string,
  index: number,
): Promise<{ name: string; content: string }> => {
  const res = await axiosClient.get(`/submissions/${id}/files/${index}`);
  return res.data;
};
