"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Form, Input, Select, Tag } from "antd";
import { toast } from "react-toastify";
import type { CheckConfigView } from "@/interface/checkConfig.interface";
import { getErrorMessage } from "@/lib/api-error";
import { checkConfigKeys } from "@/services/checkConfig.keys";
import { updateCheckConfig } from "@/services/checkConfig.service";
import { testGroupKeys } from "@/services/testGroup.keys";

interface FormValues {
  compileCommand: string;
  submitFiles: string[];
  allowedIncludes: string[];
  bannedPatterns: string[];
}

const BANNED_PATTERN_OPTIONS = [
  { value: "rule:no_main", label: "Không định nghĩa main" },
  { value: "rule:no_output", label: "Không in ra màn hình" },
];

// The server checks the command, the file names and the rules (contracts C7, C8).
export function CheckConfigForm({
  assignmentId,
  config,
}: {
  assignmentId: string;
  config: CheckConfigView;
}) {
  const queryClient = useQueryClient();

  const save = useMutation({
    mutationFn: (values: FormValues) =>
      updateCheckConfig(assignmentId, {
        compileCommand: values.compileCommand.trim() || null,
        submitFiles: values.submitFiles,
        rules: {
          allowedIncludes: values.allowedIncludes,
          bannedPatterns: values.bannedPatterns,
        },
      }),
    onSuccess: (view) => {
      queryClient.setQueryData(checkConfigKeys.detail(assignmentId), view);
      // Groups without their own command show the one of the assignment.
      void queryClient.invalidateQueries({ queryKey: testGroupKeys.list(assignmentId) });
      toast.success("Đã lưu cấu hình tự kiểm tra");
    },
  });

  return (
    <Form<FormValues>
      name="check-config"
      layout="vertical"
      initialValues={{
        compileCommand: config.compileCommand ?? "",
        submitFiles: config.submitFiles,
        allowedIncludes: config.rules.allowedIncludes,
        bannedPatterns: config.rules.bannedPatterns,
      }}
      onFinish={(values) => save.mutate(values)}
    >
      <div className="mb-4">
        {config.ready ? <Tag color="green">Sẵn sàng</Tag> : <Tag>Chưa đủ cấu hình</Tag>}
        <span className="text-sm text-gray-500">
          Sinh viên tự kiểm tra được khi đã có lệnh biên dịch và tệp phải nộp.
        </span>
      </div>
      <Form.Item name="compileCommand" label="Lệnh biên dịch">
        <Input
          placeholder="g++ -std=c++17 -o app main.cpp"
          maxLength={2000}
          autoComplete="off"
          spellCheck={false}
        />
      </Form.Item>
      <Form.Item
        name="submitFiles"
        label="Tệp phải nộp"
        extra="1–10 tên tệp, đuôi .cpp, .cc, .cxx, .h hoặc .hpp."
      >
        <Select
          mode="tags"
          open={false}
          tokenSeparators={[",", " "]}
          placeholder="Nhập tên tệp rồi Enter"
        />
      </Form.Item>
      <Form.Item
        name="allowedIncludes"
        label="Thư viện được dùng"
        extra={'Ghi kèm dấu, ví dụ <vector> hoặc "charging.h". Để trống thì không kiểm.'}
      >
        <Select
          mode="tags"
          open={false}
          tokenSeparators={[",", " "]}
          placeholder="Nhập thư viện rồi Enter"
        />
      </Form.Item>
      <Form.Item
        name="bannedPatterns"
        label="Quy định cấm"
        extra="Chọn quy định có sẵn hoặc nhập một định danh C++ bị cấm, ví dụ goto."
      >
        <Select
          mode="tags"
          options={BANNED_PATTERN_OPTIONS}
          showSearch={{ optionFilterProp: "label" }}
          tokenSeparators={[","]}
          placeholder="Chọn hoặc nhập rồi Enter"
        />
      </Form.Item>
      {save.isError && (
        <Alert className="!mb-4" type="error" showIcon title={getErrorMessage(save.error)} />
      )}
      <Button type="primary" htmlType="submit" loading={save.isPending}>
        Lưu
      </Button>
    </Form>
  );
}
