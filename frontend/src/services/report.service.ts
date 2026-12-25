import axiosClient from "@/config/axios.config";
import type { QuestionReport } from "@/interface/lecturerLoop.interface";
import type {
  BridgeReportView,
  ImprovementDraftView,
  OutcomeReportView,
} from "@/interface/report.interface";

export const fetchQuestionReport = async (assignmentId: string): Promise<QuestionReport> => {
  const res = await axiosClient.get(`/assignments/${assignmentId}/reports/questions`);
  return res.data;
};

// Work that no lecturer has reviewed counts only when asked for.
const basisParams = (includeDraft: boolean) => ({
  params: includeDraft ? { include: "draft" } : {},
});

export const fetchOutcomeReport = async (
  assignmentId: string,
  includeDraft: boolean,
): Promise<OutcomeReportView> => {
  const res = await axiosClient.get(
    `/assignments/${assignmentId}/reports/outcomes`,
    basisParams(includeDraft),
  );
  return res.data;
};

export const fetchBridgeReport = async (
  assignmentId: string,
  includeDraft: boolean,
): Promise<BridgeReportView> => {
  const res = await axiosClient.get(
    `/assignments/${assignmentId}/reports/bridge`,
    basisParams(includeDraft),
  );
  return res.data;
};

export const fetchDrafts = async (assignmentId: string): Promise<ImprovementDraftView[]> => {
  const res = await axiosClient.get(`/assignments/${assignmentId}/reports/improvement-drafts`);
  return res.data;
};

export const createDraft = async (assignmentId: string): Promise<ImprovementDraftView> => {
  const res = await axiosClient.post(
    `/assignments/${assignmentId}/reports/improvement-drafts`,
    {},
  );
  return res.data;
};

export const updateDraft = async (
  assignmentId: string,
  draftId: string,
  editedText: string,
): Promise<ImprovementDraftView> => {
  const res = await axiosClient.patch(
    `/assignments/${assignmentId}/reports/improvement-drafts/${draftId}`,
    { editedText },
  );
  return res.data;
};
