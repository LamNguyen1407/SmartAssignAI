import axiosClient from "@/config/axios.config";
import type {
  EscalationLecturerView,
  EscalationStatus,
  FaqView,
  PersonalDataKind,
} from "@/interface/lecturerLoop.interface";

export const fetchEscalations = async (params: {
  assignmentId?: string;
  status?: EscalationStatus;
}): Promise<EscalationLecturerView[]> => {
  const res = await axiosClient.get("/escalations", { params });
  return res.data;
};

export const answerEscalation = async (
  id: string,
  body: {
    question?: string;
    answer: string;
    appliesFromVersion?: number;
    acknowledgePersonalData?: true;
    acknowledgedKinds?: PersonalDataKind[];
  },
): Promise<{ escalation: EscalationLecturerView; faq: FaqView }> => {
  const res = await axiosClient.post(`/escalations/${id}/answer`, body);
  return res.data;
};

export const linkEscalation = async (
  id: string,
  faqEntryId: string,
): Promise<EscalationLecturerView> => {
  const res = await axiosClient.post(`/escalations/${id}/link`, { faqEntryId });
  return res.data;
};

export const closeEscalation = async (
  id: string,
  note: string,
): Promise<EscalationLecturerView> => {
  const res = await axiosClient.post(`/escalations/${id}/close`, { note });
  return res.data;
};
