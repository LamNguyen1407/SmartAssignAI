import { queryOptions } from "@tanstack/react-query";
import type { EscalationStatus } from "@/interface/lecturerLoop.interface";
import { fetchEscalations } from "./escalation.service";
import { fetchSessionEscalations } from "./message.service";

type ListParams = { assignmentId?: string; status?: EscalationStatus };

export const escalationKeys = {
  all: ["escalations"] as const,
  list: (params: ListParams) => ["escalations", "list", params] as const,
  session: (sessionId: string) => ["escalations", "session", sessionId] as const,
};

export const escalationsQueryOptions = (params: ListParams) =>
  queryOptions({
    queryKey: escalationKeys.list(params),
    queryFn: () => fetchEscalations(params),
    refetchInterval: params.status === "open" ? 60_000 : false,
    refetchIntervalInBackground: false,
  });

export const sessionEscalationsQueryOptions = (sessionId: string) =>
  queryOptions({
    queryKey: escalationKeys.session(sessionId),
    queryFn: () => fetchSessionEscalations(sessionId),
  });
