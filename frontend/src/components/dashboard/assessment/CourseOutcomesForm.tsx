"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Form } from "antd";
import { useState } from "react";
import { toast } from "react-toastify";
import type { CourseDetail, CourseOutcome } from "@/interface/outcome.interface";
import { getErrorCode, getErrorMessage } from "@/lib/api-error";
import { normalizeCode } from "@/lib/outcomes";
import { courseOutcomesQueryOptions } from "@/services/assessment.keys";
import { updateCourseOutcomes } from "@/services/outcome.service";
import { EditConflictAlert } from "./EditConflictAlert";
import { OutcomeListFields } from "./OutcomeListFields";

interface FormValues {
  outcomes: CourseOutcome[];
}

const toValues = (course: CourseDetail): FormValues => ({ outcomes: course.outcomes ?? [] });

export function CourseOutcomesForm({ course }: { course: CourseDetail }) {
  const [form] = Form.useForm<FormValues>();
  const queryClient = useQueryClient();
  const query = courseOutcomesQueryOptions(course._id);
  // The version the edits started from: a newer one that arrives in the background
  // must not hide the other person's change from the server's check.
  const [revision, setRevision] = useState(course.outcomesRevision ?? 0);

  const save = useMutation({
    mutationFn: ({ outcomes }: FormValues) =>
      updateCourseOutcomes(course._id, {
        outcomes: outcomes.map((o) => ({
          code: normalizeCode(o.code),
          description: o.description.trim(),
        })),
        revision,
      }),
    onSuccess: async ({ outcomes, outcomesRevision }) => {
      // A read that started earlier must not replace the saved version.
      await queryClient.cancelQueries({ queryKey: query.queryKey });
      const saved = { ...course, outcomes, outcomesRevision };
      queryClient.setQueryData(query.queryKey, saved);
      form.setFieldsValue(toValues(saved));
      setRevision(outcomesRevision);
      toast.success("Đã lưu chuẩn đầu ra môn");
    },
    onError: (err) => {
      if (getErrorCode(err) !== "edit_conflict") toast.error(getErrorMessage(err));
    },
  });

  const reload = useMutation({
    mutationFn: () => queryClient.fetchQuery({ ...query, staleTime: 0 }),
    onSuccess: (latest) => {
      form.setFieldsValue(toValues(latest));
      setRevision(latest.outcomesRevision ?? 0);
      save.reset();
    },
    onError: (err) => toast.error(getErrorMessage(err)),
  });

  const conflict = getErrorCode(save.error) === "edit_conflict";
  return (
    <Form<FormValues>
      form={form}
      name="course-outcomes"
      layout="vertical"
      disabled={save.isPending || reload.isPending}
      initialValues={toValues(course)}
      onFinish={(values) => save.mutate(values)}
    >
      <OutcomeListFields emptyText="Môn học chưa có chuẩn đầu ra nào." />
      {conflict && <EditConflictAlert loading={reload.isPending} onReload={() => reload.mutate()} />}
      <Button type="primary" htmlType="submit" loading={save.isPending} disabled={conflict}>
        Lưu
      </Button>
    </Form>
  );
}
