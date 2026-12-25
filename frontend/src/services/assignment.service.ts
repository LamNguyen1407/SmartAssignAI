import axiosClient from "@/config/axios.config";
import type {
  AssignmentStatus,
  AssignmentView,
  SpecVersionDetail,
  SpecVersionView,
} from "@/interface/assignment.interface";
import type { SpecVersionDiffView } from "@/interface/lecturerLoop.interface";

// K7 returns the payload directly (no { message, data } wrapper).

export const fetchAssignments = async (params?: {
  courseId?: string;
  status?: AssignmentStatus;
}): Promise<AssignmentView[]> => {
  const res = await axiosClient.get("/assignments", { params });
  return res.data;
};

export const fetchOpenAssignments = async (): Promise<AssignmentView[]> => {
  const res = await axiosClient.get("/assignments", {
    params: { status: "open" },
  });
  return res.data;
};

export const fetchAssignment = async (id: string): Promise<AssignmentView> => {
  const res = await axiosClient.get(`/assignments/${id}`);
  return res.data;
};

export const createAssignment = async (body: {
  courseId: string;
  semester: string;
  index: number;
  title: string;
}): Promise<AssignmentView> => {
  const res = await axiosClient.post("/assignments", body);
  return res.data;
};

export const updateAssignment = async (
  id: string,
  body: {
    title?: string;
    status?: AssignmentStatus;
    protectedIdentifiers?: string[];
  },
): Promise<AssignmentView> => {
  const res = await axiosClient.patch(`/assignments/${id}`, body);
  return res.data;
};

export const fetchSpecVersions = async (
  id: string,
): Promise<SpecVersionView[]> => {
  const res = await axiosClient.get(`/assignments/${id}/spec-versions`);
  return res.data;
};

export const fetchSpecVersion = async (
  id: string,
  documentId: string,
): Promise<SpecVersionDetail> => {
  const res = await axiosClient.get(
    `/assignments/${id}/spec-versions/${documentId}`,
  );
  return res.data;
};

export const fetchSpecVersionDiff = async (
  id: string,
  documentId: string,
): Promise<SpecVersionDiffView> => {
  const res = await axiosClient.get(
    `/assignments/${id}/spec-versions/${documentId}/diff`,
  );
  return res.data;
};

export const uploadSpecVersion = async (
  id: string,
  file: File,
  language: "vi" | "en",
): Promise<SpecVersionView> => {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("language", language);
  const res = await axiosClient.post(
    `/assignments/${id}/spec-versions`,
    formData,
    { headers: { "Content-Type": "multipart/form-data" } },
  );
  return res.data;
};

export const confirmSpecVersion = async (
  id: string,
  documentId: string,
  protectedIdentifiers: string[],
  changeSummary?: string,
): Promise<AssignmentView> => {
  const res = await axiosClient.post(
    `/assignments/${id}/spec-versions/${documentId}/confirm`,
    changeSummary === undefined
      ? { protectedIdentifiers }
      : { protectedIdentifiers, changeSummary },
  );
  return res.data;
};

// C11: the confirmed summary becomes a draft again; nothing else of the version changes.
export const withdrawChangeSummary = async (
  id: string,
  documentId: string,
): Promise<AssignmentView> => {
  const res = await axiosClient.post(
    `/assignments/${id}/spec-versions/${documentId}/confirm`,
    { withdrawChangeSummary: true },
  );
  return res.data;
};

export const retrySpecVersion = async (
  id: string,
  documentId: string,
): Promise<SpecVersionView> => {
  const res = await axiosClient.post(
    `/assignments/${id}/spec-versions/${documentId}/retry`,
  );
  return res.data;
};

export const deleteSpecVersion = async (
  id: string,
  documentId: string,
): Promise<void> => {
  await axiosClient.delete(`/assignments/${id}/spec-versions/${documentId}`);
};
