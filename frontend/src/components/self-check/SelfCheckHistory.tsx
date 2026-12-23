import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { SubmissionListItem, SubmissionStatus } from "@/interface/submission.interface";

const STATUS_LABELS: Record<SubmissionStatus, string> = {
  queued: "Đang chờ",
  running: "Đang chấm",
  done: "Xong",
  failed: "Không chấm được",
};

const timeFormat = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" });

export function SelfCheckHistory({
  items,
  selectedId,
  onSelect,
}: {
  items: SubmissionListItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground">Chưa có lần kiểm tra nào.</p>;
  }
  return (
    <ul aria-label="Các lần kiểm tra trước" className="flex flex-col gap-2">
      {items.map((item) => (
        <li key={item.id}>
          <Button
            type="button"
            variant={item.id === selectedId ? "secondary" : "outline"}
            aria-current={item.id === selectedId ? "true" : undefined}
            className="h-auto w-full flex-wrap justify-start"
            onClick={() => onSelect(item.id)}
          >
            <time dateTime={item.createdAt}>{timeFormat.format(new Date(item.createdAt))}</time>
            <Badge variant={item.status === "failed" ? "destructive" : "outline"}>
              {STATUS_LABELS[item.status]}
            </Badge>
            {item.summary && (
              <span>
                {item.summary.testsPassed}/{item.summary.testsTotal} test
              </span>
            )}
          </Button>
        </li>
      ))}
    </ul>
  );
}
