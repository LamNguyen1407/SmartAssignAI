import { queryOptions } from "@tanstack/react-query";
import { fetchAssessment } from "./assessment.service";
import { fetchCriteria } from "./criterion.service";
import { fetchAssignmentOutcomes, fetchCourse } from "./outcome.service";

export const outcomeKeys = {
  course: (courseId: string) => ["outcomes", "course", courseId] as const,
  assignment: (assignmentId: string) => ["outcomes", "assignment", assignmentId] as const,
};

export const criterionKeys = {
  list: (assignmentId: string) => ["criteria", assignmentId] as const,
};

export const assessmentKeys = {
  detail: (id: string) => ["assessments", "detail", id] as const,
};

export const courseOutcomesQueryOptions = (courseId: string) =>
  queryOptions({
    queryKey: outcomeKeys.course(courseId),
    queryFn: () => fetchCourse(courseId),
  });

export const assignmentOutcomesQueryOptions = (assignmentId: string) =>
  queryOptions({
    queryKey: outcomeKeys.assignment(assignmentId),
    queryFn: () => fetchAssignmentOutcomes(assignmentId),
  });

export const criteriaQueryOptions = (assignmentId: string) =>
  queryOptions({
    queryKey: criterionKeys.list(assignmentId),
    queryFn: () => fetchCriteria(assignmentId),
  });

export const assessmentQueryOptions = (id: string) =>
  queryOptions({
    queryKey: assessmentKeys.detail(id),
    queryFn: () => fetchAssessment(id),
  });
