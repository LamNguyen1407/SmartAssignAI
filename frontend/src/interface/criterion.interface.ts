// Types of the M5 contracts H1 and H4 (assessment criteria of an assignment).

export type CriterionEvidence = "tests" | "static" | "review";

export type StaticRule =
  | { kind: "sanitizer_clean" }
  | { kind: "cppcheck_no_errors" }
  | { kind: "max_cyclomatic"; max: number };

interface CriterionFields {
  code: string;
  title: string;
  description?: string;
  // Exactly 4 for `review`, none for the other kinds.
  levels?: string[];
  outcomeCodes: string[];
  specSections?: string[];
  weight?: number;
  threshold?: number;
}

export type CriterionInput = CriterionFields &
  (
    | { evidence: "tests"; config: { groups: string[] } }
    | { evidence: "static"; config: { rules: StaticRule[] } }
    | { evidence: "review"; config: Record<string, never> }
  );

export type CriterionView = CriterionInput & {
  id: string;
  assignmentId: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
};
