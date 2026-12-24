"use client";

import { UploadOutlined } from "@ant-design/icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Form, Input, Modal, Radio, Upload } from "antd";
import type { UploadFile } from "antd";
import { useRef } from "react";
import {
  COMPILE_COMMAND_HELP,
  COMPILE_COMMAND_MAX_LENGTH,
  COMPILE_COMMAND_TOO_LONG,
} from "@/const/compile-command";
import type {
  TestGroupCompare,
  TestGroupKind,
  TestGroupView,
} from "@/interface/testGroup.interface";
import { getErrorMessage } from "@/lib/api-error";
import { testGroupKeys } from "@/services/testGroup.keys";
import { createTestGroup, updateTestGroup } from "@/services/testGroup.service";
import { validateZipFile } from "./StarterUpload";
import { TestGroupZipGuide } from "./ZipGuide";

export const KIND_LABELS: Record<TestGroupKind, string> = {
  io: "Vào/ra",
  driver: "Chương trình kiểm",
};

export const COMPARE_LABELS: Record<TestGroupCompare, string> = {
  trim: "Bỏ qua khoảng trắng thừa",
  exact: "Khớp từng ký tự",
};

interface FormValues {
  name: string;
  kind: TestGroupKind;
  compare: TestGroupCompare;
  // Only when creating: the server does not change it afterwards.
  visibility: TestGroupView["visibility"];
  compileCommand: string;
  file?: UploadFile[];
}

// Only what differs from the group the form was opened with: the rest may have
// been changed by someone else since.
function changedFields(group: TestGroupView, values: FormValues) {
  const name = values.name.trim();
  const compileCommand = values.compileCommand.trim() || null;
  return {
    ...(name !== group.name && { name }),
    ...(values.compare !== group.compare && { compare: values.compare }),
    ...(compileCommand !== group.compileCommand && { compileCommand }),
  };
}

// `group` null: create. Mount a new instance (key) for each opening.
export function TestGroupFormModal({
  assignmentId,
  group,
  open,
  onClose,
  afterClose,
}: {
  assignmentId: string;
  group: TestGroupView | null;
  open: boolean;
  onClose: () => void;
  afterClose: () => void;
}) {
  const [form] = Form.useForm<FormValues>();
  const pickedKind = Form.useWatch("kind", form);
  const kind = group?.kind ?? pickedKind ?? "io";
  const queryClient = useQueryClient();
  const busy = useRef(false); // blocks a second submit before the loading state renders

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: testGroupKeys.list(assignmentId) });

  const save = useMutation({
    mutationFn: (values: FormValues) => {
      if (group) return updateTestGroup(assignmentId, group.id, changedFields(group, values));
      const { name, compare, visibility, compileCommand, file } = values;
      const zip = file?.[0]?.originFileObj;
      if (!zip) throw new Error("The form was submitted without a zip file");
      return createTestGroup(assignmentId, {
        file: zip,
        name: name.trim(),
        kind,
        compare,
        visibility,
        compileCommand: compileCommand.trim() || undefined,
      });
    },
    onSuccess: async () => {
      await refresh();
      onClose();
    },
    onError: () => {
      // The group may be gone already.
      void refresh();
    },
    onSettled: () => {
      busy.current = false;
    },
  });

  return (
    <Modal
      title={group ? "Sửa nhóm test" : "Thêm nhóm test"}
      open={open}
      okText={group ? "Lưu" : "Thêm"}
      cancelText="Huỷ"
      confirmLoading={save.isPending}
      cancelButtonProps={{ disabled: save.isPending }}
      onOk={() => form.submit()}
      onCancel={() => {
        if (!save.isPending) onClose();
      }}
      afterClose={afterClose}
    >
      <Form<FormValues>
        form={form}
        name="test-group"
        layout="vertical"
        initialValues={{
          name: group?.name ?? "",
          kind: group?.kind ?? "io",
          compare: group?.compare ?? "trim",
          visibility: "public",
          compileCommand: group?.compileCommand ?? "",
        }}
        onFinish={(values) => {
          if (busy.current) return;
          if (group && Object.keys(changedFields(group, values)).length === 0) {
            onClose();
            return;
          }
          busy.current = true;
          save.mutate(values);
        }}
      >
        <Form.Item
          name="name"
          label="Tên nhóm"
          rules={[
            { required: true, whitespace: true, max: 100, message: "Tên nhóm dài 1–100 ký tự" },
          ]}
        >
          <Input autoComplete="off" />
        </Form.Item>
        {group ? (
          <Form.Item label="Loại">
            {KIND_LABELS[group.kind]} (không đổi được sau khi tạo)
          </Form.Item>
        ) : (
          <Form.Item name="kind" label="Loại">
            <Radio.Group
              options={[
                { value: "io", label: KIND_LABELS.io },
                { value: "driver", label: KIND_LABELS.driver },
              ]}
            />
          </Form.Item>
        )}
        {!group && (
          <Form.Item
            name="visibility"
            label="Hiển thị với sinh viên"
            extra="Nhóm ẩn chỉ chạy khi chấm bài nộp đánh giá. Sinh viên không thấy tên nhóm, tên case hay kết quả từng case. Không đổi được sau khi tạo."
          >
            <Radio.Group
              options={[
                { value: "public", label: "Công khai" },
                { value: "hidden", label: "Ẩn" },
              ]}
            />
          </Form.Item>
        )}
        <Form.Item name="compare" label="Cách so kết quả">
          <Radio.Group
            options={[
              { value: "trim", label: COMPARE_LABELS.trim },
              { value: "exact", label: COMPARE_LABELS.exact },
            ]}
          />
        </Form.Item>
        <Form.Item
          name="compileCommand"
          label="Lệnh biên dịch riêng"
          dependencies={["kind"]}
          extra={
            kind === "io"
              ? `Để trống thì dùng lệnh biên dịch của bài tập lớn. ${COMPILE_COMMAND_HELP}`
              : COMPILE_COMMAND_HELP
          }
          rules={[
            {
              required: kind === "driver",
              whitespace: kind === "driver",
              message: "Nhóm chương trình kiểm cần lệnh biên dịch riêng",
            },
            { max: COMPILE_COMMAND_MAX_LENGTH, message: COMPILE_COMMAND_TOO_LONG },
          ]}
        >
          <Input
            placeholder={
              kind === "driver"
                ? "g++ -std=c++17 -o driver driver.cpp main.cpp"
                : "g++ -std=c++17 -o app main.cpp"
            }
            autoComplete="off"
            spellCheck={false}
          />
        </Form.Item>
        {!group && <TestGroupZipGuide kind={kind} />}
        {!group && (
          <Form.Item
            name="file"
            label="Tệp zip"
            valuePropName="fileList"
            getValueFromEvent={(e: { fileList: UploadFile[] }) => e.fileList}
            required
            rules={[
              {
                validator: async (_, files?: UploadFile[]) => {
                  const zip = files?.[0]?.originFileObj;
                  const problem = zip ? validateZipFile(zip) : "Chọn tệp zip";
                  if (problem) throw new Error(problem);
                },
              },
            ]}
          >
            <Upload accept=".zip" maxCount={1} beforeUpload={() => false}>
              <Button icon={<UploadOutlined />}>Chọn tệp</Button>
            </Upload>
          </Form.Item>
        )}
        {save.isError && <Alert type="error" showIcon title={getErrorMessage(save.error)} />}
      </Form>
    </Modal>
  );
}
