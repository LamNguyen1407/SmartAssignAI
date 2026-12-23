// Types of the M5 contract H4 (learning outcomes of a course and of an assignment).

export interface CourseOutcome {
  code: string;
  description: string;
}

export interface AssignmentOutcome extends CourseOutcome {
  courseOutcomeCodes: string[];
}

// `GET /course/:id`; a course saved before M5 has no outcomes and no revision.
export interface CourseDetail {
  _id: string;
  name: string;
  outcomes?: CourseOutcome[];
  outcomesRevision?: number;
}

// `PUT /course/:id/outcomes`.
export interface CourseOutcomesView {
  id: string;
  name: string;
  outcomes: CourseOutcome[];
  outcomesRevision: number;
}

export interface AssignmentOutcomesView {
  assignmentId: string;
  outcomes: AssignmentOutcome[];
  outcomeThreshold: number;
  revision: number;
  // Read from the current version of the spec.
  suggestedOutcomes: CourseOutcome[];
}
