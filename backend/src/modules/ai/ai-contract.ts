import { SpecFormat } from 'src/model/schemas/document.schema';

// Kiểu TS của hợp đồng K2-K3, K16-K19 với ai-api (camelCase). Response đọc theo luật
// "chỉ thêm": field lạ được bỏ qua, không bị từ chối.

export interface IngestionRequest {
  kind: 'spec';
  documentId: string;
  assignmentId: string;
  courseId: string;
  storageId: string;
  version: number;
  format: SpecFormat;
  filename: string;
  language: 'vi' | 'en';
  context: { courseName: string; assignmentTitle: string };
}

// Bản đề mới của một bài đã có bản hiện hành (K17).
export interface SpecIngestionRequest extends IngestionRequest {
  previousDocumentId?: string;
}

// Một mục FAQ (K16): `documentId` là `_id` của `FaqEntry`, `version` là `appliesFromVersion`.
export interface FaqIngestionRequest {
  kind: 'faq';
  documentId: string;
  assignmentId: string;
  courseId: string;
  version: number;
  faq: { seq: number; question: string; answer: string };
  context: { courseName: string; assignmentTitle: string };
}

export type AnyIngestionRequest = SpecIngestionRequest | FaqIngestionRequest;

export interface JobError {
  code: string;
  message: string;
}

export interface OutlineEntry {
  ref: string;
  page: number | null;
  sectionPath: string[];
  sectionNo: string | null;
}

// Khác biệt giữa hai phiên bản đề (K18).
export interface VersionDiffSection {
  status: 'changed' | 'added' | 'removed';
  oldKey: string | null;
  newKey: string | null;
  oldTitle: string | null;
  newTitle: string | null;
  ops: {
    tag: 'equal' | 'replace' | 'delete' | 'insert';
    old: string;
    new: string;
  }[];
  truncated?: boolean | null; // chính mục này mất chữ (C20); vắng hoặc null: job trước M6
}

export interface VersionDiffResult {
  previousDocumentId: string;
  previousVersion: number;
  sections: VersionDiffSection[];
  unchangedCount: number;
  truncated: boolean;
}

export interface IngestionResult {
  ingestRunId: string;
  unitCount: number;
  chunkCount: number;
  specTokens: number;
  tokenEstimate: string;
  outline: OutlineEntry[];
  warnings: { code: string; count: number | null }[]; // null: cảnh báo không đếm được
  suggestions: {
    protectedIdentifiers: string[];
    outcomes?: { code: string; description: string }[]; // ai-api trước M5 không gửi
  };
  embeddingModel: string;
  // Vắng mặt hoặc null khi request không có `previousDocumentId` (K18).
  versionDiff?: VersionDiffResult | null;
  changeSummaryDraft?: { text: string; model: string } | null;
}

export interface JobView {
  jobId: string;
  type: string; // tập mở: M1 chỉ sinh "ingestion"
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  stage: string; // tập riêng của từng type
  attempts: number;
  documentId: string | null; // null với job không có tài liệu (M4)
  error: JobError | null;
  result: IngestionResult | null;
  createdAt: string;
  updatedAt: string;
}

// Nhúng lại một đề đã `ready` (C19). `remaining > 0`: còn chunk cũ, gọi tiếp.
export interface ReembedRequest {
  dryRun: boolean;
  limit?: number; // 1..200
}

export interface ReembedResponse {
  chunks: number;
  stale: number;
  updated: number;
  remaining: number;
}

// Điểm phản hồi (K19): không có chỗ cho chữ sinh viên gõ.
export interface FeedbackRequest {
  traceId: string;
  rating: 'correct' | 'wrong';
}

// Kiểu TS của hợp đồng K5-K6 (POST /v1/answers/stream).
export interface AnswerHistoryItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

export interface AnswerRequest {
  requestId: string;
  assignmentId: string;
  specDocumentId: string;
  question: string;
  history: AnswerHistoryItem[];
  historySummary: string;
  userRef: string;
  policy: { protectedIdentifiers: string[]; maxCodeLines: number };
  modeOverride: null | 'full_context' | 'retrieval';
}

export interface Citation {
  documentId: string;
  version: number;
  ref: string;
  page: number | null;
  section: string;
  sectionNo: string | null;
  quote: string;
  kind: 'spec' | 'faq';
}

export interface AnswerUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  thinkingTokens: number;
  llmCalls: number;
  model: string;
  provider: string;
}

export interface AnswerChecks {
  citationsDropped: number;
  codeBlocksReplaced: number;
  codeBlocksReviewed?: number; // ai-api trước M2 không gửi
  faqUnits?: number; // hai field này: ai-api trước M3 không gửi
  faqUnitsOmitted?: number;
}

