import type { StudentEvidence } from "@/interface/assessment.interface";
import { evidenceText } from "@/lib/studentReport";

export function EvidenceItem({ evidence }: { evidence: StudentEvidence }) {
  return <li className="break-words">{evidenceText(evidence)}</li>;
}
