import axiosClient from "@/config/axios.config";
import type { NotificationView } from "@/interface/lecturerLoop.interface";

export const fetchNotifications = async (unread: boolean): Promise<NotificationView[]> => {
  const res = await axiosClient.get("/notifications", { params: { unread } });
  return res.data;
};

export const markNotificationRead = async (id: string): Promise<void> => {
  await axiosClient.post(`/notifications/${id}/read`);
};
