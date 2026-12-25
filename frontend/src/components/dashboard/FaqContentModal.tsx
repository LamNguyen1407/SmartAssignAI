"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Input, InputNumber, Modal, Skeleton } from "antd";
import { useId, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "react-toastify";
import { z } from "zod";
import { LlmConsentCard } from "@/components/chat/LlmConsentCard";
import type { FaqView, PersonalDataKind } from "@/interface/lecturerLoop.interface";
import { API_ERROR_MESSAGES, getErrorMessage } from "@/lib/api-error";
import { personalDataKinds } from "@/lib/personal-data-error";
import { charCount } from "@/lib/text-length";
import { assignmentQueryOptions } from "@/services/assignment.keys";
import { consentKeys, llmConsentQueryOptions } from "@/services/consent.service";
import { FormField, errorId } from "./FormField";
import { PersonalDataConfirm } from "./PersonalDataConfirm";

const PERSONAL_DATA_NOTICE =
  "Xoá tên, mã số sinh viên hay thông tin cá nhân trước khi lưu: câu này sẽ hiện cho mọi sinh viên của bài";

const VERSION_ERROR = "Nhập số phiên bản từ 1 trở lên.";
const schema = z.object({
  question: z
    .string()
    .trim()
    .min(1, "Nhập câu hỏi.")
    .refine((v) => charCount(v) <= 2000, "Câu hỏi dài tối đa 2.000 ký tự."),
  answer: z
    .string()
    .trim()
    .min(1, "Nhập câu trả lời.")
    .refine((v) => charCount(v) <= 8000, "Câu trả lời dài tối đa 8.000 ký tự."),
  // undefined: untouched, so the current version applies.
  appliesFromVersion: z.number(VERSION_ERROR).int(VERSION_ERROR).min(1, VERSION_ERROR).optional(),
});
type FormValues = z.infer<typeof schema>;

export type FaqContent = FormValues & {
  acknowledgePersonalData?: true;
  acknowledgedKinds?: PersonalDataKind[];
};

// The form of the three routes that publish a FAQ entry (answer an escalation,
// create, revise). They share the limits, the LLM consent and the personal data
// check (K21). Mount it to open it.
export function FaqContentModal({
  title,
  okText,
  assignmentId,
  initial,
  save,
  refresh,
  onClose,
}: {
  title: string;
  okText: string;
  assignmentId: string;
  initial: { question: string; answer: string; appliesFromVersion?: number };
  save: (content: FaqContent) => Promise<FaqView>;
  refresh: () => void; // called after a success and after an error
  onClose: () => void;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const consent = useQuery(llmConsentQueryOptions());
  const assignment = useQuery(assignmentQueryOptions(assignmentId));
  const [found, setFound] = useState<PersonalDataKind[] | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [edited, setEdited] = useState(false); // since `found`

  const {
    control,
    handleSubmit,
    formState: { errors, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    // `isDirty` compares the keys too, so the optional one must be there.
    defaultValues: { appliesFromVersion: undefined, ...initial },
  });
  const currentVersion = assignment.data?.currentSpec?.version;

  const mutation = useMutation({
    mutationFn: (content: FaqContent) => save(content),
    onSuccess: (stored, sent) => {
      // K21: a repeat after an interrupted attempt keeps the content of the first one.
      if (
        stored.question !== sent.question ||
        stored.answer !== sent.answer ||
        (sent.appliesFromVersion !== undefined &&
          stored.appliesFromVersion !== sent.appliesFromVersion)
      ) {
        toast.warning(
          "Hệ thống đã lưu nội dung của lần gửi trước, khác với nội dung vừa nhập. Hãy xem lại mục FAQ và bấm Sửa nếu cần.",
        );
      }
      onClose();
    },
    onError: (err) => {
      const kinds = personalDataKinds(err);
      if (kinds) {
        setFound(kinds);
        setAcknowledged(false);
        setEdited(false);
      }
      if (getErrorMessage(err) === API_ERROR_MESSAGES.llm_consent_required) {
        void queryClient.invalidateQueries({ queryKey: consentKeys.llm() });
      }
    },
    onSettled: refresh,
  });

  const submit = handleSubmit((values) => {
    const appliesFromVersion = values.appliesFromVersion ?? currentVersion;
    mutation.mutate({
      question: values.question,
      answer: values.answer,
      ...(appliesFromVersion === undefined ? {} : { appliesFromVersion }),
      // C14: the server asks again about a kind that was not shown here.
      ...(acknowledged && found
        ? { acknowledgePersonalData: true, acknowledgedKinds: found }
        : {}),
    });
  });
  const textChanged = () => {
    setAcknowledged(false);
    setEdited(true);
  };

  const failed = consent.isError ? consent : assignment.isError ? assignment : null;
  let body;
  let ready = false;
  if (failed) {
    body = (
      <Alert
        type="error"
        showIcon
        title={getErrorMessage(failed.error)}
        action={
          <Button size="small" onClick={() => void failed.refetch()}>
            Thử lại
          </Button>
        }
      />
    );
  } else if (!consent.data || !assignment.data) {
    body = <Skeleton active />;
  } else if (consent.data.consentedAt === null) {
    body = (
      <LlmConsentCard
        onAccepted={() => void queryClient.invalidateQueries({ queryKey: consentKeys.llm() })}
      />
    );
  } else {
    ready = true;
    body = (
      <div className="flex flex-col gap-4">
        <Alert type="info" showIcon title={PERSONAL_DATA_NOTICE} />
        <FormField id={`${id}-question`} label="Câu hỏi" error={errors.question?.message}>
          <Controller
            name="question"
            control={control}
            render={({ field }) => (
              <Input.TextArea
                {...field}
                id={`${id}-question`}
                autoSize={{ minRows: 2, maxRows: 6 }}
                readOnly={mutation.isPending}
                status={errors.question ? "error" : undefined}
                aria-invalid={errors.question !== undefined}
                aria-describedby={errors.question ? errorId(`${id}-question`) : undefined}
                onChange={(e) => {
                  field.onChange(e);
                  textChanged();
                }}
              />
            )}
          />
        </FormField>
        <FormField id={`${id}-answer`} label="Câu trả lời" error={errors.answer?.message}>
          <Controller
            name="answer"
            control={control}
            render={({ field }) => (
              <Input.TextArea
                {...field}
                id={`${id}-answer`}
                autoSize={{ minRows: 4, maxRows: 14 }}
                readOnly={mutation.isPending}
                status={errors.answer ? "error" : undefined}
                aria-invalid={errors.answer !== undefined}
                aria-describedby={errors.answer ? errorId(`${id}-answer`) : undefined}
                onChange={(e) => {
                  field.onChange(e);
                  textChanged();
                }}
              />
            )}
          />
        </FormField>
        <FormField
          id={`${id}-version`}
          label="Áp dụng từ phiên bản đề"
          error={errors.appliesFromVersion?.message}
        >
          <Controller
            name="appliesFromVersion"
            control={control}
            render={({ field }) => (
              <InputNumber
                {...field}
                id={`${id}-version`}
                min={1}
                precision={0}
                value={field.value === undefined ? currentVersion : field.value}
                status={errors.appliesFromVersion ? "error" : undefined}
                aria-invalid={errors.appliesFromVersion !== undefined}
                aria-describedby={errors.appliesFromVersion ? errorId(`${id}-version`) : undefined}
              />
            )}
          />
        </FormField>
        {found && (
          <PersonalDataConfirm
            kinds={found}
            checked={acknowledged}
            disabled={edited}
            onChange={setAcknowledged}
          />
        )}
        {mutation.isError && !personalDataKinds(mutation.error) && (
          <Alert type="error" showIcon title={getErrorMessage(mutation.error)} />
        )}
      </div>
    );
  }

  return (
    <Modal
      open
      title={title}
      width={640}
      mask={{ closable: false }}
      keyboard={!isDirty} // Esc must not throw away typed text
      okText={okText}
      cancelText="Huỷ"
      confirmLoading={mutation.isPending}
      okButtonProps={{ disabled: found !== null && !acknowledged && !edited }}
      footer={ready ? undefined : null}
      onOk={() => void submit()}
      onCancel={onClose}
    >
      {body}
    </Modal>
  );
}
