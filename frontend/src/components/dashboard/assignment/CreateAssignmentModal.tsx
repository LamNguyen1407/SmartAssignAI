"use client";

import { Alert, Form, Input, InputNumber, Modal, Select } from "antd";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Course } from "@/interface/course.interface";
import { getErrorMessage } from "@/lib/api-error";
import { assignmentKeys } from "@/services/assignment.keys";
import { createAssignment } from "@/services/assignment.service";
import { fetchCourses } from "@/services/course.service";

interface FormValues {
  courseId: string;
  semester: string;
  index: number;
  title: string;
}

export function CreateAssignmentModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [form] = Form.useForm<FormValues>();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const courses = useQuery<Course[]>({
    queryKey: ["courses"],
    queryFn: () => fetchCourses(),
    enabled: open,
  });

  const create = useMutation({
    mutationFn: createAssignment,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: assignmentKeys.all });
      form.resetFields();
      setError(null);
      onClose();
    },
    onError: (err: unknown) => setError(getErrorMessage(err)),
  });

  return (
    <Modal
      title="Tạo bài tập lớn"
      open={open}
      okText="Tạo"
      cancelText="Hủy"
      confirmLoading={create.isPending}
      onOk={() => form.submit()}
      onCancel={() => {
        setError(null);
        onClose();
      }}
      destroyOnHidden
    >
      <Form<FormValues>
        form={form}
        layout="vertical"
        onFinish={(values) => {
          setError(null);
          create.mutate(values);
        }}
      >
        <Form.Item name="courseId" label="Môn học" rules={[{ required: true, message: "Chọn môn học" }]}>
          <Select
            loading={courses.isLoading}
            placeholder={courses.isError ? "Không tải được danh sách môn" : "Chọn môn học"}
            options={(courses.data ?? []).map((c) => ({ value: c._id, label: c.name }))}
          />
        </Form.Item>
        <Form.Item
          name="semester"
          label="Học kỳ"
          rules={[{ required: true, min: 1, max: 20, message: "Học kỳ dài 1–20 ký tự" }]}
        >
          <Input placeholder="Ví dụ: HK251" maxLength={20} />
        </Form.Item>
        <Form.Item
          name="index"
          label="Bài số"
          rules={[{ required: true, type: "number", min: 1, message: "Số thứ tự từ 1 trở lên" }]}
        >
          <InputNumber min={1} precision={0} className="!w-full" />
        </Form.Item>
        <Form.Item
          name="title"
          label="Tiêu đề"
          rules={[{ required: true, min: 1, max: 200, message: "Tiêu đề dài 1–200 ký tự" }]}
        >
          <Input maxLength={200} />
        </Form.Item>
        {error && <Alert type="error" showIcon message={error} />}
      </Form>
    </Modal>
  );
}
