"use client";

import { Alert, Checkbox } from "antd";
import type { PersonalDataKind } from "@/interface/lecturerLoop.interface";

const KIND_TEXT: Record<PersonalDataKind, string> = {
  email: "địa chỉ email",
  phone: "số điện thoại",
  student_id: "dãy số giống mã số sinh viên",
};

// `disabled`: the text changed since the server looked at it, so there is nothing
// to confirm until it looks again.
export function PersonalDataConfirm({
  kinds,
  checked,
  disabled = false,
  onChange,
}: {
  kinds: PersonalDataKind[];
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Alert
      type="warning"
      showIcon
      title={`Nội dung có vẻ chứa: ${kinds.map((k) => KIND_TEXT[k]).join(", ")}`}
      description={
        <div className="flex flex-col gap-2">
          <span>
            {disabled
              ? "Nội dung đã thay đổi; bấm lưu để hệ thống kiểm tra lại."
              : "Hãy sửa nội dung, hoặc xác nhận rồi lưu."}
          </span>
          <Checkbox
            checked={checked}
            disabled={disabled}
            onChange={(e) => onChange(e.target.checked)}
          >
            Tôi đã kiểm tra, nội dung này được phép công khai cho cả lớp
          </Checkbox>
        </div>
      }
    />
  );
}
