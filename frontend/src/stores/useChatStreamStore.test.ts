import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFixture } from "@/test/fixtures";
import { createSseParser } from "@/lib/sse";
import type { ChatStreamEvent } from "@/interface/chat.interface";

vi.mock("@/services/chat.service", () => ({ streamMessage: vi.fn() }));

import { ApiError } from "@/lib/api-error";
import { streamMessage } from "@/services/chat.service";
import {
  reduceStream,
  useChatStreamStore,
  type StreamState,
} from "./useChatStreamStore";

const streamMock = vi.mocked(streamMessage);

const f6Events: ChatStreamEvent[] = createSseParser()
  .push(readFixture("chat-stream.sse"))
  .map((fr) => ({ event: fr.event, data: JSON.parse(fr.data) }) as ChatStreamEvent);

const initial: StreamState = {
  question: "q",
  phase: "streaming",
  steps: [],
  text: "",
  final: null,
  error: null,
};

beforeEach(() => {
  // A test may leave a request open; stop drops it from the in-flight runs.
  useChatStreamStore.getState().stop("s1");
  streamMock.mockReset();
  useChatStreamStore.setState({ streams: {}, inFlight: {} });
});

describe("reduceStream", () => {
  it("folds the six F6 events into a done state", () => {
    const s = f6Events.reduce(reduceStream, initial);
    expect(s.phase).toBe("done");
    expect(s.steps).toEqual(["load_scope", "generate", "verify_citations"]);
    expect(s.final?.messageId).toBe("665f00000000000000000704");
    expect(s.text).toBe(s.final?.answer);
  });

  it("does not duplicate step names", () => {
    const s = reduceStream(
      reduceStream(initial, { event: "step", data: { name: "generate" } }),
      { event: "step", data: { name: "generate" } },
    );
    expect(s.steps).toEqual(["generate"]);
  });

  it("events after a terminal event are ignored", () => {
    const done = f6Events.reduce(reduceStream, initial);
    const after = reduceStream(done, { event: "delta", data: { text: "zzz" } });
    expect(after.text).toBe(done.text);
    const err = reduceStream(initial, {
      event: "error",
      data: { code: "internal_error", message: "RAW", retryable: true },
    });
    expect(err.phase).toBe("error");
    expect(err.error?.message).not.toContain("RAW");
    expect(reduceStream(err, f6Events[5]).phase).toBe("error");
    expect(reduceStream({ ...initial, phase: "stopped" }, f6Events[2]).text).toBe("");
  });
});

describe("retrieval_unavailable (M2-FR-11)", () => {
  const failed = (retryable: boolean) =>
    reduceStream(initial, {
      event: "error",
      data: { code: "retrieval_unavailable", message: "RAW", retryable },
    }).error;

  it("asks to try again later when a retry can help", () => {
    expect(failed(true)).toEqual({
      code: "retrieval_unavailable",
      message: "Chưa tìm được đoạn đề liên quan lúc này; vui lòng thử lại sau ít phút.",
      retryable: true,
    });
  });

  it("sends the student to the lecturer when no retry can help", () => {
    expect(failed(false)).toEqual({
      code: "retrieval_unavailable",
      message:
        "Hệ thống không tra cứu được đề của bài tập lớn này và hỏi lại cũng không khắc phục được; hãy báo cho giảng viên.",
      retryable: false,
    });
  });
});

