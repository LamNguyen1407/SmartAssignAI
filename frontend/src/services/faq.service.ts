import axiosClient from "@/config/axios.config";
import type { FaqView, PersonalDataKind } from "@/interface/lecturerLoop.interface";

type FaqContent = {
  question: string;
  answer: string;
  appliesFromVersion?: number;
  acknowledgePersonalData?: true;
  acknowledgedKinds?: PersonalDataKind[];
};

export const fetchFaq = async (
  assignmentId: string,
  status?: FaqView["status"],
): Promise<FaqView[]> => {
  const res = await axiosClient.get("/faq", { params: { assignmentId, status } });
  return res.data;
};

// C16: a repeat with the same `clientKey` returns the entry of the first attempt.
export const createFaq = async (
  body: FaqContent & { assignmentId: string; clientKey?: string },
): Promise<FaqView> => {
  const res = await axiosClient.post("/faq", body);
  return res.data;
};

export const reviseFaq = async (id: string, body: FaqContent): Promise<FaqView> => {
  const res = await axiosClient.post(`/faq/${id}/revise`, body);
  return res.data;
};

export const retireFaq = async (id: string): Promise<FaqView> => {
  const res = await axiosClient.post(`/faq/${id}/retire`);
  return res.data;
};
