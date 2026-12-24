"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Checkbox, Form, Input, InputNumber, Modal, Radio, Select } from "antd";
import Link from "next/link";
import { useState } from "react";
import { toast } from "react-toastify";
import { EVIDENCE_LABELS, STATIC_RULE_LABELS } from "@/const/assessment-labels";
import type { CriterionInput, CriterionView } from "@/interface/criterion.interface";
import { getErrorCode, getErrorMessage } from "@/lib/api-error";
import {
  RULE_KINDS,
  criterionFormSchema,
  toCriterionForm,
  toCriterionInput,
  type CriterionFormValues,
} from "@/lib/schemas/criterion.schema";
import {
  assignmentOutcomesQueryOptions,
  criteriaQueryOptions,
  criterionKeys,
} from "@/services/assessment.keys";
import { createCriterion, updateCriterion } from "@/services/criterion.service";
import { testGroupsQueryOptions } from "@/services/testGroup.keys";
import { EditConflictAlert } from "./EditConflictAlert";

const EVIDENCE_OPTIONS = (["tests", "static", "review"] as const).map((value) => ({
  value,
  label: EVIDENCE_LABELS[value],
}));

const LEVELS = [0, 1, 2, 3] as const;

// `criterion` null: create. Mount a new instance (key) for each opening.
export function CriterionFormModal({
  assignmentId,
  criterion,
  open,
  onClose,
  afterClose,
}: {
  assignmentId: string;
  criterion: CriterionView | null;
  open: boolean;
  onClose: () => void;
  afterClose: () => void;
}) {
  const [form] = Form.useForm<CriterionFormValues>();
  const evidence = Form.useWatch("evidence", form) ?? criterion?.evidence ?? "tests";
  const rules = Form.useWatch("rules", form) ?? [];
  const queryClient = useQueryClient();
  const outcomes = useQuery(assignmentOutcomesQueryOptions(assignmentId));
  const groups = useQuery(testGroupsQueryOptions(assignmentId));
  // The version the edits started from.
  const [revision, setRevision] = useState(criterion?.revision ?? 0);

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: criterionKeys.list(assignmentId) });

  const save = useMutation({
    mutationFn: (input: CriterionInput) => {
      if (!criterion) return createCriterion(assignmentId, input);
      const { code: _code, ...rest } = input;
      return updateCriterion(criterion.id, { ...rest, revision });
    },
    onSuccess: async () => {
      await refresh();
      onClose();
    },
    onError: () => {
      // The criterion may be gone, or changed by someone else.
      void refresh();
    },
  });

  const reload = useMutation({
    mutationFn: () =>
      queryClient.fetchQuery({ ...criteriaQueryOptions(assignmentId), staleTime: 0 }),
    onSuccess: (criteria) => {
      const latest = criteria.find((c) => c.id === criterion?.id);
      if (!latest) {
        toast.error("Tiêu chí này đã bị xoá");
        onClose();
        return;
      }
      form.setFieldsValue(toCriterionForm(latest));
      setRevision(latest.revision);
      save.reset();
    },
    onError: (err) => toast.error(getErrorMessage(err)),
  });

  const conflict = getErrorCode(save.error) === "edit_conflict";
  const busy = save.isPending || reload.isPending;

  const submit = () => {
    if (busy || conflict) return;
    // `true`: also the fields of the other kinds, which are not on screen.
    const parsed = criterionFormSchema.safeParse(form.getFieldsValue(true));
    const issues = parsed.success ? [] : parsed.error.issues;
    form.setFields(
      form.getFieldsError().map(({ name }) => ({
        // antd types the names it returns more loosely than the ones it takes.
        name: name as never,
        errors: issues.filter((i) => i.path.join(".") === name.join(".")).map((i) => i.message),
      })),
    );
    if (parsed.success) save.mutate(toCriterionInput(parsed.data));
  };

  return (
    <Modal
      title={criterion ? "Sửa tiêu chí" : "Thêm tiêu chí"}
      open={open}
      width={720}
      okText={criterion ? "Lưu" : "Thêm"}
      cancelText="Huỷ"
      confirmLoading={save.isPending}
      okButtonProps={{ disabled: conflict || reload.isPending }}
      cancelButtonProps={{ disabled: busy }}
      onOk={() => form.submit()}
      onCancel={() => {
        if (!busy) onClose();
      }}
      afterClose={afterClose}
    >
      <Form<CriterionFormValues>
        form={form}
        name="criterion"
        layout="vertical"
        disabled={busy}
        initialValues={toCriterionForm(criterion)}
        onFinish={submit}
      >
        <div className="grid gap-x-4 md:grid-cols-[10rem_1fr]">
          <Form.Item
            name="code"
            label="Mã"
            required
            extra={criterion ? "Không đổi được sau khi tạo" : undefined}
          >
            <Input disabled={criterion !== null} autoComplete="off" spellCheck={false} />
          </Form.Item>
          <Form.Item name="title" label="Tên" required>
            <Input autoComplete="off" />
          </Form.Item>
        </div>
        <Form.Item name="description" label="Mô tả">
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} />
        </Form.Item>
        <Form.Item name="outcomeCodes" label="Chuẩn đầu ra" required>
          <Select
            mode="multiple"
            placeholder="Chọn chuẩn đầu ra của đề"
            loading={outcomes.isPending}
            options={(outcomes.data?.outcomes ?? []).map((o) => ({
              value: o.code,
              label: o.code,
              title: o.code,
            }))}
          />
        </Form.Item>
        {outcomes.isError && (
          <Alert className="!mb-4" type="error" showIcon title={getErrorMessage(outcomes.error)} />
        )}
        {outcomes.data?.outcomes.length === 0 && (
          <Alert
            className="!mb-4"
            type="info"
            showIcon
            title={
              <>
                Đề chưa có chuẩn đầu ra.{" "}
                <Link href={`/dashboard/assignment/${assignmentId}/outcomes`}>
                  Khai báo chuẩn đầu ra
                </Link>{" "}
                trước khi thêm tiêu chí.
              </>
            }
          />
        )}
        <Form.Item name="evidence" label="Bằng chứng">
          <Radio.Group options={EVIDENCE_OPTIONS} />
        </Form.Item>

        {evidence === "tests" && (
          <>
            <Form.Item
              name="groups"
              label="Nhóm test"
              required
              extra="Điểm là số test đạt chia tổng số test của các nhóm được chọn."
            >
              <Select
                mode="multiple"
                placeholder="Chọn nhóm test"
                loading={groups.isPending}
                notFoundContent="Bài tập lớn chưa có nhóm test"
                options={(groups.data ?? []).map((g) => {
                  const label = g.visibility === "hidden" ? `${g.name} (ẩn)` : g.name;
                  return { value: g.id, label, title: label };
                })}
              />
            </Form.Item>
            {groups.isError && (
              <Alert
                className="!mb-4"
                type="error"
                showIcon
                title={getErrorMessage(groups.error)}
              />
            )}
          </>
        )}

        {evidence === "static" && (
          <>
            <Form.Item
              name="rules"
              label="Luật"
              required
              extra="Điểm là số luật đạt chia tổng số luật được chọn."
            >
              <Checkbox.Group
                className="!flex-col gap-1"
                options={RULE_KINDS.map((value) => ({ value, label: STATIC_RULE_LABELS[value] }))}
              />
            </Form.Item>
            {rules.includes("max_cyclomatic") && (
              <Form.Item name="maxCyclomatic" label="Giới hạn độ phức tạp" required>
                <InputNumber min={1} max={100} precision={0} decimalSeparator="," />
              </Form.Item>
            )}
          </>
        )}

        {evidence === "review" && (
          <fieldset className="m-0 border-0 p-0">
            <legend className="mb-2">
              Mô tả bốn mức, từ thấp đến cao; mô hình ngôn ngữ chọn mức theo các mô tả này.
            </legend>
            {LEVELS.map((level) => (
              <Form.Item
                key={level}
                className="!mb-3"
                name={["levels", level]}
                label={`Mức ${level}`}
                required
              >
                <Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} />
              </Form.Item>
            ))}
          </fieldset>
        )}

        <div className="grid gap-x-4 md:grid-cols-3">
          <Form.Item name="weight" label="Trọng số" required>
            <InputNumber min={0} max={100} decimalSeparator="," className="!w-full" />
          </Form.Item>
          <Form.Item name="threshold" label="Ngưỡng đạt (0–1)" required>
            <InputNumber
              min={0}
              max={1}
              step={0.05}
              precision={2}
              decimalSeparator=","
              className="!w-full"
            />
          </Form.Item>
          <Form.Item name="specSections" label="Mục trong đề">
            <Input placeholder="Ví dụ: 3.2, 4" autoComplete="off" />
          </Form.Item>
        </div>

        {conflict && (
          <EditConflictAlert loading={reload.isPending} onReload={() => reload.mutate()} />
        )}
        {save.isError && !conflict && (
          <Alert type="error" showIcon title={getErrorMessage(save.error)} />
        )}
      </Form>
    </Modal>
  );
}
