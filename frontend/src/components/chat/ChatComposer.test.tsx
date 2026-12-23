import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ChatComposer } from "./ChatComposer";

function setup(over: Partial<Parameters<typeof ChatComposer>[0]> = {}) {
  const onSend = vi.fn<(question: string) => boolean>(() => true);
  const onStop = vi.fn();
  render(
    <ChatComposer
      disabled={false}
      disabledReason={null}
      streaming={false}
      saving={false}
      onSend={onSend}
      onStop={onStop}
      {...over}
    />,
  );
  return { onSend, onStop, box: screen.getByRole("textbox") };
}

describe("ChatComposer", () => {
  it("sends the trimmed text on Enter", async () => {
    const { onSend, box } = setup();
    await userEvent.type(box, "  xin chào  {Enter}");
    expect(onSend).toHaveBeenCalledWith("xin chào");
  });

  it("clears the draft once the question is accepted", async () => {
    const { box } = setup();
    await userEvent.type(box, "xin chào{Enter}");
    await waitFor(() => expect(box).toHaveValue(""));
  });

  it("keeps the draft when sending fails", async () => {
    let answer: (sent: boolean) => void = () => {};
    const onSend = vi.fn(
      () =>
        new Promise<boolean>((r) => {
          answer = r;
        }),
    );
    const { box } = setup({ onSend });
    await userEvent.type(box, "xin chào{Enter}");
    expect(onSend).toHaveBeenCalledWith("xin chào");
    await act(async () => answer(false));
    expect(box).toHaveValue("xin chào");
  });

  it("does not send on Shift+Enter", async () => {
    const { onSend, box } = setup();
    await userEvent.type(box, "a{Shift>}{Enter}{/Shift}b");
    expect(onSend).not.toHaveBeenCalled();
    expect(box).toHaveValue("a\nb");
  });

  it("blocks sending while streaming and offers Dừng", async () => {
    const { onSend, onStop, box } = setup({ streaming: true });
    await userEvent.type(box, "hỏi{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Gửi" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Dừng" }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("while the previous turn is saving, keeps the draft, blocks Gửi and says why", async () => {
    const { onSend, box } = setup({ saving: true });
    expect(screen.getByRole("status")).toHaveTextContent("Đang lưu cuộc hội thoại…");
    expect(box).toBeEnabled();
    await userEvent.type(box, "hỏi tiếp{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    expect(box).toHaveValue("hỏi tiếp");
    expect(screen.getByRole("button", { name: "Gửi" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Dừng" })).not.toBeInTheDocument();
  });

  it("refuses 2001 code points and shows the count in red", async () => {
    const { onSend, box } = setup();
    await userEvent.click(box);
    await userEvent.paste("a".repeat(2001));
    await userEvent.keyboard("{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByText("2001/2000")).toHaveClass("text-destructive");
  });

  it("accepts 2000 emoji outside the BMP", async () => {
    const { onSend, box } = setup();
    await userEvent.click(box);
    await userEvent.paste("😀".repeat(2000));
    await userEvent.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("shows the reason and does not send when disabled", async () => {
    const { onSend, box } = setup({ disabled: true, disabledReason: "Bài tập lớn này đã đóng." });
    expect(screen.getByText("Bài tập lớn này đã đóng.")).toBeInTheDocument();
    expect(box).toBeDisabled();
    await userEvent.type(box, "x{Enter}");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("starts with initialValue, which can be edited and is not sent by itself", async () => {
    const { onSend, box } = setup({ initialValue: "Vì sao sai" });
    expect(box).toHaveValue("Vì sao sai");
    expect(onSend).not.toHaveBeenCalled();
    await userEvent.type(box, "?{Enter}");
    expect(onSend).toHaveBeenCalledExactlyOnceWith("Vì sao sai?");
  });
});
