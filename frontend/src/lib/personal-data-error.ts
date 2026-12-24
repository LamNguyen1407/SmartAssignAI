import { isAxiosError } from "axios";
import type { PersonalDataKind } from "@/interface/lecturerLoop.interface";

const KINDS: readonly PersonalDataKind[] = ["email", "phone", "student_id"];

// The kinds in a `personal_data_found` body (K23); null for every other error.
export function personalDataKinds(err: unknown): PersonalDataKind[] | null {
  if (!isAxiosError(err)) return null;
  const data: unknown = err.response?.data;
  if (typeof data !== "object" || data === null) return null;
  if (!("code" in data) || data.code !== "personal_data_found") return null;
  if (!("kinds" in data) || !Array.isArray(data.kinds)) return null;
  const found: unknown[] = data.kinds;
  return KINDS.filter((kind) => found.includes(kind));
}
