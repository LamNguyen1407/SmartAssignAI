import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { readFixture } from "@/test/fixtures";
import { createSseParser } from "@/lib/sse";
import type { Citation, FinalEvent } from "@/interface/chat.interface";
import { AnswerMarkdown, UserMarkdown } from "./AnswerMarkdown";

const final = JSON.parse(
  createSseParser()
    .push(readFixture("chat-stream.sse"))
    .find((f) => f.event === "final")!.data,
) as FinalEvent;

describe("AnswerMarkdown", () => {
  it("renders the F6 answer as one paragraph with two [1] buttons", async () => {
    const onCite = vi.fn();
    const { container } = render(
      <AnswerMarkdown text={final.answer} citations={final.citations} onCite={onCite} />,
    );
    expect(container.querySelectorAll("p")).toHaveLength(1);
    const buttons = screen.getAllByRole("button", { name: "[1]" });
    expect(buttons).toHaveLength(2);
    expect(container.textContent).not.toContain("[s7]");
    await userEvent.click(buttons[1]);
    expect(onCite).toHaveBeenCalledWith(1);
  });

  it("keeps markers inside inline code untouched", () => {
    const cites: Citation[] = [{ ...final.citations[0], ref: "s7" }];
    const { container } = render(
      <AnswerMarkdown text={"Gọi `x[s7]` rồi xem [s7]."} citations={cites} onCite={vi.fn()} />,
    );
    expect(container.querySelector("code")?.textContent).toBe("x[s7]");
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("does not turn markers into buttons without citations (streaming)", () => {
    render(<AnswerMarkdown text="Xem [s7]." citations={[]} onCite={vi.fn()} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("does not execute or render raw HTML, javascript: links or images", () => {
    // Each hostile input sits in its own block: otherwise the whole line is one HTML block.
    const text = [
      "<script>alert(1)</script>",
      "[x](javascript:alert(1))",
      '<img src=x onerror="alert(1)">',
      "![p](https://attacker.example/p.png?q=secret)",
      "[ok](https://example.com)",
    ].join("\n\n");
    const { container } = render(<AnswerMarkdown text={text} citations={[]} onCite={vi.fn()} />);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    expect(container.querySelector("[onerror]")).toBeNull();
    const ok = screen.getByRole("link", { name: "ok" });
    expect(ok).toHaveAttribute("target", "_blank");
    expect(ok).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("x").closest("a")).toBeNull();
  });

  // The chat bubble hides what is wider than itself.
  it("a wide table scrolls inside the answer, and so does a block of code", () => {
    const table = "| Mã | Mô tả |\n| --- | --- |\n| 1 | Trạm sạc |";
    const code = "```cpp\nint main() {}\n```";
    render(<AnswerMarkdown text={`${table}\n\n${code}`} citations={[]} onCite={vi.fn()} />);
    expect(screen.getByRole("table").parentElement).toHaveClass("overflow-x-auto");
    expect(screen.getByText(/main/).closest("pre")).toHaveClass("overflow-x-auto");
  });

  it("does not show the description of an image either", () => {
    const { container } = render(
      <AnswerMarkdown
        text="![sơ đồ](https://attacker.example/p.png) xem hình"
        citations={[]}
        onCite={vi.fn()}
      />,
    );
    expect(container.querySelector("p")?.textContent?.trim()).toBe("xem hình");
  });

  it("relative links are not rendered as links", () => {
    render(<AnswerMarkdown text="[rel](/x)" citations={[]} onCite={vi.fn()} />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});

// What a lecturer writes must not lose a word on the way to the students.
describe("UserMarkdown", () => {
  it("shows HTML as text and still reads the Markdown around it", () => {
    const { container } = render(
      <UserMarkdown text={"<b>Dùng</b> vector<int>, **không** dùng mảng a[b1].\n\n`x < y`"} />,
    );
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector("p")?.textContent).toBe(
      "<b>Dùng</b> vector<int>, không dùng mảng a[b1].",
    );
    expect(screen.getByText("không").tagName).toBe("STRONG");
    expect(container.querySelector("code")?.textContent).toBe("x < y");
  });

  it("shows the description of an image instead of loading it", () => {
    const { container } = render(
      <UserMarkdown text="![sơ đồ](https://attacker.example/p.png) xem hình" />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("p")?.textContent).toBe("sơ đồ xem hình");
  });
});
