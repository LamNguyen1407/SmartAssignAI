import axiosClient, { API_BASE_URL } from "@/config/axios.config";
import type { ChatSession, ChatStreamEvent } from "@/interface/chat.interface";
import { ApiError } from "@/lib/api-error";
import type { ApiErrorDetails } from "@/lib/quota-message";
import { refreshAccessToken } from "@/lib/refresh";
import { leaveDeletedAccount, leaveForLogin } from "@/lib/session";
import { createSseParser } from "@/lib/sse";

const KNOWN_EVENTS = new Set(["step", "delta", "final", "error"]);

export const createChatSession = async (
  assignmentId: string,
): Promise<ChatSession> => {
  const res = await axiosClient.post("/chat/sessions", { assignmentId });
  return res.data.data;
};

async function postStream(
  url: string,
  body: string,
  signal: AbortSignal,
): Promise<Response> {
  try {
    return await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body,
      signal,
    });
  } catch (err) {
    if (signal.aborted) throw signal.reason ?? err;
    throw new ApiError(0, "network_error");
  }
}

async function toApiError(res: Response): Promise<ApiError> {
  let code: string | undefined;
  let details: ApiErrorDetails | undefined;
  try {
    const data: unknown = await res.json();
    if (typeof data === "object" && data !== null) {
      if ("code" in data && typeof data.code === "string") code = data.code;
      if ("limit" in data && typeof data.limit === "number") details = { limit: data.limit };
      if ("resetAt" in data && typeof data.resetAt === "string") {
        details = { ...details, resetAt: data.resetAt };
      }
    }
  } catch {
    // body is not JSON: fall back to the HTTP status
  }
  return new ApiError(res.status, code, { details });
}

// axios (XHR) cannot read a response body chunk by chunk, so the stream route
// uses fetch. Contract: K6 "Khung SSE" and K9.
export async function streamMessage(
  sessionId: string,
  question: string,
  opts: { signal: AbortSignal; onEvent: (e: ChatStreamEvent) => void },
): Promise<void> {
  const { signal, onEvent } = opts;
  const url = `${API_BASE_URL}/chat/sessions/${sessionId}/messages/stream`;
  const body = JSON.stringify({ question });

  let res = await postStream(url, body, signal);
  if (res.status === 401) {
    const refused = await toApiError(res);
    if (refused.code === "account_gone") {
      leaveDeletedAccount();
      throw refused;
    }
    try {
      await refreshAccessToken();
    } catch {
      leaveForLogin();
      throw new ApiError(401);
    }
    res = await postStream(url, body, signal);
  }
  if (!res.ok || !res.body) throw await toApiError(res);

  const reader = res.body.getReader();
  const onAbort = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", onAbort, { once: true });
  const decoder = new TextDecoder("utf-8");
  const parser = createSseParser();
  let terminal = false;

  const emit = (text: string) => {
    for (const frame of parser.push(text)) {
      signal.throwIfAborted(); // a body already read in one chunk would otherwise keep emitting
      if (!KNOWN_EVENTS.has(frame.event)) continue;
      let data: unknown;
      try {
        data = JSON.parse(frame.data);
      } catch {
        continue;
      }
      const event = { event: frame.event, data } as ChatStreamEvent;
      if (event.event === "final" || event.event === "error") terminal = true;
      onEvent(event);
    }
  };

  try {
    for (;;) {
      let result: ReadableStreamReadResult<Uint8Array>;
      try {
        result = await reader.read();
      } catch (err) {
        if (signal.aborted) throw signal.reason ?? err;
        break; // connection dropped mid-stream: treated like a truncated body
      }
      signal.throwIfAborted();
      if (result.done) break;
      emit(decoder.decode(result.value, { stream: true }));
    }
    emit(decoder.decode());
  } finally {
    signal.removeEventListener("abort", onAbort);
  }

  if (!terminal) {
    onEvent({
      event: "error",
      data: { code: "upstream_incomplete", message: "", retryable: true },
    });
  }
}

export const fetchChatSession = async () => {
  return await axiosClient
    .get("/chat/get-chat-sessions")
    .then((res) => res.data);
};

export const fetchChatSessionById = async (chatSessionID: string) => {
  return await axiosClient
    .get(`/chat/get-session-by-id/${chatSessionID}`)
    .then((res) => res.data);
};

export const getMessagesBySession = async (chatSessionID: string) => {
  return await axiosClient
    .get(`/chat/get-messages/${chatSessionID}`)
    .then((res) => res.data);
};

export const deleteChatSession = async (chatSessionID: string) => {
  return await axiosClient
    .delete(`/chat/deleteChatSession`, { data: { chatSessionID } })
    .then((res) => res.data);
}