import { create } from "zustand";
import type { FinalEvent, ChatStreamEvent, StreamErrorEvent } from "@/interface/chat.interface";
import { ApiError, getErrorMessage, getStreamErrorMessage } from "@/lib/api-error";
import { streamMessage } from "@/services/chat.service";

export type StreamPhase = "streaming" | "done" | "error" | "stopped";

export interface StreamState {
  question: string;
  phase: StreamPhase;
  steps: string[];
  text: string;
  final: FinalEvent | null;
  error: StreamErrorEvent | null;
}

export function reduceStream(state: StreamState, e: ChatStreamEvent): StreamState {
  if (state.phase !== "streaming") return state;
  switch (e.event) {
    case "step":
      return state.steps.includes(e.data.name)
        ? state
        : { ...state, steps: [...state.steps, e.data.name] };
    case "delta":
      return { ...state, text: state.text + e.data.text };
    case "final":
      return { ...state, phase: "done", text: e.data.answer, final: e.data };
    case "error":
      return {
        ...state,
        phase: "error",
        error: {
          code: e.data.code,
          // Never show the server's raw message.
          message: getStreamErrorMessage(e.data.code, e.data.retryable),
          retryable: e.data.retryable,
        },
      };
  }
}

interface Run {
  controller: AbortController;
  settle: () => void;
}

// One entry per session with a request in flight; kept outside the store state.
const runs = new Map<string, Run>();

interface ChatStreamStore {
  streams: Record<string, StreamState>;
  // True until the response body ends, not just until `final`: the backend reads
  // `memory` after `final` and holds the session lock until then (K9, M1f F13).
  inFlight: Record<string, boolean>;
  ask: (sessionId: string, question: string, onSettled: () => void) => void;
  stop: (sessionId: string) => void;
  clear: (sessionId: string) => void;
  reset: () => void;
}

export const useChatStreamStore = create<ChatStreamStore>((set) => {
  const update = (sessionId: string, fn: (s: StreamState) => StreamState) =>
    set((st) => {
      const prev = st.streams[sessionId];
      return prev ? { streams: { ...st.streams, [sessionId]: fn(prev) } } : st;
    });
  const syncInFlight = (sessionId: string) =>
    set((st) => ({ inFlight: { ...st.inFlight, [sessionId]: runs.has(sessionId) } }));

  return {
    streams: {},
    inFlight: {},

    ask(sessionId, question, onSettled) {
      if (runs.has(sessionId)) return;

      const controller = new AbortController();
      let settled = false;
      const run: Run = {
        controller,
        settle: () => {
          if (settled) return;
          settled = true;
          if (runs.get(sessionId) === run) runs.delete(sessionId);
          syncInFlight(sessionId);
          onSettled();
        },
      };
      runs.set(sessionId, run);
      const isCurrent = () => runs.get(sessionId) === run;

      set((st) => ({
        inFlight: { ...st.inFlight, [sessionId]: true },
        streams: {
          ...st.streams,
          [sessionId]: {
            question,
            phase: "streaming",
            steps: [],
            text: "",
            final: null,
            error: null,
          },
        },
      }));

      streamMessage(sessionId, question, {
        signal: controller.signal,
        onEvent: (e) => {
          if (isCurrent()) update(sessionId, (s) => reduceStream(s, e));
        },
      })
        .then(() => {
          if (!isCurrent()) return;
          // streamMessage always ends with final or error; this guards a broken implementation.
          update(sessionId, (s) =>
            reduceStream(s, {
              event: "error",
              data: { code: "upstream_incomplete", message: "", retryable: true },
            }),
          );
        })
        .catch((err: unknown) => {
          if (!isCurrent()) return;
          const status = err instanceof ApiError ? err.status : 0;
          const code = err instanceof ApiError ? (err.code ?? String(err.status)) : "internal_error";
          update(sessionId, (s) =>
            s.phase !== "streaming"
              ? s
              : {
                  ...s,
                  phase: "error",
                  error: {
                    code,
                    message: getErrorMessage(err),
                    // An IP limit clears in a minute; a used-up daily quota does not.
                    retryable:
                      status === 0 ||
                      status >= 500 ||
                      (status === 429 && code !== "daily_quota_exceeded"),
                  },
                },
          );
        })
        .finally(() => run.settle());
    },

    stop(sessionId) {
      const run = runs.get(sessionId);
      if (!run) return;
      runs.delete(sessionId);
      run.controller.abort();
      update(sessionId, (s) => (s.phase === "streaming" ? { ...s, phase: "stopped" } : s));
      run.settle();
    },

    clear(sessionId) {
      set((st) => {
        const { [sessionId]: _removed, ...rest } = st.streams;
        return { streams: rest };
      });
    },

    // Forgets every question, for the next account in this tab.
    reset() {
      for (const run of [...runs.values()]) {
        run.controller.abort();
        run.settle();
      }
      set({ streams: {}, inFlight: {} });
    },
  };
});
