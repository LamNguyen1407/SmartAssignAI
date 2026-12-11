import { SpecFormat } from 'src/model/schemas/document.schema';

// Kiểu TS của hợp đồng K2-K3 với ai-api (camelCase). Response đọc theo luật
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

export interface IngestionResult {
  ingestRunId: string;
  unitCount: number;
  chunkCount: number;
  specTokens: number;
  tokenEstimate: string;
  outline: OutlineEntry[];
  warnings: { code: string; count: number }[];
  suggestions: { protectedIdentifiers: string[] };
  embeddingModel: string;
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
