import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { CITATION_GRANULARITY_NOTE } from "@/const/answer-status";
import type { ChatStreamEvent, FinalEvent } from "@/interface/chat.interface";
import { createSseParser } from "@/lib/sse";
import { reduceStream, type StreamState } from "@/stores/useChatStreamStore";
import { readFixture } from "@/test/fixtures";
import { AssistantMessage } from "./AssistantMessage";

const final = JSON.parse(
  createSseParser()
    .push(readFixture("chat-stream.sse"))
    .find((f) => f.event === "final")!.data,
) as FinalEvent;

const initial: StreamState = {
  question: "q",
  phase: "streaming",
  steps: [],
  text: "",
  final: null,
  error: null,
};

function renderFinal(over: Partial<Parameters<typeof AssistantMessage>[0]> = {}) {
  return render(
    <AssistantMessage
      text={final.answer}
      status={final.status}
      citations={final.citations}
      steps={[]}
      streaming={false}
      {...over}
    />,
  );
}

describe("AssistantMessage", () => {
  it("shows the AI badge and the numbered citation list from F6", () => {
    renderFinal();
    expect(screen.getByText("AI")).toBeInTheDocument();
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("3.1. Nhiệm vụ 1: Chuẩn hoá biển số xe");
    expect(items[0]).toHaveTextContent("phiên bản 1");
    expect(screen.getAllByText(CITATION_GRANULARITY_NOTE).length).toBeGreaterThan(0);
  });

  it("opens the sheet with the full quote when [1] is pressed", async () => {
    renderFinal();
    await userEvent.click(screen.getAllByRole("button", { name: "[1]" })[0]);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/trả về đúng chuỗi/)).toBeInTheDocument();
    // Above the sticky app header (z-[1000]), which would hide the title.
    expect(dialog).toHaveClass("z-[1001]");
    expect(dialog).not.toHaveClass("z-50");
    expect(within(dialog).getByText(CITATION_GRANULARITY_NOTE)).toBeInTheDocument();
  });

  it("names a FAQ citation and opens the lecturer's words (F19)", async () => {
    const faq = JSON.parse(
      createSseParser()
        .push(readFixture("chat-stream-faq.sse"))
        .find((f) => f.event === "final")!.data,
    ) as FinalEvent;
    renderFinal({ text: faq.answer, status: faq.status, citations: faq.citations });
    expect(
      screen.getByRole("button", { name: "1. FAQ của giảng viên (FAQ 1) · phiên bản 1" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "[1]" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("[1] FAQ của giảng viên (FAQ 1)")).toBeInTheDocument();
    expect(within(dialog).getByText(faq.citations[0].quote)).toBeInTheDocument();
  });

  it("labels not_in_spec and general answers", () => {
    const { unmount } = renderFinal({ status: "not_in_spec", citations: [] });
    expect(screen.getByRole("alert")).toHaveTextContent("Đề không quy định điều này");
    unmount();
    renderFinal({ status: "general", citations: [] });
    expect(screen.getByRole("alert")).toHaveTextContent("Kiến thức chung, không lấy từ đề");
  });

  it("has no Alert for an answered status", () => {
    renderFinal();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the actions once the answer is complete, after the citations", () => {
    const actions = <button type="button">hành động</button>;
    const { unmount } = renderFinal({ actions });
    const note = screen.getAllByText(CITATION_GRANULARITY_NOTE)[0];
    expect(
      note.compareDocumentPosition(screen.getByRole("button", { name: "hành động" })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    unmount();
    renderFinal({ actions, streaming: true });
    expect(screen.queryByRole("button", { name: "hành động" })).not.toBeInTheDocument();
  });

  it("does not render script, img or javascript: links", () => {
    const { container } = renderFinal({
      text: "<script>alert(1)</script> [x](javascript:alert(1)) <img src=x onerror=alert(1)>",
      citations: [],
    });
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
  });

  it("shows known steps while streaming and ignores unknown ones", () => {
    renderFinal({ streaming: true, steps: ["load_scope", "future_step"], text: "", citations: [] });
    expect(screen.getByText("Đọc đề")).toBeInTheDocument();
    expect(screen.queryByText("future_step")).not.toBeInTheDocument();
  });

  it("labels the retrieval steps and hides an unknown one", () => {
    renderFinal({
      streaming: true,
      steps: ["load_scope", "rewrite_query", "retrieve", "rerank"],
      text: "",
      citations: [],
    });
    expect(screen.getByText("Đọc đề · Hiểu câu hỏi · Tìm trong đề")).toBeInTheDocument();
    expect(screen.queryByText(/rerank/)).not.toBeInTheDocument();
  });

  it("shows review_code once when it repeats between deltas", () => {
    const events: ChatStreamEvent[] = [
      { event: "step", data: { name: "review_code" } },
      { event: "delta", data: { text: "a" } },
      { event: "step", data: { name: "review_code" } },
      { event: "delta", data: { text: "b" } },
    ];
    const s = events.reduce(reduceStream, initial);
    expect(s.steps).toEqual(["review_code"]);
    expect(s.text).toBe("ab");
    renderFinal({ streaming: true, steps: s.steps, text: s.text, citations: [] });
    expect(screen.getByText("Kiểm tra đoạn code")).toBeInTheDocument();
  });

  it("shows a retrieval answer without its internal fields", () => {
    const events = createSseParser()
      .push(readFixture("chat-stream-retrieval.sse"))
      .map((f) => ({ event: f.event, data: JSON.parse(f.data) }) as ChatStreamEvent);
    const s = events.reduce(reduceStream, initial);
    expect(s.phase).toBe("done");
    const { container } = renderFinal({
      text: s.text,
      status: s.final?.status,
      citations: s.final?.citations ?? [],
      steps: s.steps,
    });
    expect(
      screen.getByText(/3\.2\. Nhiệm vụ 2: Tính tiền một phiên sạc/),
    ).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/chunkRefs|unitRefs|codeBlocksReviewed/);
  });
});
