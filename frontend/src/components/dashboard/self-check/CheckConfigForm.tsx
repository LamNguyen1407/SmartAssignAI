"use client";

import { useIsFetching, useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Form, Input, Select, Space, Tag } from "antd";
import { useState } from "react";
import { toast } from "react-toastify";
import {
  COMPILE_COMMAND_HELP,
  COMPILE_COMMAND_MAX_LENGTH,
  COMPILE_COMMAND_TOO_LONG,
} from "@/const/compile-command";
import type { CheckConfigView, CheckRules } from "@/interface/checkConfig.interface";
import { getErrorCode, getErrorMessage } from "@/lib/api-error";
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

// What `PUT check-config` replaces as a whole.
interface ConfigBlock {
  compileCommand: string | null;
  submitFiles: string[];
  rules: CheckRules;
}

const savedBlock = ({ compileCommand, submitFiles, rules }: CheckConfigView): ConfigBlock => ({
  compileCommand,
  submitFiles,
  rules: { allowedIncludes: rules.allowedIncludes, bannedPatterns: rules.bannedPatterns },
});

const typedBlock = (values: FormValues): ConfigBlock => ({
  compileCommand: values.compileCommand.trim() || null,
  submitFiles: values.submitFiles,
  rules: { allowedIncludes: values.allowedIncludes, bannedPatterns: values.bannedPatterns },
});

const same = (a: ConfigBlock, b: ConfigBlock) => JSON.stringify(a) === JSON.stringify(b);

// The server checks the command, the file names and the rules (contracts C7, C8).
export function CheckConfigForm({
  assignmentId,
  config,
}: {
  assignmentId: string;
  config: CheckConfigView;
}) {
  const queryClient = useQueryClient();
  const queryKey = checkConfigKeys.detail(assignmentId);
  const refreshing = useIsFetching({ queryKey }) > 0;

  // `base`: the saved block the edits started from. `seen`: the last `config`
  // dealt with. One that is not seen came from someone else's save, unless it is
  // what is typed here: then it is our own save, whose answer is late or lost.
  const incoming = savedBlock(config);
  const [base, setBase] = useState(incoming);
  const [seen, setSeen] = useState(incoming);
  const [typed, setTyped] = useState(incoming);
  const [fills, setFills] = useState(0);
  const refill = () => {
    setBase(incoming);
    setSeen(incoming);
    setTyped(incoming);
    setFills((n) => n + 1); // the form's key: a new form reads initialValues again
  };

  let changedElsewhere = false;
  if (!same(incoming, seen)) {
    if (same(incoming, base) || same(incoming, typed)) {
      setBase(incoming);
      setSeen(incoming);
    } else if (same(typed, base)) refill();
    else changedElsewhere = true;
  }

  const save = useMutation({
    mutationFn: (values: FormValues) =>
      updateCheckConfig(assignmentId, {
        ...typedBlock(values),
        ...(config.revision !== undefined && { revision: config.revision }),
      }),
    onSuccess: async (view) => {
      // A read that started earlier must not replace the saved view.
      await queryClient.cancelQueries({ queryKey });
      setBase(savedBlock(view));
      queryClient.setQueryData(queryKey, view);
      // The cancelled read may have been the refresh after a starter upload.
      void queryClient.invalidateQueries({ queryKey });
      // Groups without their own command show the one of the assignment.
      void queryClient.invalidateQueries({ queryKey: testGroupKeys.list(assignmentId) });
      toast.success("Đã lưu cấu hình tự kiểm tra");
    },
    // The newer configuration brings up the choice between it and what is typed.
    onError: (err) =>
      getErrorCode(err) === "edit_conflict"
        ? queryClient.invalidateQueries({ queryKey })
        : undefined,
  });
  const conflict = getErrorCode(save.error) === "edit_conflict";
  // The newer configuration is what was sent: an earlier save whose answer was lost.
  const alreadySaved =
    conflict && save.variables !== undefined && same(typedBlock(save.variables), base);

  return (
    <Form<FormValues>
      key={fills}
      name="check-config"
      layout="vertical"
      initialValues={{
        compileCommand: base.compileCommand ?? "",
        submitFiles: base.submitFiles,
        allowedIncludes: base.rules.allowedIncludes,
        bannedPatterns: base.rules.bannedPatterns,
      }}
      onValuesChange={(_, values) => setTyped(typedBlock(values))}
      onFinish={(values) => {
        if (!changedElsewhere && !refreshing) save.mutate(values);
      }}
    >
      <div className="mb-4">
        {config.ready ? <Tag color="green">Sẵn sàng</Tag> : <Tag>Chưa đủ cấu hình</Tag>}
        <span className="text-sm text-gray-500">
          Sinh viên tự kiểm tra được khi đã có lệnh biên dịch và tệp phải nộp.
        </span>
      </div>
      <Form.Item
        name="compileCommand"
        label="Lệnh biên dịch"
        extra={COMPILE_COMMAND_HELP}
        rules={[{ max: COMPILE_COMMAND_MAX_LENGTH, message: COMPILE_COMMAND_TOO_LONG }]}
      >
        <Input
          placeholder="g++ -std=c++17 -o app main.cpp"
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
      {save.isError && !conflict && (
        <Alert className="!mb-4" type="error" showIcon title={getErrorMessage(save.error)} />
      )}
      {alreadySaved && same(typed, base) && (
        <Alert
          className="!mb-4"
          type="success"
          showIcon
          title="Cấu hình này đã được lưu từ lần trước."
        />
      )}
      {conflict && !alreadySaved && !changedElsewhere && !same(typed, base) && (
        <Alert
          className="!mb-4"
          type="warning"
          showIcon
          title="Cấu hình vừa được lưu ở nơi khác nên bản của bạn chưa được lưu. Bấm Lưu để thử lại."
        />
      )}
      {changedElsewhere && (
        <Alert
          className="!mb-4"
          type="warning"
          showIcon
          title="Cấu hình đã được thay đổi ở nơi khác sau khi bạn bắt đầu sửa."
          // Not in `action`: beside the buttons a phone leaves a few letters per line.
          description={
            <Space orientation="vertical">
              “Nạp lại” bỏ các chỗ bạn vừa sửa và hiện bản mới. “Giữ bản của tôi” cho phép lưu bản
              này đè lên bản mới.
              <Space wrap>
                <Button
                  size="small"
                  disabled={save.isPending}
                  onClick={() => {
                    save.reset();
                    refill();
                  }}
                >
                  Nạp lại
                </Button>
                <Button
                  size="small"
                  disabled={save.isPending}
                  onClick={() => {
                    save.reset();
                    setBase(incoming);
                    setSeen(incoming);
                  }}
                >
                  Giữ bản của tôi
                </Button>
              </Space>
            </Space>
          }
        />
      )}
      <Button
        type="primary"
        htmlType="submit"
        loading={save.isPending}
        // While refreshing, a newer configuration may be about to arrive.
        disabled={changedElsewhere || refreshing}
      >
        Lưu
      </Button>
      <span role="status" className="ml-3 text-sm text-gray-500">
        {refreshing && "Đang tải cấu hình mới nhất…"}
      </span>
    </Form>
  );
}
