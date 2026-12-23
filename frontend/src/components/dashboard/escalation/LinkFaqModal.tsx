"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Modal, Select } from "antd";
import { useId } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { UserMarkdown } from "@/components/chat/AnswerMarkdown";
import { FormField, errorId } from "@/components/dashboard/FormField";
import type { EscalationLecturerView } from "@/interface/lecturerLoop.interface";
import { getErrorMessage } from "@/lib/api-error";
import { escalationKeys } from "@/services/escalation.keys";
import { linkEscalation } from "@/services/escalation.service";
import { faqKeys, faqQueryOptions } from "@/services/faq.keys";

const schema = z.object({ faqEntryId: z.string("Chọn một mục FAQ.") });

export function LinkFaqModal({
  escalation,
  onClose,
}: {
  escalation: EscalationLecturerView;
  onClose: () => void;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const faq = useQuery(faqQueryOptions(escalation.assignmentId, "published"));
  const {
    control,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  const chosen = faq.data?.find((f) => f.id === watch("faqEntryId"));

  const link = useMutation({
    mutationFn: (faqEntryId: string) => linkEscalation(escalation.id, faqEntryId),
    onSuccess: onClose,
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: escalationKeys.all });
      void queryClient.invalidateQueries({ queryKey: faqKeys.all });
    },
  });

  return (
    <Modal
      open
      title="Gắn mục FAQ có sẵn"
      okText="Gắn mục FAQ"
      cancelText="Huỷ"
      confirmLoading={link.isPending}
      onOk={() => void handleSubmit(({ faqEntryId }) => link.mutate(faqEntryId))()}
      onCancel={onClose}
    >
      <div className="flex flex-col gap-4">
        <p className="m-0 break-words text-gray-500">{escalation.question}</p>
        {faq.isError ? (
          <Alert
            type="error"
            showIcon
            title={getErrorMessage(faq.error)}
            action={
              <Button size="small" onClick={() => void faq.refetch()}>
                Thử lại
              </Button>
            }
          />
        ) : (
          <FormField id={id} label="Mục FAQ" error={errors.faqEntryId?.message}>
            <Controller
              name="faqEntryId"
              control={control}
              render={({ field }) => (
                <Select
                  {...field}
                  id={id}
                  loading={faq.isPending}
                  placeholder="Chọn mục FAQ trả lời câu hỏi này…"
                  notFoundContent={faq.isPending ? "Đang tải…" : "Bài này chưa có mục FAQ nào."}
                  status={errors.faqEntryId ? "error" : undefined}
                  aria-invalid={errors.faqEntryId !== undefined}
                  aria-describedby={errors.faqEntryId ? errorId(id) : undefined}
                  options={(faq.data ?? []).map((f) => ({
                    value: f.id,
                    label: `${f.ref} · ${f.question}`,
                  }))}
                />
              )}
            />
          </FormField>
        )}
        {chosen && (
          <div className="max-h-60 overflow-y-auto">
            <UserMarkdown text={chosen.answer} />
          </div>
        )}
        {link.isError && <Alert type="error" showIcon title={getErrorMessage(link.error)} />}
      </div>
    </Modal>
  );
}
