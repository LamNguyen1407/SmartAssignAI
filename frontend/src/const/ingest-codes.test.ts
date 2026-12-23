import { describe, expect, it } from "vitest";
import {
  INGEST_ERROR_TEXT,
  INGEST_WARNING_TEXT,
  RETRYABLE_INGEST_ERRORS,
  describeIngestCode,
} from "./ingest-codes";

// Copied from K3 of the M1 index.
const K3_ERRORS = [
  "no_text_layer",
  "encrypted",
  "empty_document",
  "parse_failed",
  "limit_exceeded",
  "storage_not_found",
  "provider_unavailable",
  "attempts_exhausted",
  "canceled",
  "internal_error",
];
const K3_WARNINGS = [
  "no_headings",
  "images_skipped",
  "tables",
  "empty_pages",
  "exceeds_full_context_budget",
  // K18 (M3)
  "previous_version_not_found",
  "version_diff_failed",
  "change_summary_failed",
];

describe("ingest codes (K3)", () => {
  it("explains every error code without showing the raw code", () => {
    for (const code of K3_ERRORS) {
      const text = (INGEST_ERROR_TEXT as Record<string, string>)[code];
      expect(text, code).toBeTruthy();
      expect(text).not.toContain(code);
    }
    expect(Object.keys(INGEST_ERROR_TEXT).sort()).toEqual([...K3_ERRORS].sort());
  });

  it("explains every warning code without showing the raw code", () => {
    for (const code of K3_WARNINGS) {
      const text = (INGEST_WARNING_TEXT as Record<string, string>)[code];
      expect(text, code).toBeTruthy();
      expect(text).not.toContain(code);
    }
    expect(Object.keys(INGEST_WARNING_TEXT).sort()).toEqual([...K3_WARNINGS].sort());
  });

  it("retryable codes are a subset of the error codes", () => {
    for (const code of RETRYABLE_INGEST_ERRORS) expect(K3_ERRORS).toContain(code);
  });

  it("falls back to a generic sentence with the code for an unknown code", () => {
    expect(describeIngestCode("error", "brand_new")).toContain("brand_new");
  });
});
