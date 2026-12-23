import axiosClient from "@/config/axios.config";
import type { QuestionReport } from "@/interface/lecturerLoop.interface";

export const fetchQuestionReport = async (assignmentId: string): Promise<QuestionReport> => {
  const res = await axiosClient.get(`/assignments/${assignmentId}/reports/questions`);
  return res.data;
};
