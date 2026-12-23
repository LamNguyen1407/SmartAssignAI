import axiosClient from "@/config/axios.config";
import type { CriterionInput, CriterionView } from "@/interface/criterion.interface";

export const fetchCriteria = async (assignmentId: string): Promise<CriterionView[]> => {
  const res = await axiosClient.get(`/assignments/${assignmentId}/criteria`);
  return res.data;
};

export const createCriterion = async (
  assignmentId: string,
  body: CriterionInput,
): Promise<CriterionView> => {
  const res = await axiosClient.post(`/assignments/${assignmentId}/criteria`, body);
  return res.data;
};

// The code of a criterion cannot change, so the server refuses it here.
export const updateCriterion = async (
  id: string,
  body: Omit<CriterionInput, "code"> & { revision: number },
): Promise<CriterionView> => {
  const res = await axiosClient.patch(`/criteria/${id}`, body);
  return res.data;
};

export const deleteCriterion = async (id: string): Promise<void> => {
  await axiosClient.delete(`/criteria/${id}`);
};
