// Types of the M4 contract C9 (check configuration of an assignment).

export interface CheckRules {
  allowedIncludes: string[];
  bannedPatterns: string[];
}

export interface StarterView {
  documentId: string;
  filename: string;
  size: number;
  version: number;
  createdAt: string;
}

export interface CheckConfigView {
  assignmentId: string;
  compileCommand: string | null;
  submitFiles: string[];
  rules: CheckRules;
  starter: StarterView | null;
  ready: boolean;
  revision?: number; // C15 (M6)
}
