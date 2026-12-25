import {
  ANSWER_STATUSES,
  AnswerStatus,
} from 'src/model/schemas/message.schema';

// Hình của K21 (phụ lục hợp đồng M3).
export interface SectionStats {
  questions: number;
  escalations: number;
  rated: number;
  wrong: number;
  wrongRate: number | null;
}

export interface QuestionReport {
  assignmentId: string;
  generatedAt: string;
  totals: SectionStats & {
    declinedCode: number;
    answeredByFaq: number;
    byStatus: Record<AnswerStatus, number>;
  };
  sections: (SectionStats & { key: string; label: string })[];
  unsectioned: SectionStats;
}

// Một câu trả lời v2 còn tồn tại; "câu hỏi" của báo cáo là một tin như vậy (D1).
export interface ReportMessage {
  id: string;
  status: string;
  citations: { kind: string; section: string; sectionNo: string | null }[];
  feedback?: { rating: 'correct' | 'wrong' };
}

const LABEL_PREFIX = 'label:';
// Nhãn ai-api đặt cho đoạn của đề không có đầu mục; nó chỉ là số thứ tự, không phải tên mục.
const PASSAGE_LABEL = /^đoạn \d+$/i;
const LEADING_NUMBER = /^\s*(\d+(?:\.\d+)*)/;

// Khoá mục ổn định qua các phiên bản đề (Q13): số mục, không có số thì nhãn chuẩn hoá.
export function sectionKeyOf(c: {
  section: string;
  sectionNo: string | null;
}): { key: string; label: string } | null {
  const label = (c.section ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  const number = c.sectionNo || LEADING_NUMBER.exec(label)?.[1];
  if (number) return { key: number, label: label || number };
  if (!label || PASSAGE_LABEL.test(label)) return null;
  return { key: LABEL_PREFIX + label.toLocaleLowerCase('vi'), label };
}

// So từng phần số: 3.9 < 3.10 < 10; nhãn không số xếp sau cùng.
export function compareKeys(a: string, b: string): number {
  const aLabel = a.startsWith(LABEL_PREFIX);
  const bLabel = b.startsWith(LABEL_PREFIX);
  if (aLabel || bLabel) {
    return aLabel && bLabel ? a.localeCompare(b, 'vi') : aLabel ? 1 : -1;
  }
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] !== y[i]) return x[i] - y[i];
  }
  return x.length - y.length;
}

export function buildQuestionReport(input: {
  assignmentId: string;
  messages: ReportMessage[];
  escalatedMessageIds: Set<string>;
  now: Date;
}): QuestionReport {
  const statsOf = (messages: ReportMessage[]): SectionStats => {
    const rated = messages.filter((m) => m.feedback).length;
    const wrong = messages.filter((m) => m.feedback?.rating === 'wrong').length;
    return {
      questions: messages.length,
      escalations: messages.filter((m) => input.escalatedMessageIds.has(m.id))
        .length,
      rated,
      wrong,
      wrongRate: rated === 0 ? null : wrong / rated,
    };
  };

  // Cũ trước, mới sau: nhãn của mục là nhãn ở tin mới nhất.
  const messages = [...input.messages].sort((a, b) => (a.id < b.id ? -1 : 1));
  const sections = new Map<
    string,
    { label: string; messages: ReportMessage[] }
  >();
  const unsectioned: ReportMessage[] = [];
  for (const message of messages) {
    const cited = new Map<string, string>();
    for (const citation of message.citations) {
      if (citation.kind !== 'spec') continue;
      const section = sectionKeyOf(citation);
      if (section) cited.set(section.key, section.label);
    }
    if (cited.size === 0) unsectioned.push(message);
    for (const [key, label] of cited) {
      const section = sections.get(key) ?? { label, messages: [] };
      section.label = label;
      section.messages.push(message);
      sections.set(key, section);
    }
  }

  const byStatus = Object.fromEntries(
    ANSWER_STATUSES.map((status) => [
      status,
      messages.filter((m) => m.status === status).length,
    ]),
  ) as Record<AnswerStatus, number>;
  return {
    assignmentId: input.assignmentId,
    generatedAt: input.now.toISOString(),
    totals: {
      ...statsOf(messages),
      declinedCode: byStatus.declined_code,
      answeredByFaq: messages.filter((m) =>
        m.citations.some((c) => c.kind === 'faq'),
      ).length,
      byStatus,
    },
    sections: [...sections]
      .sort(([a], [b]) => compareKeys(a, b))
      .map(([key, section]) => ({
        key,
        label: section.label,
        ...statsOf(section.messages),
      })),
    unsectioned: statsOf(unsectioned),
  };
}
