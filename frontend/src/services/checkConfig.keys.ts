import { queryOptions } from "@tanstack/react-query";
import { fetchCheckConfig } from "./checkConfig.service";

export const checkConfigKeys = {
  detail: (assignmentId: string) => ["check-config", assignmentId] as const,
};

export const checkConfigQueryOptions = (assignmentId: string) =>
  queryOptions({
    queryKey: checkConfigKeys.detail(assignmentId),
    queryFn: () => fetchCheckConfig(assignmentId),
  });
