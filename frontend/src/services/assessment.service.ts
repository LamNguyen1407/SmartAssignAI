import axiosClient from "@/config/axios.config";
import type {
  AssessmentPatch,
  AssessmentView,
  BulkUploadResult,
} from "@/interface/assessment.interface";

export const fetchAssessment = async (id: string): Promise<AssessmentView> => {
  const res = await axiosClient.get(`/assessments/${id}`);
  return res.data;
};

export const patchAssessment = async (
  id: string,
  patch: AssessmentPatch,
): Promise<AssessmentView> => {
  const res = await axiosClient.patch(`/assessments/${id}`, patch);
  return res.data;
};

export const reviewAssessment = async (id: string, revision: number): Promise<AssessmentView> => {
  const res = await axiosClient.post(`/assessments/${id}/review`, { revision });
  return res.data;
};

export const releaseAssessment = async (id: string, revision: number): Promise<AssessmentView> => {
  const res = await axiosClient.post(`/assessments/${id}/release`, { revision });
  return res.data;
};

export const withdrawAssessment = async (
  id: string,
  revision: number,
): Promise<AssessmentView> => {
  const res = await axiosClient.post(`/assessments/${id}/withdraw`, { revision });
  return res.data;
};

export const uploadClassZip = async (
  assignmentId: string,
  file: File,
  llmReviewAllowed: boolean,
): Promise<BulkUploadResult> => {
  const formData = new FormData();
  formData.append("file", file);
  // H4 names "true" as the only value; without the field the server does not allow it.
  if (llmReviewAllowed) formData.append("llmReviewAllowed", "true");
  const res = await axiosClient.post(`/assignments/${assignmentId}/submissions/bulk`, formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data;
};
