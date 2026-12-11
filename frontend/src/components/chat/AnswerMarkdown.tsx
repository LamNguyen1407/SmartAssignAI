"use client";

import type { Element, ElementContent, Root } from "hast";
import Markdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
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

export function AnswerMarkdown({
  text,
  citations,
  onCite,
}: {
  text: string;
  citations: Citation[];
  onCite: (index: number) => void;
}) {
  return (
    <div className="prose prose-sm max-w-none dark:prose-invert">
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize, rehypeCitations(citations), rehypeHighlight]}
        disallowedElements={["img"]} // the model could point an <img> at an outside host
        components={{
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
