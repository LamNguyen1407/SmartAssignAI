import type { Citation } from "@/interface/chat.interface";

// K10: "trang 3 · 3.2. Tính tiền", "trang 2", "đoạn 4" or the bare ref; a FAQ (K22): "FAQ của giảng viên (FAQ 1)".
export function citationLabel(c: Citation): string {
  if (c.kind === "faq") return `FAQ của giảng viên (${c.section || c.ref})`;
  if (c.page != null) {
    return c.section ? `trang ${c.page} · ${c.section}` : `trang ${c.page}`;
  }
  return c.section || c.ref;
}

export type AnswerPart =
  | { kind: "text"; text: string }
  | { kind: "cite"; index: number; ref: string };

// K6: [p12] page, [s7] section, [b3] paragraph, [f2] FAQ (M3). The model also
// groups refs ([s8, s13]) and copies the prompt's placeholder ([ref: s17]).
export const CITATION_MARKER = /\[(?:ref\s*:\s*)?([psbf]\d{1,4}(?:\s*[,;]\s*[psbf]\d{1,4})*)\]/g;
const REF_SEPARATOR = /\s*[,;]\s*/;

export function splitCitationMarkers(
  answer: string,
  citations: Citation[],
): AnswerPart[] {
  const parts: AnswerPart[] = [];
  let text = "";
  let last = 0;
  for (const m of answer.matchAll(CITATION_MARKER)) {
    text += answer.slice(last, m.index);
    last = m.index + m[0].length;
    for (const ref of m[1].split(REF_SEPARATOR)) {
      const index = citations.findIndex((c) => c.ref === ref) + 1;
      if (index === 0) continue; // dropped citation: its ref disappears
      if (text) parts.push({ kind: "text", text });
      text = "";
      parts.push({ kind: "cite", index, ref });
    }
  }
  text += answer.slice(last);
  if (text) parts.push({ kind: "text", text });
  return parts;
}
