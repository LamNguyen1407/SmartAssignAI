"use client";

import { CITATION_GRANULARITY_NOTE } from "@/const/answer-status";
import type { Citation } from "@/interface/chat.interface";
import { citationLabel } from "@/lib/citations";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

export function CitationSheet({
  citation,
  index,
  onClose,
}: {
  citation: Citation | null;
  index: number;
  onClose: () => void;
}) {
  return (
    <Sheet open={citation !== null} onOpenChange={(open) => !open && onClose()}>
      {/* above the app header, sticky at z-[1000] */}
      <SheetContent side="right" className="z-[1001]">
        <SheetHeader>
          <SheetTitle>
            [{index}] {citation ? citationLabel(citation) : ""}
          </SheetTitle>
          <SheetDescription>
            {citation ? `phiên bản ${citation.version}` : ""}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4">
          {citation && (
            <blockquote className="border-l-2 pl-3 text-sm whitespace-pre-wrap">
              {citation.quote}
            </blockquote>
          )}
          <p className="text-xs text-muted-foreground">{CITATION_GRANULARITY_NOTE}</p>
        </div>
      </SheetContent>
    </Sheet>
  );
}
