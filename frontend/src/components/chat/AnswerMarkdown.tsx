"use client";

import type { Element, ElementContent, Root } from "hast";
import Markdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import type {} from "remark-parse"; // types `micromarkExtensions`
import type { Processor } from "unified";
import type { Citation } from "@/interface/chat.interface";
import { splitCitationMarkers } from "@/lib/citations";

const SKIP_TAGS = new Set(["code", "pre"]);

// Runs AFTER rehype-sanitize (the default schema would strip the data attribute)
// and applies splitCitationMarkers to every text node outside code and pre.
function rehypeCitations(citations: Citation[]) {
  const visit = (parent: Root | Element) => {
    const next: ElementContent[] = [];
    for (const child of parent.children as ElementContent[]) {
      if (child.type === "text") {
        for (const part of splitCitationMarkers(child.value, citations)) {
          next.push(
            part.kind === "text"
              ? { type: "text", value: part.text }
              : {
                  type: "element",
                  tagName: "sup",
                  properties: { dataCite: String(part.index) },
                  children: [{ type: "text", value: `[${part.index}]` }],
                },
          );
        }
      } else {
        if (child.type === "element" && !SKIP_TAGS.has(child.tagName)) visit(child);
        next.push(child);
      }
    }
    parent.children = next as typeof parent.children;
  };
  return () => (tree: Root) => visit(tree);
}

// Without the two HTML constructs of the parser, `<script>` or `vector<int>` in
// prose stays visible as text; otherwise rehype-sanitize drops it, and a line that
// starts with a tag disappears whole.
function remarkHtmlAsText(this: Processor) {
  const data = this.data();
  data.micromarkExtensions = [
    ...(data.micromarkExtensions ?? []),
    { disable: { null: ["htmlFlow", "htmlText"] } },
  ];
}

export function AnswerMarkdown({
  text,
  citations,
  onCite,
  userWritten = false,
}: {
  text: string;
  citations: Citation[];
  onCite: (index: number) => void;
  userWritten?: boolean; // shown word for word: no citation markers, HTML as text
}) {
  return (
    // Smaller headings (a message, not a page), no backticks around inline code, and code
    // blocks that do not shrink twice.
    <div className="prose prose-sm max-w-none dark:prose-invert prose-h1:text-xl prose-h2:text-lg prose-h3:text-base prose-code:before:content-none prose-code:after:content-none [&_pre_code]:text-[length:inherit]">
      <Markdown
        remarkPlugins={userWritten ? [remarkGfm, remarkHtmlAsText] : [remarkGfm]}
        rehypePlugins={
          userWritten
            ? [rehypeSanitize, rehypeHighlight]
            : [rehypeSanitize, rehypeCitations(citations), rehypeHighlight]
        }
        // An <img> could point at an outside host: no image is ever loaded.
        disallowedElements={userWritten ? [] : ["img"]}
        components={{
          img: ({ alt }) => alt, // a person's text keeps the description
          table: ({ children }) => (
            <div className="overflow-x-auto">
              <table>{children}</table>
            </div>
          ),
          pre: ({ children }) => <pre className="overflow-x-auto">{children}</pre>,
          a: ({ href, children }) =>
            href && /^https?:\/\//i.test(href) ? (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          sup: ({ node, children }) => {
            const index = node?.properties?.dataCite;
            return index ? (
              <button
                type="button"
                className="mx-0.5 align-baseline text-xs font-medium text-primary hover:underline"
                onClick={() => onCite(Number(index))}
              >
                {children}
              </button>
            ) : (
              <sup>{children}</sup>
            );
          },
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}

// Markdown written by a person (FAQ answer, note, change summary).
export function UserMarkdown({ text }: { text: string }) {
  return <AnswerMarkdown text={text} citations={[]} onCite={() => {}} userWritten />;
}
