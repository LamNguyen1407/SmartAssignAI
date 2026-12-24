// Types of contract K7. Only fields the frontend reads are declared (K1: additive).

export type AssignmentStatus = "draft" | "open" | "archived";
export type IngestStatus = "queued" | "running" | "ready" | "failed";

export interface AssignmentView {
  id: string;
  courseId: string;
  courseName: string;
  semester: string;
  index: number;
  title: string;
  status: AssignmentStatus;
  lecturerIds: string[];
  protectedIdentifiers: string[];
  currentSpecId: string | null;
  createdAt: string;
  updatedAt: string;
  // Only `GET /assignments/:id` has it.
  currentSpec?: {
    documentId: string;
    version: number;
    format: string;
    filename: string;
    changeSummary?: string; // only once a lecturer confirmed one (K21)
  } | null;
}

export interface OutlineEntry {
  ref: string;
  page: number | null;
  sectionPath: string[];
  sectionNo: string | null;
}

export interface IngestSummary {
  unitCount: number;
  specTokens: number;
  tokenEstimate: string;
  outline: OutlineEntry[];
  suggestedProtectedIdentifiers: string[];
}

export interface SpecVersionView {
  documentId: string;
  version: number;
  format: string;
  filename: string;
  size: number;
  language: "vi" | "en";
  ingestStatus: IngestStatus;
  ingestError: { code: string; message: string } | null;
  // count is null for warnings that have no count (ai WarningView.count: integer | null).
  ingestWarnings: { code: string; count: number | null }[];
  ingestSummary: IngestSummary | null;
  isCurrent: boolean;
  createdAt: string;
}

// Response of `GET …/spec-versions/:documentId`.
export type SpecVersionDetail = SpecVersionView & {
  protectedIdentifiers: string[];
};