export type AnswerStatusValue =
  | 'answered'
  | 'general'
  | 'not_in_spec'
  | 'declined_code'
  | 'out_of_scope'
  | 'low_confidence';

// `ref` đã dùng ở chế độ `retrieval` (K11); chỉ phục vụ đánh giá, không lưu.
export interface RetrievalPayload {
  chunkRefs: string[];
  unitRefs: string[];
  identifierRefs: string[];
}

// Field lạ của mốc sau đi theo `final` nguyên vẹn (luật "chỉ thêm", K1).
export interface FinalPayload {
  status: AnswerStatusValue;
  answer: string;
  citations: Citation[];
  mode: 'full_context' | 'retrieval';
  usage: AnswerUsage;
  traceId: string | null;
  suggestedTitle: string | null;
  checks: AnswerChecks;
  retrieval?: RetrievalPayload | null;
  [extra: string]: unknown;
}

export interface MemoryPayload {
  historySummary: string;
  summarizedUntil: string;
  usage: AnswerUsage;
}

export interface ErrorPayload {
  code: string;
  message: string;
  retryable: boolean;
}

export interface StepPayload {
  name: string;
}

export interface DeltaPayload {
  text: string;
}

export type AnswerEvent =
  | { event: 'step'; data: StepPayload }
  | { event: 'delta'; data: DeltaPayload }
  | { event: 'final'; data: FinalPayload }
  | { event: 'memory'; data: MemoryPayload }
  | { event: 'error'; data: ErrorPayload };

// Kiểu TS của hợp đồng C2-C4 (POST /v1/assessments, job `assessment`, M4).
export interface AssessmentRequest {
  submissionId: string;
  assignmentId: string;
  mode: 'self_check' | 'assessment';
  studentRef: string;
  files: { name: string; storageId: string; sha256: string; size: number }[];
  starter: { storageId: string; filename: string } | null;
  compileCommand: string;
  submitFiles: string[];
  rules: { allowedIncludes: string[]; bannedPatterns: string[] };
  testGroups: {
    groupId: string;
    name: string;
    visibility: 'public' | 'hidden';
    kind: 'io' | 'driver';
    compileCommand: string;
    compare: 'exact' | 'trim';
    storageId: string;
  }[];
  // H1 (M5): chỉ gửi khi `mode = "assessment"`.
  llmReviewAllowed?: boolean;
  criteria?: CriterionSnapshot[];
  outcomes?: OutcomeSnapshot[];
  outcomeThreshold?: number;
  policy?: { protectedIdentifiers: string[]; maxCodeLines: number };
  redactedLines?: Record<string, number[]>; // số dòng đếm từ 1, theo tên file
}

export type StaticRule =
  | { kind: 'sanitizer_clean' }
  | { kind: 'cppcheck_no_errors' }
  | { kind: 'max_cyclomatic'; max: number };

export type CriterionSnapshot = {
  code: string;
  title: string;
  description: string;
  levels: string[];
  outcomeCodes: string[];
  weight: number;
  threshold: number;
} & (
  | { evidence: 'tests'; config: { groups: string[] } }
  | { evidence: 'static'; config: { rules: StaticRule[] } }
  | { evidence: 'review'; config: Record<string, never> }
);

export interface OutcomeSnapshot {
  code: string;
  description: string;
  courseOutcomeCodes: string[];
}

export interface AssessmentSummary {
  rulesOk: boolean;
  compileOk: boolean;
  testsPassed: number;
  testsTotal: number;
  memoryClean: boolean | null; // null: chưa đo được
}

export interface AssessmentBuild {
  ok: boolean;
  status:
    | 'ok'
    | 'failed'
    | 'time_limit'
    | 'memory_limit'
    | 'output_limit'
    | 'skipped';
  exitCode: number | null;
  log: string;
  logTruncated: boolean;
}

export interface AssessmentCase {
  name: string;
  verdict:
    | 'passed'
    | 'wrong_output'
    | 'wrong_exit_code'
    | 'runtime_error'
    | 'time_limit'
    | 'memory_limit'
    | 'output_limit'
    | 'not_run';
  exitCode: number | null;
  expectedExitCode: number | null; // null: case của nhóm ẩn (M5)
  durationMs: number | null;
  diff: { line: number; expected: string | null; actual: string | null } | null;
  stderr: string | null;
}

export interface AssessmentGroup {
  groupId: string;
  name: string;
  kind: 'io' | 'driver';
  visibility: 'public' | 'hidden';
  status: 'ran' | 'skipped';
  skippedReason: string | null;
  build: AssessmentBuild | null;
  passed: number;
  total: number;
  cases: AssessmentCase[];
}

