"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Form, InputNumber, Select } from "antd";
import { useState } from "react";
import { toast } from "react-toastify";
import type {
  AssignmentOutcome,
  AssignmentOutcomesView,
  CourseOutcome,
} from "@/interface/outcome.interface";
import { getErrorCode, getErrorMessage } from "@/lib/api-error";
import { mergeSuggestedOutcomes, normalizeCode } from "@/lib/outcomes";
import { assignmentOutcomesQueryOptions } from "@/services/assessment.keys";
import { putAssignmentOutcomes } from "@/services/outcome.service";
import { EditConflictAlert } from "./EditConflictAlert";
import { OutcomeListFields } from "./OutcomeListFields";

interface FormValues {
  outcomes: AssignmentOutcome[];
  outcomeThreshold: number;
}

const toValues = ({ outcomes, outcomeThreshold }: AssignmentOutcomesView): FormValues => ({
  outcomes,
  outcomeThreshold,
});

export function AssignmentOutcomesForm({
  assignmentId,
  view,
  courseOutcomes,
}: {
  assignmentId: string;
  view: AssignmentOutcomesView;
  courseOutcomes: CourseOutcome[];
}) {
  const [form] = Form.useForm<FormValues>();
  const queryClient = useQueryClient();
  const query = assignmentOutcomesQueryOptions(assignmentId);
  // The version the edits started from (see CourseOutcomesForm).
  const [revision, setRevision] = useState(view.revision);

  const show = (latest: AssignmentOutcomesView) => {
    form.setFieldsValue(toValues(latest));
    setRevision(latest.revision);
  };

  const save = useMutation({
    mutationFn: ({ outcomes, outcomeThreshold }: FormValues) =>
      putAssignmentOutcomes(assignmentId, {
        outcomes: outcomes.map((o) => ({
          code: normalizeCode(o.code),
          description: o.description.trim(),
          courseOutcomeCodes: o.courseOutcomeCodes,
        })),
        outcomeThreshold,
        revision,
      }),
    onSuccess: async (saved) => {
      // A read that started earlier must not replace the saved version.
      await queryClient.cancelQueries({ queryKey: query.queryKey });
      queryClient.setQueryData(query.queryKey, saved);
      show(saved);
      toast.success("Đã lưu chuẩn đầu ra của đề");
    },
    onError: (err) => {
      if (getErrorCode(err) !== "edit_conflict") toast.error(getErrorMessage(err));
    },
  });

  const reload = useMutation({
    mutationFn: () => queryClient.fetchQuery({ ...query, staleTime: 0 }),
    onSuccess: (latest) => {
      show(latest);
      save.reset();
    },
    onError: (err) => toast.error(getErrorMessage(err)),
  });

  const conflict = getErrorCode(save.error) === "edit_conflict";
  return (
    <Form<FormValues>
      form={form}
      name="assignment-outcomes"
      layout="vertical"
      disabled={save.isPending || reload.isPending}
      initialValues={toValues(view)}
      onFinish={(values) => save.mutate(values)}
    >
      {view.suggestedOutcomes.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Button
            onClick={() =>
              form.setFieldsValue({
                outcomes: mergeSuggestedOutcomes(
                  form.getFieldValue("outcomes"),
                  view.suggestedOutcomes,
                ),
              })
            }
          >
            Dùng gợi ý từ đề
          </Button>
          <span className="text-sm text-gray-500">
            Thêm {view.suggestedOutcomes.length} chuẩn đầu ra tìm thấy trong đề nếu chưa có; kiểm lại
            rồi bấm Lưu.
          </span>
        </div>
      )}
      <OutcomeListFields
        emptyText="Đề chưa có chuẩn đầu ra nào."
        extraField={(index) => (
          <Form.Item
            className="!mb-2 md:w-56 md:shrink-0"
            name={[index, "courseOutcomeCodes"]}
            label="Chuẩn đầu ra môn"
            rules={[{ type: "array", max: 20, message: "Chọn tối đa 20 mã" }]}
          >
            <Select
              mode="multiple"
              placeholder="Chọn mã"
              notFoundContent="Môn học chưa có chuẩn đầu ra"
              options={courseOutcomes.map(({ code, description }) => ({
                value: code,
                label: code,
                title: description,
              }))}
            />
          </Form.Item>
        )}
      />
      <Form.Item
        name="outcomeThreshold"
        label="Ngưỡng đạt"
        extra="Từ 0 đến 1. Mức đạt từ ngưỡng này trở lên thì chuẩn đầu ra được tính là đạt."
        rules={[{ required: true, message: "Nhập ngưỡng từ 0 đến 1" }]}
      >
        <InputNumber min={0} max={1} step={0.05} precision={2} decimalSeparator="," />
      </Form.Item>
      {conflict && <EditConflictAlert loading={reload.isPending} onReload={() => reload.mutate()} />}
      <Button type="primary" htmlType="submit" loading={save.isPending} disabled={conflict}>
        Lưu
      </Button>
    </Form>
  );
}
