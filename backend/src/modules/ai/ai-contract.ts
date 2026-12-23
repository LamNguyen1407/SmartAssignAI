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
  suggestions: { protectedIdentifiers: string[] };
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
  expectedExitCode: number;
  durationMs: number;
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

export interface AssessmentJobView extends Omit<JobView, 'result'> {
  submissionId: string | null; // null với job `ingestion`
  result: AssessmentResult | null;
}

export interface JobStatsView {
  counts: {
    type: string;
    status: string;
    count: number;
    oldestCreatedAt: string;
  }[];
}
