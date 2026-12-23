import { queryOptions } from "@tanstack/react-query";
import { fetchNotifications } from "./notification.service";

export const notificationKeys = {
  all: ["notifications"] as const,
  list: (unread: boolean) => ["notifications", "list", { unread }] as const,
};

export const notificationsQueryOptions = (unread: boolean) =>
  queryOptions({
    queryKey: notificationKeys.list(unread),
    queryFn: () => fetchNotifications(unread),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
