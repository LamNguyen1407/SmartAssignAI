import type { AssignmentOutcome, CourseOutcome } from "@/interface/outcome.interface";

export const MAX_OUTCOMES = 30;

export const normalizeCode = (code: string) => code.trim().normalize("NFC");

// The rule of contract H1, applied to what is sent (NFC).
export function isOutcomeCode(code: string): boolean {
  return /^[\p{L}\p{N}._-]{1,20}$/u.test(normalizeCode(code));
}

// Adds the suggested outcomes whose code is not in the list yet; what is there stays.
export function mergeSuggestedOutcomes(
  current: AssignmentOutcome[],
  suggested: CourseOutcome[],
): AssignmentOutcome[] {
  const codes = new Set(current.map((o) => normalizeCode(o.code)));
  const merged = [...current];
  for (const { code, description } of suggested) {
    if (codes.has(normalizeCode(code))) continue;
    codes.add(normalizeCode(code));
    merged.push({ code, description, courseOutcomeCodes: [] });
  }
  return merged;
}
