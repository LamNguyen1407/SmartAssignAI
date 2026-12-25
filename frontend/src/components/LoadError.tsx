import { Loader2Icon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getErrorMessage } from "@/lib/api-error";

export function LoadError({
  error,
  retrying = false,
  onRetry,
}: {
  error: unknown;
  retrying?: boolean;
  onRetry: () => void;
}) {
  return (
    <Alert variant="destructive">
      <AlertDescription className="flex flex-col items-start gap-2">
        {getErrorMessage(error)}
        <Button type="button" size="sm" variant="outline" disabled={retrying} onClick={onRetry}>
          {retrying && <Loader2Icon className="animate-spin" aria-hidden />}
          Thử lại
        </Button>
      </AlertDescription>
    </Alert>
  );
}
