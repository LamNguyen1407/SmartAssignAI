"use client";

import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { Button, Form, Input } from "antd";
import type { ReactNode } from "react";
import { MAX_OUTCOMES, isOutcomeCode, normalizeCode } from "@/lib/outcomes";

// The rows (code, description) shared by the outcomes of a course and of an assignment.
export function OutcomeListFields({
  emptyText,
  extraField,
}: {
  emptyText: string;
  extraField?: (index: number) => ReactNode;
}) {
  const form = Form.useFormInstance();
  // A new row has no values yet.
  const codeAt = (index: number): string => form.getFieldValue(["outcomes", index, "code"]) ?? "";

  return (
    <Form.List
      name="outcomes"
      rules={[
        {
          validator: async (_, rows?: unknown[]) => {
            if ((rows?.length ?? 0) > MAX_OUTCOMES) {
              throw new Error(`Tối đa ${MAX_OUTCOMES} chuẩn đầu ra`);
            }
          },
        },
      ]}
    >
      {(fields, { add, remove }, { errors }) => (
        <div className="mb-4 flex flex-col gap-3">
          {fields.length === 0 && <p className="m-0 text-gray-500">{emptyText}</p>}
          {fields.map((field, position) => (
            <div
              key={field.key}
              className="flex flex-col gap-x-3 rounded-lg border border-gray-200 p-3 md:flex-row md:flex-wrap md:items-start"
            >
              <Form.Item
                className="!mb-2 md:w-36 md:shrink-0"
                name={[field.name, "code"]}
                label="Mã"
                required
                rules={[
                  {
                    validator: async (_, value?: string) => {
                      const code = value ?? "";
                      if (!isOutcomeCode(code)) {
                        throw new Error("Mã dài 1–20 ký tự, chỉ gồm chữ, số và . _ -");
                      }
                      const repeated = fields.some(
                        (_other, i) =>
                          i !== position && normalizeCode(codeAt(i)) === normalizeCode(code),
                      );
                      if (repeated) throw new Error("Mã này bị trùng");
                    },
                  },
                ]}
              >
                <Input autoComplete="off" spellCheck={false} />
              </Form.Item>
              <Form.Item
                className="!mb-2 md:min-w-64 md:flex-1"
                name={[field.name, "description"]}
                label="Mô tả"
                rules={[
                  {
                    required: true,
                    whitespace: true,
                    max: 1000,
                    message: "Mô tả dài 1–1.000 ký tự",
                  },
                ]}
              >
                <Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} />
              </Form.Item>
              {extraField?.(field.name)}
              <Form.Item noStyle shouldUpdate>
                {() => (
                  <Button
                    className="self-end md:mt-[30px] md:self-start"
                    danger
                    icon={<DeleteOutlined />}
                    aria-label={`Xoá ${codeAt(field.name) || `dòng ${position + 1}`}`}
                    onClick={() => remove(field.name)}
                  />
                )}
              </Form.Item>
            </div>
          ))}
          <div>
            <Button
              className="!h-auto max-w-full !whitespace-normal"
              icon={<PlusOutlined />}
              disabled={fields.length >= MAX_OUTCOMES}
              onClick={() => add({ code: "", description: "", courseOutcomeCodes: [] })}
            >
              Thêm chuẩn đầu ra
            </Button>
          </div>
          <Form.ErrorList errors={errors} />
        </div>
      )}
    </Form.List>
  );
}
