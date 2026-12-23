import { Alert, Button } from "antd";
import { API_ERROR_MESSAGES } from "@/lib/api-error";

// 409 `edit_conflict` (D52): the typed text stays until the lecturer asks for the
// new version.
export function EditConflictAlert({
  loading,
  onReload,
}: {
  loading: boolean;
  onReload: () => void;
}) {
  return (
    <Alert
      className="!mb-4"
      type="warning"
      showIcon
      title={API_ERROR_MESSAGES.edit_conflict}
      action={
        <Button size="small" loading={loading} onClick={onReload}>
          Tải bản mới
        </Button>
      }
    />
  );
}
