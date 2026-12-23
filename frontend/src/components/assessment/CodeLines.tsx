"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

// Submitted code with line numbers, as plain text: the student controls it.
// `highlight`: the cited lines (1-based). `focusLine`: the one to scroll to.
export function CodeLines({
  content,
  highlight,
  focusLine,
}: {
  content: string;
  highlight: number[];
  focusLine?: number;
}) {
  const focused = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    focused.current?.scrollIntoView({ block: "center" });
  }, [content, focusLine]);

  const lines = content.replace(/\r?\n$/, "").split(/\r?\n/);
  const cited = new Set(highlight);
  return (
    <div className="overflow-x-auto rounded-md border border-gray-200">
      <table className="w-full border-collapse font-mono text-xs leading-5">
        <tbody>
          {lines.map((text, i) => {
            const line = i + 1;
            const isCited = cited.has(line);
            return (
              <tr
                key={line}
                ref={line === focusLine ? focused : undefined}
                data-highlighted={isCited || undefined}
                className={cn(isCited && "bg-amber-100")}
              >
                <th
                  scope="row"
                  className={cn(
                    "w-px border-r border-gray-200 px-2 text-right font-normal text-gray-500 select-none",
                    isCited && "font-semibold text-amber-900",
                  )}
                >
                  {line}
                </th>
                <td className="px-3 whitespace-pre">{text}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
