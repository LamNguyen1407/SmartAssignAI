"use client";

import { UploadOutlined } from "@ant-design/icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Form, Input, Modal, Radio, Upload } from "antd";
import type { UploadFile } from "antd";
import type {
  TestGroupCompare,
  TestGroupKind,
  TestGroupView,
} from "@/interface/testGroup.interface";
import { getErrorMessage } from "@/lib/api-error";
import { testGroupKeys } from "@/services/testGroup.keys";
import { createTestGroup, updateTestGroup } from "@/services/testGroup.service";
import { validateZipFile } from "./StarterUpload";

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
  compileCommand: string;
  file?: UploadFile[];
}

// Contract C6.
function ZipGuide() {
  return (
    <div className="mb-4 text-sm text-gray-600">
      <p className="m-0 font-medium">Cấu trúc tệp zip</p>
      <ul className="m-0 list-disc pl-5">
        <li>
          Mỗi case một thư mục <code>cases/&lt;tên&gt;/</code>, bắt buộc có <code>expected</code>{" "}
          (kết quả mong đợi).
        </li>
        <li>
          Tuỳ chọn: <code>args</code> (đối số, một dòng, chỉ cho nhóm vào/ra), <code>input</code>{" "}
          (dữ liệu nhập), <code>exit_code</code> (mã thoát 0–119, mặc định 0).
        </li>
        <li>
          Nhóm chương trình kiểm thêm mã nguồn trong <code>src/</code>; chương trình nhận tên case
          làm đối số.
        </li>
        <li>Cả bài tập lớn có tối đa 200 case, tính mọi nhóm test.</li>
      </ul>
    </div>
  );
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

  const save = useMutation({
    mutationFn: ({ name, compare, compileCommand, file }: FormValues) => {
      const command = compileCommand.trim();
      if (group) {
        return updateTestGroup(assignmentId, group.id, {
          name: name.trim(),
          compare,
          compileCommand: command || null,
        });
      }
      const zip = file?.[0]?.originFileObj;
      if (!zip) throw new Error("The form was submitted without a zip file");
      return createTestGroup(assignmentId, {
        file: zip,
        name: name.trim(),
        kind,
        compare,
        compileCommand: command || undefined,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: testGroupKeys.list(assignmentId) });
      onClose();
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
      {!group && <ZipGuide />}
      <Form<FormValues>
        form={form}
        name="test-group"
        layout="vertical"
        initialValues={{
          name: group?.name ?? "",
          kind: group?.kind ?? "io",
          compare: group?.compare ?? "trim",
          compileCommand: group?.compileCommand ?? "",
        }}
        onFinish={(values) => {
          if (!save.isPending) save.mutate(values);
        }}
      >
        <Form.Item
          name="name"
          label="Tên nhóm"
          rules={[
            { required: true, whitespace: true, max: 100, message: "Tên nhóm dài 1–100 ký tự" },
          ]}
        >
          <Input maxLength={100} autoComplete="off" />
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
          extra={kind === "io" ? "Để trống thì dùng lệnh biên dịch của bài tập lớn." : undefined}
          rules={[
            {
              required: kind === "driver",
              whitespace: kind === "driver",
              message: "Nhóm chương trình kiểm cần lệnh biên dịch riêng",
            },
          ]}
        >
          <Input
            placeholder={
              kind === "driver"
                ? "g++ -std=c++17 -o driver driver.cpp main.cpp"
                : "g++ -std=c++17 -o app main.cpp"
            }
            maxLength={2000}
            autoComplete="off"
            spellCheck={false}
          />
        </Form.Item>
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
