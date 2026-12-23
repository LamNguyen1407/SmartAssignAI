import axiosClient from "@/config/axios.config";
import type {
  AssignmentOutcome,
  AssignmentOutcomesView,
  CourseDetail,
  CourseOutcome,
  CourseOutcomesView,
} from "@/interface/outcome.interface";

export const fetchCourse = async (courseId: string): Promise<CourseDetail> => {
  const res = await axiosClient.get(`/course/${courseId}`);
  return res.data;
};

export const updateCourseOutcomes = async (
  courseId: string,
  body: { outcomes: CourseOutcome[]; revision: number },
): Promise<CourseOutcomesView> => {
  const res = await axiosClient.put(`/course/${courseId}/outcomes`, body);
  return res.data;
};

export const fetchAssignmentOutcomes = async (
  assignmentId: string,
): Promise<AssignmentOutcomesView> => {
  const res = await axiosClient.get(`/assignments/${assignmentId}/outcomes`);
  return res.data;
};

export const putAssignmentOutcomes = async (
  assignmentId: string,
  body: { outcomes: AssignmentOutcome[]; outcomeThreshold: number; revision: number },
): Promise<AssignmentOutcomesView> => {
  const res = await axiosClient.put(`/assignments/${assignmentId}/outcomes`, body);
  return res.data;
};
