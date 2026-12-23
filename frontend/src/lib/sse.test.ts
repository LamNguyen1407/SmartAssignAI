import { describe, expect, it } from "vitest";
import { readFixture, readJsonFixture } from "@/test/fixtures";
import { createSseParser, type SseFrame } from "./sse";

const f = readFixture("chat-stream.sse");

function parseAll(chunks: string[]): SseFrame[] {
  const p = createSseParser();
  return [...chunks.flatMap((c) => p.push(c)), ...p.flush()];
}

describe("createSseParser", () => {
  it("parses the contract fixture", () => {
    const frames = parseAll([f]);
    expect(frames.map((x) => x.event)).toEqual([
      "step",
      "step",
      "delta",
      "delta",
      "step",
      "final",
    ]);
    expect(JSON.parse(frames[5].data).messageId).toBe("665f00000000000000000704");
  });

  it("same frames for every split point", () => {
    const whole = parseAll([f]);
    for (let i = 0; i <= f.length; i++) {
      expect(parseAll([f.slice(0, i), f.slice(i)])).toEqual(whole);
    }
  });

  it("parses the retrieval fixture", () => {
    const retrieval = readFixture("chat-stream-retrieval.sse");
    const frames = parseAll([retrieval]);
    expect(frames.map((x) => x.event)).toEqual([
      "step",
      "step",
      "step",
      "step",
      "delta",
      "delta",
      "step",
      "final",
    ]);
    expect(JSON.parse(frames[7].data).mode).toBe("retrieval");
    for (let i = 0; i <= retrieval.length; i++) {
      expect(parseAll([retrieval.slice(0, i), retrieval.slice(i)])).toEqual(frames);
    }
  });

  it("parses the FAQ fixture (F19)", () => {
    const frames = parseAll([readFixture("chat-stream-faq.sse")]);
    expect(frames.map((x) => x.event)).toEqual(["step", "step", "delta", "step", "final"]);
    const final = JSON.parse(frames[4].data);
    expect(final.citations[0]).toMatchObject({ kind: "faq", ref: "f1", page: null });
    expect(final.messageId).toBe("665f00000000000000000704");
  });

  it("handles CRLF, comments, multi-line data and default event", () => {
    expect(
      parseAll([": ping\r\n\r\nevent: x\r\ndata: a\r\ndata: b\r\n\r\ndata: c\n\n"]),
    ).toEqual([
      { event: "x", data: "a\nb" },
      { event: "message", data: "c" },
    ]);
  });

  it("handles bare CR line endings", () => {
    const cr = f.replace(/\n/g, "\r");
    const whole = parseAll([cr]);
    expect(whole).toHaveLength(6);
    for (let i = 0; i <= cr.length; i++) {
      expect(parseAll([cr.slice(0, i), cr.slice(i)])).toEqual(whole);
    }
  });

  it("strips exactly one space and ignores id and retry", () => {
    expect(parseAll(["id: 7\nretry: 100\ndata:x\n\ndata:  y\n\n"])).toEqual([
      { event: "message", data: "x" },
      { event: "message", data: " y" },
    ]);
  });

  it("drops frames without data", () => {
    expect(parseAll(["event: step\n\n"])).toEqual([]);
  });

  it("flush drops an unterminated frame", () => {
    const p = createSseParser();
    expect(p.push("event: delta\ndata: {}")).toEqual([]);
    expect(p.flush()).toEqual([]);
  });

  it("fixtures are valid JSON", () => {
    const v = readJsonFixture<{
      protectedIdentifiers: string[];
      ingestSummary: { suggestedProtectedIdentifiers: string[] };
    }>("spec-version-detail.json");
    expect(v).toHaveProperty("protectedIdentifiers");
    expect(v.ingestSummary).toHaveProperty("suggestedProtectedIdentifiers");
    expect(
      readJsonFixture<{ currentSpec: { documentId: string } }>("assignment-view.json")
        .currentSpec.documentId,
    ).toBe("665f00000000000000000101");
  });
});
