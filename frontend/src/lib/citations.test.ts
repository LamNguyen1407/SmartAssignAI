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

describe("splitCitationMarkers", () => {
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

  it("returns an empty list for an empty answer", () => {
    expect(splitCitationMarkers("", [])).toEqual([]);
  });
});
