// Types of the M4 contract C9 (test groups of an assignment).

export type TestGroupKind = "io" | "driver";
export type TestGroupCompare = "exact" | "trim";

export interface TestGroupView {
  id: string;
  assignmentId: string;
  name: string;
  visibility: "public" | "hidden";
  kind: TestGroupKind;
  compare: TestGroupCompare;
  // null: the group uses the command of the assignment.
  compileCommand: string | null;
  effectiveCompileCommand: string | null;
  filename: string;
  size: number;
  caseNames: string[];
  createdAt: string;
  updatedAt: string;
}
