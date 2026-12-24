import axiosClient from "@/config/axios.config";
import type { FaqView } from "@/interface/lecturerLoop.interface";

type FaqContent = {
  question: string;
  answer: string;
  appliesFromVersion?: number;
  acknowledgePersonalData?: true;
};

export const fetchFaq = async (
  assignmentId: string,
  status?: FaqView["status"],
): Promise<FaqView[]> => {
  const res = await axiosClient.get("/faq", { params: { assignmentId, status } });
  return res.data;
};

export const createFaq = async (
  body: FaqContent & { assignmentId: string },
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
