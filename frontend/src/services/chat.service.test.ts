import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFixture } from "@/test/fixtures";
import type { ChatStreamEvent } from "@/interface/chat.interface";

vi.mock("@/services/auth.service", () => ({ RefreshToken: vi.fn() }));

import { RefreshToken } from "@/services/auth.service";
import { ApiError } from "@/lib/api-error";
import { streamMessage } from "./chat.service";

const F6 = readFixture("chat-stream.sse");
const refreshMock = vi.mocked(RefreshToken);
const fetchMock = vi.fn();

function streamBody(chunks: Uint8Array[], opts?: { errorAfter?: Error }): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) {
        controller.enqueue(chunks[i++]);
      } else if (opts?.errorAfter) {
        controller.error(opts.errorAfter);
      } else {
        controller.close();
      }
    },
  });
}

function bytes(text: string, size: number): Uint8Array[] {
  const all = new TextEncoder().encode(text);
  const out: Uint8Array[] = [];
  for (let i = 0; i < all.length; i += size) out.push(all.slice(i, i + size));
  return out;
}

function sseResponse(text: string, size = 7): Response {
  return new Response(streamBody(bytes(text, size)), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function collect() {
  const events: ChatStreamEvent[] = [];
  return { events, onEvent: (e: ChatStreamEvent) => events.push(e) };
}

beforeEach(() => {
  fetchMock.mockReset();
  refreshMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("streamMessage", () => {
  it("streams the contract fixture as typed events", async () => {
    fetchMock.mockResolvedValueOnce(sseResponse(F6));
    const { events, onEvent } = collect();
    await streamMessage("s1", "q", { signal: new AbortController().signal, onEvent });

    expect(events.map((e) => e.event)).toEqual(["step", "step", "delta", "delta", "step", "final"]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/chat\/sessions\/s1\/messages\/stream$/);
    expect(init.credentials).toBe("include");
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"question":"q"}');
    const last = events[5];
    expect(last.event === "final" && last.data.citations[0].sectionNo).toBe("3.1");
  });

  it("streams the retrieval fixture", async () => {
    fetchMock.mockResolvedValueOnce(sseResponse(readFixture("chat-stream-retrieval.sse")));
    const { events, onEvent } = collect();
    await streamMessage("s1", "q", { signal: new AbortController().signal, onEvent });
    expect(events.map((e) => (e.event === "step" ? e.data.name : e.event))).toEqual([
      "load_scope",
      "rewrite_query",
      "retrieve",
      "generate",
      "delta",
      "delta",
      "verify_citations",
      "final",
    ]);
  });

  it("ignores unknown events and fields", async () => {
    const withExtras = F6.replace(
      "event: step\ndata: {\"name\":\"generate\"}\n\n",
      'event: step\ndata: {"name":"generate"}\n\nevent: future\ndata: {"x":1}\n\n',
    ).replace('"messageId"', '"futureField":1,"messageId"');
    fetchMock.mockResolvedValueOnce(sseResponse(withExtras));
    const { events, onEvent } = collect();
    await streamMessage("s1", "q", { signal: new AbortController().signal, onEvent });
    expect(events).toHaveLength(6);
  });

  it("decodes a Vietnamese character split across chunks", async () => {
    const text = 'event: delta\ndata: {"text":"Chuẩn hoá ữ"}\n\nevent: final\ndata: ' +
      JSON.stringify({ status: "answered", answer: "x", citations: [], mode: "full_context", suggestedTitle: null, messageId: "m", userMessageId: "u" }) +
      "\n\n";
    // chunk size 1 guarantees a split inside every multi-byte character
    fetchMock.mockResolvedValueOnce(sseResponse(text, 1));
    const { events, onEvent } = collect();
    await streamMessage("s1", "q", { signal: new AbortController().signal, onEvent });
    expect(events[0]).toEqual({ event: "delta", data: { text: "Chuẩn hoá ữ" } });
  });

  it("refreshes once and retries once on 401", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(401, { statusCode: 401 })).mockResolvedValueOnce(sseResponse(F6));
    refreshMock.mockResolvedValue({} as never);
    const { events, onEvent } = collect();
    await streamMessage("s1", "q", { signal: new AbortController().signal, onEvent });
    expect(refreshMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(events).toHaveLength(6);
  });

  it("two concurrent 401s share one refresh", async () => {
    let release: () => void = () => {};
    refreshMock.mockImplementation(() => new Promise((r) => { release = () => r({} as never); }));
    fetchMock
      .mockResolvedValueOnce(jsonResponse(401, {}))
      .mockResolvedValueOnce(jsonResponse(401, {}))
      .mockResolvedValueOnce(sseResponse(F6))
      .mockResolvedValueOnce(sseResponse(F6));
    const a = collect();
    const b = collect();
    const p1 = streamMessage("s1", "q", { signal: new AbortController().signal, onEvent: a.onEvent });
    const p2 = streamMessage("s2", "q", { signal: new AbortController().signal, onEvent: b.onEvent });
    await vi.waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    release();
    await Promise.all([p1, p2]);
    expect(refreshMock).toHaveBeenCalledTimes(1);
    expect(a.events).toHaveLength(6);
    expect(b.events).toHaveLength(6);
  });

  it("second 401 gives ApiError 401 without looping", async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, {}));
    refreshMock.mockResolvedValue({} as never);
    const { onEvent } = collect();
    await expect(
      streamMessage("s1", "q", { signal: new AbortController().signal, onEvent }),
    ).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(refreshMock).toHaveBeenCalledTimes(1);
  });

  it("sends the user to /login and throws ApiError 401 when refresh fails", async () => {
    const loc = { href: "/chat/s1", pathname: "/chat/s1" };
    vi.stubGlobal("location", loc);
    fetchMock.mockResolvedValueOnce(jsonResponse(401, {}));
    refreshMock.mockRejectedValue(new Error("refresh failed"));
    const { onEvent } = collect();
    await expect(
      streamMessage("s1", "q", { signal: new AbortController().signal, onEvent }),
    ).rejects.toMatchObject({ status: 401 });
    expect(loc.href).toBe("/login?ended");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("signs out and says so when the account is gone", async () => {
    const loc = { href: "/chat/s1", pathname: "/chat/s1" };
    vi.stubGlobal("location", loc);
    fetchMock.mockResolvedValueOnce(jsonResponse(401, { statusCode: 401, code: "account_gone" }));
    const { onEvent } = collect();
    await expect(
      streamMessage("s1", "q", { signal: new AbortController().signal, onEvent }),
    ).rejects.toMatchObject({ status: 401, code: "account_gone" });
    expect(refreshMock).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("account-deletion")).toBe("erased");
    expect(loc.href).toBe("/login?ended");
    sessionStorage.clear();
  });

  it("JSON error before stream", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(409, { statusCode: 409, code: "session_read_only", message: "raw" }),
    );
    const { events, onEvent } = collect();
    const err = await streamMessage("s1", "q", { signal: new AbortController().signal, onEvent }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe("session_read_only");
    expect(err.status).toBe(409);
    expect(events).toEqual([]);
  });

  it("keeps limit and resetAt of a daily quota 429", async () => {
    fetchMock.mockResolvedValueOnce(new Response(readFixture("quota-exceeded.json"), { status: 429 }));
    const { events, onEvent } = collect();
    const err = await streamMessage("s1", "q", { signal: new AbortController().signal, onEvent }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(429);
    expect(err.code).toBe("daily_quota_exceeded");
    expect(err.details).toEqual({ limit: 30, resetAt: "2026-12-11T17:00:00.000Z" });
    expect(events).toEqual([]);
  });

  it("a per-IP 429 has a code and no details", async () => {
    fetchMock.mockResolvedValueOnce(new Response(readFixture("ip-rate-limited.json"), { status: 429 }));
    const { events, onEvent } = collect();
    const err = await streamMessage("s1", "q", { signal: new AbortController().signal, onEvent }).catch((e) => e);
    expect(err).toMatchObject({ status: 429, code: "ip_rate_limited" });
    expect(err.details).toBeUndefined();
    expect(events).toEqual([]);
  });

  it("a 429 that is not JSON has no code", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Too Many Requests", { status: 429 }));
    const { onEvent } = collect();
    const err = await streamMessage("s1", "q", { signal: new AbortController().signal, onEvent }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(429);
    expect(err.code).toBeUndefined();
  });

  it("ignores limit and resetAt of the wrong type", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(429, { code: "daily_quota_exceeded", limit: "30", resetAt: 5 }),
    );
    const { onEvent } = collect();
    const err = await streamMessage("s1", "q", { signal: new AbortController().signal, onEvent }).catch((e) => e);
    expect(err.code).toBe("daily_quota_exceeded");
    expect(err.details).toBeUndefined();
  });

  it("stream ending without final reports upstream_incomplete", async () => {
    const two =
      'event: delta\ndata: {"text":"a"}\n\nevent: delta\ndata: {"text":"b"}\n\n';
    fetchMock.mockResolvedValueOnce(sseResponse(two));
    const { events, onEvent } = collect();
    await streamMessage("s1", "q", { signal: new AbortController().signal, onEvent });
    const last = events[events.length - 1];
    expect(last.event).toBe("error");
    expect(last.event === "error" && last.data).toMatchObject({ code: "upstream_incomplete", retryable: true });
  });

  it("a socket reset mid-stream reports upstream_incomplete", async () => {
    const body = streamBody(bytes('event: delta\ndata: {"text":"a"}\n\n', 100), {
      errorAfter: new TypeError("terminated"),
    });
    fetchMock.mockResolvedValueOnce(new Response(body, { status: 200 }));
    const { events, onEvent } = collect();
    await streamMessage("s1", "q", { signal: new AbortController().signal, onEvent });
    expect(events.map((e) => e.event)).toEqual(["delta", "error"]);
  });

  it("network failure before the response becomes ApiError(0, network_error)", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { onEvent } = collect();
    await expect(
      streamMessage("s1", "q", { signal: new AbortController().signal, onEvent }),
    ).rejects.toMatchObject({ status: 0, code: "network_error" });
  });

  it("abort stops reading", async () => {
    fetchMock.mockResolvedValueOnce(sseResponse(F6));
    const ac = new AbortController();
    const events: ChatStreamEvent[] = [];
    const p = streamMessage("s1", "q", {
      signal: ac.signal,
      onEvent: (e) => {
        events.push(e);
        ac.abort();
      },
    });
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(events.map((e) => e.event)).toEqual(["step"]);
  });

  it("abort stops reading when the whole body is one chunk", async () => {
    fetchMock.mockResolvedValueOnce(sseResponse(F6, 100000));
    const ac = new AbortController();
    const events: ChatStreamEvent[] = [];
    const p = streamMessage("s1", "q", {
      signal: ac.signal,
      onEvent: (e) => {
        events.push(e);
        ac.abort();
      },
    });
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(events).toHaveLength(1);
  });
});
