import { Alert, Button } from "antd";
import { getErrorMessage } from "@/lib/api-error";

export function QueryErrorAlert({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <Alert
      type="error"
      showIcon
      title={getErrorMessage(error)}
      action={
        <Button size="small" onClick={onRetry}>
          Thử lại
        </Button>
      }
    />
  );
}
