import { describe, expect, it } from "vitest";
import { readFixture } from "@/test/fixtures";
import { createSseParser } from "@/lib/sse";
import type { Citation, FinalEvent } from "@/interface/chat.interface";
import { citationLabel, splitCitationMarkers } from "./citations";

const base: Citation = {
  documentId: "d",
  version: 1,
  ref: "s1",
  page: null,
  section: "",
  sectionNo: null,
  quote: "q",
  kind: "spec",
};

const final = JSON.parse(
  createSseParser()
    .push(readFixture("chat-stream.sse"))
    .find((f) => f.event === "final")!.data,
) as FinalEvent;

describe("citationLabel (K10)", () => {
  it("page and section", () => {
    expect(citationLabel({ ...base, page: 3, section: "3.2. Tính tiền" })).toBe("trang 3 · 3.2. Tính tiền");
  });
  it("page only", () => {
    expect(citationLabel({ ...base, page: 2, section: "" })).toBe("trang 2");
  });
  it("section only", () => {
    expect(citationLabel({ ...base, page: null, section: "đoạn 4" })).toBe("đoạn 4");
  });
  it("falls back to ref", () => {
    expect(citationLabel({ ...base, page: null, section: "", ref: "s9" })).toBe("s9");
  });
});

describe("citationLabel for a FAQ (K22)", () => {
  it("names the lecturer's FAQ with its section", () => {
    expect(citationLabel({ ...base, kind: "faq", ref: "f1", section: "FAQ 1" })).toBe(
      "FAQ của giảng viên (FAQ 1)",
    );
  });
  it("falls back to the ref without a section", () => {
    expect(citationLabel({ ...base, kind: "faq", ref: "f1", section: "" })).toBe(
      "FAQ của giảng viên (f1)",
    );
  });
});

describe("splitCitationMarkers", () => {
  it("finds the [f1] marker of the F19 answer", () => {
    const faqFinal = JSON.parse(
      createSseParser()
        .push(readFixture("chat-stream-faq.sse"))
        .find((f) => f.event === "final")!.data,
    ) as FinalEvent;
    const cites = splitCitationMarkers(faqFinal.answer, faqFinal.citations).filter(
      (p) => p.kind === "cite",
    );
    expect(cites).toEqual([{ kind: "cite", index: 1, ref: "f1" }]);
  });

  it("turns both [s7] markers of the F6 answer into cite index 1", () => {
    const parts = splitCitationMarkers(final.answer, final.citations);
    const cites = parts.filter((p) => p.kind === "cite");
    expect(cites).toEqual([
      { kind: "cite", index: 1, ref: "s7" },
      { kind: "cite", index: 1, ref: "s7" },
    ]);
    expect(parts.map((p) => (p.kind === "text" ? p.text : "")).join("")).not.toContain("[s7]");
  });

  it("drops a marker that has no citation", () => {
    const parts = splitCitationMarkers("a [s99] b", final.citations);
    expect(parts).toEqual([{ kind: "text", text: "a  b" }]);
  });

  it("recognises the FAQ prefix f", () => {
    const parts = splitCitationMarkers("x [f2]", [{ ...base, ref: "f2", kind: "faq" }]);
    expect(parts).toContainEqual({ kind: "cite", index: 1, ref: "f2" });
  });

  // Seen with Gemini in the M1 run (docs/eval/results/2026-12-13-m1-a2-md-*).
  const two: Citation[] = [
    { ...base, ref: "s8" },
    { ...base, ref: "s13" },
  ];

  it("turns a grouped marker [s8, s13] into one cite per ref, in order", () => {
    const parts = splitCitationMarkers("giá 4.200 [s8, s13].", two);
    expect(parts).toEqual([
      { kind: "text", text: "giá 4.200 " },
      { kind: "cite", index: 1, ref: "s8" },
      { kind: "cite", index: 2, ref: "s13" },
      { kind: "text", text: "." },
    ]);
  });

  it("reads a marker that copies the prompt's [ref] placeholder", () => {
    const parts = splitCitationMarkers("x [ref: s13]", two);
    expect(parts).toEqual([
      { kind: "text", text: "x " },
      { kind: "cite", index: 2, ref: "s13" },
    ]);
  });

  it("keeps only the refs of a group that have a citation", () => {
    const parts = splitCitationMarkers("x [s99; s8]", two);
    expect(parts).toEqual([
      { kind: "text", text: "x " },
      { kind: "cite", index: 1, ref: "s8" },
    ]);
  });

  it("leaves a bracket that holds anything but refs as text", () => {
    expect(splitCitationMarkers("a[s8, x] b", two)).toEqual([{ kind: "text", text: "a[s8, x] b" }]);
  });

  it("returns an empty list for an empty answer", () => {
    expect(splitCitationMarkers("", [])).toEqual([]);
  });
});
