import { queryOptions } from "@tanstack/react-query";
import type { AssignmentStatus } from "@/interface/assignment.interface";
import {
  fetchAssignment,
  fetchAssignments,
  fetchSpecVersion,
  fetchSpecVersions,
} from "./assignment.service";

type ListParams = { courseId?: string; status?: AssignmentStatus };

export const assignmentKeys = {
  all: ["assignments"] as const,
  list: (params?: ListParams) => ["assignments", "list", params ?? {}] as const,
  detail: (id: string) => ["assignments", "detail", id] as const,
  specVersions: (id: string) => ["assignments", id, "specVersions"] as const,
  specVersion: (id: string, documentId: string) =>
    ["assignments", id, "specVersions", documentId] as const,
};

export const assignmentsQueryOptions = (params?: ListParams) =>
  queryOptions({
    queryKey: assignmentKeys.list(params),
    queryFn: () => fetchAssignments(params),
  });

export const assignmentQueryOptions = (id: string) =>
  queryOptions({
    queryKey: assignmentKeys.detail(id),
    queryFn: () => fetchAssignment(id),
  });

export const specVersionsQueryOptions = (id: string) =>
  queryOptions({
    queryKey: assignmentKeys.specVersions(id),
    queryFn: () => fetchSpecVersions(id),
  });

export const specVersionQueryOptions = (id: string, documentId: string) =>
  queryOptions({
    queryKey: assignmentKeys.specVersion(id, documentId),
    queryFn: () => fetchSpecVersion(id, documentId),
  });
