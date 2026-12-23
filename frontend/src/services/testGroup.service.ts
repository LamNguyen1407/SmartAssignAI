import axiosClient from "@/config/axios.config";
import type {
  TestGroupCompare,
  TestGroupKind,
  TestGroupView,
} from "@/interface/testGroup.interface";

const MULTIPART = { headers: { "Content-Type": "multipart/form-data" } };

export const fetchTestGroups = async (assignmentId: string): Promise<TestGroupView[]> => {
  const res = await axiosClient.get(`/assignments/${assignmentId}/test-groups`);
  return res.data;
};

export const createTestGroup = async (
  assignmentId: string,
  body: {
    file: File;
    name: string;
    kind: TestGroupKind;
    compare: TestGroupCompare;
    visibility: TestGroupView["visibility"];
    compileCommand?: string;
  },
): Promise<TestGroupView> => {
  const formData = new FormData();
  formData.append("file", body.file);
  formData.append("name", body.name);
  formData.append("kind", body.kind);
  formData.append("compare", body.compare);
  formData.append("visibility", body.visibility);
  if (body.compileCommand) formData.append("compileCommand", body.compileCommand);
  const res = await axiosClient.post(
    `/assignments/${assignmentId}/test-groups`,
    formData,
    MULTIPART,
  );
  return res.data;
};

export const updateTestGroup = async (
  assignmentId: string,
  groupId: string,
  body: { name?: string; compare?: TestGroupCompare; compileCommand?: string | null },
): Promise<TestGroupView> => {
  const res = await axiosClient.patch(
    `/assignments/${assignmentId}/test-groups/${groupId}`,
    body,
  );
  return res.data;
};

export const replaceTestGroupFile = async (
  assignmentId: string,
  groupId: string,
  file: File,
): Promise<TestGroupView> => {
  const formData = new FormData();
  formData.append("file", file);
  const res = await axiosClient.put(
    `/assignments/${assignmentId}/test-groups/${groupId}/file`,
    formData,
    MULTIPART,
  );
  return res.data;
};

export const deleteTestGroup = async (assignmentId: string, groupId: string): Promise<void> => {
  await axiosClient.delete(`/assignments/${assignmentId}/test-groups/${groupId}`);
};
