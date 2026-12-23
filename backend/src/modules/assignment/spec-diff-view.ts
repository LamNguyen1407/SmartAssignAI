import { ChangeSummary, DocumentFile } from 'src/model/schemas/document.schema';
import { VersionDiffSection } from '../ai/ai-contract';

// Hình của K21 (phụ lục hợp đồng M3); chỉ tới giảng viên.
export interface SpecVersionDiffView {
  documentId: string;
  version: number;
  previous: { documentId: string; version: number } | null;
  state: 'none' | 'pending' | 'ready' | 'unavailable';
  sections: VersionDiffSection[];
  unchangedCount: number;
  truncated: boolean;
  changeSummary: Pick<ChangeSummary, 'text' | 'source' | 'status'> | null;
}

function stateOf(doc: DocumentFile): SpecVersionDiffView['state'] {
  if (!doc.previousDocumentId) return 'none';
  if (doc.ingestStatus === 'queued' || doc.ingestStatus === 'running') {
    return 'pending';
  }
  return doc.ingestStatus === 'ready' && doc.versionDiff
    ? 'ready'
    : 'unavailable';
}

// Bản trước đã bị xoá thì lấy số phiên bản từ diff đã lưu; chưa có diff thì `previous` là null.
export function toSpecVersionDiffView(
  doc: DocumentFile,
  previous: DocumentFile | null,
): SpecVersionDiffView {
  const state = stateOf(doc);
  const diff = state === 'ready' ? doc.versionDiff : null;
  const summary = doc.changeSummary;
  const previousVersion = previous?.version ?? diff?.previousVersion;
  return {
    documentId: String(doc._id),
    version: doc.version,
    previous: previousVersion
      ? {
          documentId: String(doc.previousDocumentId),
          version: previousVersion,
        }
      : null,
    state,
    sections: diff?.sections ?? [],
    unchangedCount: diff?.unchangedCount ?? 0,
    truncated: diff?.truncated ?? false,
    changeSummary: summary
      ? { text: summary.text, source: summary.source, status: summary.status }
      : null,
  };
}
