"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Input, Modal } from "antd";
import { useId } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { FormField, errorId } from "@/components/dashboard/FormField";
import type { EscalationLecturerView } from "@/interface/lecturerLoop.interface";
import { getErrorMessage } from "@/lib/api-error";
import { charCount } from "@/lib/text-length";
import { escalationKeys } from "@/services/escalation.keys";
import { closeEscalation } from "@/services/escalation.service";

const schema = z.object({
  note: z
    .string()
    .trim()
    .min(1, "Nhập ghi chú.")
    .refine((v) => charCount(v) <= 1000, "Ghi chú dài tối đa 1.000 ký tự."),
});

export function CloseEscalationModal({
  escalation,
  onClose,
}: {
  escalation: EscalationLecturerView;
  onClose: () => void;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const {
    control,
    handleSubmit,
    formState: { errors, isDirty },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { note: "" },
  });

  const close = useMutation({
    mutationFn: (note: string) => closeEscalation(escalation.id, note),
    onSuccess: onClose,
    onSettled: () => queryClient.invalidateQueries({ queryKey: escalationKeys.all }),
  });

  return (
    <Modal
      open
      title="Đóng câu hỏi mà không tạo FAQ"
      mask={{ closable: false }}
      keyboard={!isDirty} // Esc must not throw away typed text
      okText="Đóng câu hỏi"
      cancelText="Huỷ"
      confirmLoading={close.isPending}
      onOk={() => void handleSubmit(({ note }) => close.mutate(note))()}
      onCancel={onClose}
    >
      <div className="flex flex-col gap-4">
        <p className="m-0 break-words text-gray-500">{escalation.question}</p>
        <FormField id={id} label="Ghi chú (sinh viên hỏi sẽ thấy)" error={errors.note?.message}>
          <Controller
            name="note"
            control={control}
            render={({ field }) => (
              <Input.TextArea
                {...field}
                id={id}
                autoSize={{ minRows: 3, maxRows: 8 }}
                status={errors.note ? "error" : undefined}
                aria-invalid={errors.note !== undefined}
                aria-describedby={errors.note ? errorId(id) : undefined}
              />
            )}
          />
        </FormField>
        {close.isError && <Alert type="error" showIcon title={getErrorMessage(close.error)} />}
      </div>
    </Modal>
  );
}