describe("useChatStreamStore", () => {
  it("runs a stream to done and settles once", async () => {
    streamMock.mockImplementation(async (_id, _q, { onEvent }) => {
      f6Events.forEach(onEvent);
    });
    const onSettled = vi.fn();
    useChatStreamStore.getState().ask("s1", "hỏi gì đó", onSettled);
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    const s = useChatStreamStore.getState().streams.s1;
    expect(s.phase).toBe("done");
    expect(s.question).toBe("hỏi gì đó");
  });

  it("ask twice while streaming sends one request", async () => {
    let finish: () => void = () => {};
    streamMock.mockImplementation(() => new Promise<void>((r) => { finish = r; }));
    const onSettled = vi.fn();
    useChatStreamStore.getState().ask("s1", "a", onSettled);
    useChatStreamStore.getState().ask("s1", "a", onSettled);
    expect(streamMock).toHaveBeenCalledTimes(1);
    finish();
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
  });

  // The backend reads `memory` after `final` and holds the session lock until the
  // body ends (K9, M1f F13); a question sent in that window would get 409 session_busy.
  it("after final, stays in flight and ignores a second ask until the body ends", async () => {
    let finish: () => void = () => {};
    streamMock.mockImplementationOnce(async (_id, _q, { onEvent }) => {
      f6Events.forEach(onEvent);
      await new Promise<void>((r) => {
        finish = r;
      });
    });
    const onSettled = vi.fn();
    useChatStreamStore.getState().ask("s1", "câu đầu", onSettled);
    await vi.waitFor(() =>
      expect(useChatStreamStore.getState().streams.s1.phase).toBe("done"),
    );
    expect(useChatStreamStore.getState().inFlight.s1).toBe(true);

    useChatStreamStore.getState().ask("s1", "câu tiếp", vi.fn());
    expect(streamMock).toHaveBeenCalledTimes(1);
    expect(useChatStreamStore.getState().streams.s1.question).toBe("câu đầu");
    expect(onSettled).not.toHaveBeenCalled();

    finish();
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    expect(useChatStreamStore.getState().inFlight.s1).toBe(false);
    streamMock.mockResolvedValueOnce(undefined);
    useChatStreamStore.getState().ask("s1", "câu tiếp", vi.fn());
    expect(streamMock).toHaveBeenCalledTimes(2);
  });

  it("pre-stream 409 becomes an error state with a Vietnamese message", async () => {
    streamMock.mockRejectedValue(new ApiError(409, "session_read_only"));
    const onSettled = vi.fn();
    useChatStreamStore.getState().ask("s1", "q", onSettled);
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    const s = useChatStreamStore.getState().streams.s1;
    expect(s.phase).toBe("error");
    expect(s.error).toMatchObject({ code: "session_read_only", retryable: false });
    expect(s.error?.message).toContain("Phiên cũ");
  });

  it("pre-stream 409 session_busy becomes a non-retryable error with the Vietnamese message", async () => {
    streamMock.mockRejectedValue(new ApiError(409, "session_busy"));
    const onSettled = vi.fn();
    useChatStreamStore.getState().ask("s1", "q", onSettled);
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalled());
    const s = useChatStreamStore.getState().streams.s1;
    expect(s.error?.retryable).toBe(false);
    expect(s.error?.message).toBe(
      "Câu hỏi trước trong phiên này chưa trả lời xong; đợi xong rồi hỏi tiếp.",
    );
  });

  it("network error is retryable", async () => {
    streamMock.mockRejectedValue(new ApiError(0, "network_error"));
    const onSettled = vi.fn();
    useChatStreamStore.getState().ask("s1", "q", onSettled);
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalled());
    expect(useChatStreamStore.getState().streams.s1.error?.retryable).toBe(true);
  });

  it("a used-up daily quota is not retryable, and asking again sends a new request", async () => {
    streamMock.mockRejectedValue(
      new ApiError(429, "daily_quota_exceeded", {
        details: { limit: 30, resetAt: "2026-12-11T17:00:00.000Z" },
      }),
    );
    const onSettled = vi.fn();
    useChatStreamStore.getState().ask("s1", "q", onSettled);
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    const s = useChatStreamStore.getState().streams.s1;
    expect(s.phase).toBe("error");
    expect(s.error).toEqual({
      code: "daily_quota_exceeded",
      message:
        "Bạn đã dùng hết 30 câu hỏi của hôm nay. Bạn có thể hỏi tiếp từ 00:00 ngày 12/12 (giờ Việt Nam).",
      retryable: false,
    });
    expect(streamMock).toHaveBeenCalledTimes(1);

    useChatStreamStore.getState().ask("s1", "q", onSettled);
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(2));
    expect(streamMock).toHaveBeenCalledTimes(2);
    expect(useChatStreamStore.getState().streams.s1.phase).toBe("error");
  });

  it.each([["ip_rate_limited"], [undefined]])("a 429 with code %s is retryable", async (code) => {
    streamMock.mockRejectedValue(new ApiError(429, code));
    const onSettled = vi.fn();
    useChatStreamStore.getState().ask("s1", "q", onSettled);
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalled());
    expect(useChatStreamStore.getState().streams.s1.error?.retryable).toBe(true);
  });

  it("stop aborts and marks stopped", async () => {
    let signal!: AbortSignal;
    streamMock.mockImplementation(
      (_id, _q, opts) =>
        new Promise<void>((_res, rej) => {
          signal = opts.signal;
          opts.signal.addEventListener("abort", () =>
            rej(Object.assign(new Error("aborted"), { name: "AbortError" })),
          );
        }),
    );
    const onSettled = vi.fn();
    useChatStreamStore.getState().ask("s1", "q", onSettled);
    useChatStreamStore.getState().stop("s1");
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(signal.aborted).toBe(true);
    expect(useChatStreamStore.getState().streams.s1.phase).toBe("stopped");
    expect(useChatStreamStore.getState().inFlight.s1).toBe(false);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("late events of a stopped stream do not touch a newer one", async () => {
    let emitOld: (e: ChatStreamEvent) => void = () => {};
    streamMock.mockImplementationOnce(async (_id, _q, { onEvent }) => {
      emitOld = onEvent;
      await new Promise(() => {});
    });
    streamMock.mockImplementationOnce(() => new Promise<void>(() => {}));
    useChatStreamStore.getState().ask("s1", "old", vi.fn());
    useChatStreamStore.getState().stop("s1");
    useChatStreamStore.getState().ask("s1", "new", vi.fn());
    emitOld({ event: "delta", data: { text: "stale" } });
    expect(useChatStreamStore.getState().streams.s1.text).toBe("");
  });

  it("clear removes the session entry", async () => {
    streamMock.mockResolvedValue(undefined);
    const onSettled = vi.fn();
    useChatStreamStore.getState().ask("s1", "q", onSettled);
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalled());
    useChatStreamStore.getState().clear("s1");
    expect(useChatStreamStore.getState().streams.s1).toBeUndefined();
  });
});
