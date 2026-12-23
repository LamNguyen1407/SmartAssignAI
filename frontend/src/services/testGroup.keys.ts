import { queryOptions } from "@tanstack/react-query";
import { fetchTestGroups } from "./testGroup.service";

export const testGroupKeys = {
  list: (assignmentId: string) => ["test-groups", assignmentId] as const,
};

export const testGroupsQueryOptions = (assignmentId: string) =>
  queryOptions({
    queryKey: testGroupKeys.list(assignmentId),
    queryFn: () => fetchTestGroups(assignmentId),
  });
