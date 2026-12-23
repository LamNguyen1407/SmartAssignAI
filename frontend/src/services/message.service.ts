import axiosClient from "@/config/axios.config";
import type {
  EscalationStudentView,
  FeedbackRating,
  MessageFeedback,
} from "@/interface/lecturerLoop.interface";

// K21 returns the payload directly (no { message, data } wrapper), here and in
// the escalation, FAQ, notification and report services.

export const sendFeedback = async (
  messageId: string,
  body: { rating: FeedbackRating; reason?: string },
): Promise<{ messageId: string; feedback: MessageFeedback }> => {
  const res = await axiosClient.post(`/messages/${messageId}/feedback`, body);
  return res.data;
};

export const escalateMessage = async (messageId: string): Promise<EscalationStudentView> => {
  const res = await axiosClient.post(`/messages/${messageId}/escalate`, {});
  return res.data;
};

export const fetchSessionEscalations = async (
  sessionId: string,
): Promise<EscalationStudentView[]> => {
  const res = await axiosClient.get(`/chat/sessions/${sessionId}/escalations`);
  return res.data;
};