export interface AssessmentResult {
  schemaVersion: number;
  mode: 'self_check' | 'assessment';
  summary: AssessmentSummary;
  rules: {
    ok: boolean;
    violations: {
      code: string;
      file: string;
      line: number | null;
      detail: string;
    }[];
  };
  compile: AssessmentBuild & { sanitizer: AssessmentBuild };
  tests: {
    groups: AssessmentGroup[];
    memory: {
      checked: boolean;
      detected: boolean;
      skippedReason: string | null;
      findings: {
        code: string;
        groupId: string;
        case: string;
        summary: string;
      }[];
    };
  };
  environment: {
    image: string;
    runTimeLimitMs: number;
    runMemoryMb: number;
    outputLimitBytes: number;
    sanitizerTimeFactor: number;
  };
}

// Kiểu TS của hợp đồng H2 (kết quả job khi `mode = "assessment"`, M5).
export type EvidenceRef =
  | {
      kind: 'test_group';
      groupId: string;
      name: string;
      visibility: 'public' | 'hidden';
      passed: number;
      total: number;
    }
  | { kind: 'static_rule'; rule: string; ok: boolean | null; detail: string }
  | { kind: 'code'; file: string; line: number };

export interface StaticAnalysis {
  image: string;
  cppcheck: {
    status: 'ok' | 'tool_error';
    reason: null | 'image_missing' | 'tool_failed' | 'unreadable';
    errorCount: number;
    warningCount: number;
    findings: {
      id: string;
      severity: string;
      file: string;
      line: number;
      message: string;
    }[];
  };
  lizardStatus: 'ok' | 'tool_error';
  functions: {
    file: string;
    name: string;
    startLine: number;
    endLine: number;
    ccn: number;
    nloc: number;
  }[];
}

export interface CriterionResult {
  code: string;
  title: string;
  evidence: 'tests' | 'static' | 'review';
  weight: number;
  threshold: number;
  outcomeCodes: string[];
  levels: string[];
  score: number | null;
  passed: boolean | null;
  aiLevel: number | null;
  aiComment: string | null;
  evidenceRefs: EvidenceRef[];
}

export interface ReviewOutcome {
  status: 'done' | 'skipped' | 'failed';
  reason:
    | null
    | 'not_allowed'
    | 'disabled'
    | 'no_targets'
    | 'invalid_output'
    | 'provider_unavailable'
    | 'interrupted'
    | 'no_room_for_code'
    | 'internal_error';
  droppedComments: number;
  model: string | null;
  traceId: string | null;
  // Số dòng code AI đọc được trọn (không bị ẩn hay cắt) và tổng số dòng của bài; null khi S5 không dựng prompt.
  linesSent: number | null;
  linesTotal: number | null;
}

export interface OutcomeJobResult extends AssessmentResult {
  static: StaticAnalysis;
  criteria: CriterionResult[];
  review: ReviewOutcome;
  outcomes: {
    level: 'assignment' | 'course';
    code: string;
    attainment: number | null;
    met: boolean | null;
  }[];
  outcomeDefs: OutcomeSnapshot[];
  outcomeThreshold: number;
  suggestions: string[];
}

export interface AssessmentJobView extends Omit<JobView, 'result'> {
  submissionId: string | null; // null với job `ingestion`
  result: AssessmentResult | OutcomeJobResult | null;
}

export interface JobStatsView {
  counts: {
    type: string;
    status: string;
    count: number;
    oldestCreatedAt: string;
  }[];
}

// Request và response của C6 (hợp đồng M6). `null` ở hai số đếm nghĩa là "dưới 5 sinh viên".
export interface ImprovementDraftRequest {
  requestId: string;
  assignmentId: string;
  userRef: string;
  assignmentTitle: string;
  specVersion: number;
  policy: { protectedIdentifiers: string[]; maxCodeLines: number };
  rows: {
    section: string;
    title: string | null;
    questionCount: number | null;
    escalationCount: number | null;
    wrongFeedbackRate: number | null;
    criteria: {
      code: string;
      title: string;
      failRate: number | null;
      meanScore: number | null;
    }[];
  }[];
  unmapped: { questionCount: number | null; escalationCount: number | null };
  outcomes: {
    code: string;
    description: string;
    meanAttainment: number | null;
    passRate: number | null;
  }[];
}

export interface ImprovementDraftResponse {
  draft: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    thinkingTokens: number;
    llmCalls: number;
    model: string;
    provider: string;
  };
  traceId: string | null;
  promptVersion: string;
  checks: { codeBlocksReplaced: number };
}
