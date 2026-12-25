"use client";

import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Card, Typography } from "antd";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { STACKED_HEADER } from "@/components/dashboard/card-header";
import { FaqFormModal } from "@/components/dashboard/faq/FaqFormModal";
import { FaqTable } from "@/components/dashboard/faq/FaqTable";
import type { FaqView } from "@/interface/lecturerLoop.interface";
import { getErrorMessage } from "@/lib/api-error";
import { faqQueryOptions } from "@/services/faq.keys";

// 18.000 = the prompt budget of 6.000 tokens for the FAQ, at 3 characters per token.
const FAQ_LIMIT_NOTE =
  "Bot chỉ đọc được khoảng 18.000 ký tự FAQ mỗi bài. Vượt mức đó, các mục cũ nhất không còn được dùng dù vẫn ghi “Bot đã dùng được”: hãy gộp hoặc rút bớt mục cũ.";

export default function FaqPage() {
  const { id } = useParams<{ id: string }>();
  const faq = useQuery(faqQueryOptions(id));
  const [form, setForm] = useState<{ faq?: FaqView } | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <Link href={`/dashboard/assignment/${id}`}>← Bài tập lớn</Link>
      <Card
        classNames={STACKED_HEADER}
        title={<Typography.Title level={4} className="!m-0">FAQ của bài tập lớn</Typography.Title>}
        extra={
          faq.data && faq.data.length > 0 ? (
            <Button type="primary" onClick={() => setForm({})}>
              Thêm FAQ
            </Button>
          ) : null
        }
      >
        <div className="flex flex-col gap-4">
          <p className="m-0 text-sm text-gray-500">{FAQ_LIMIT_NOTE}</p>
          {faq.isError ? (
            <Alert
              type="error"
              showIcon
              title={getErrorMessage(faq.error)}
              action={
                <Button size="small" onClick={() => void faq.refetch()}>
                  Thử lại
                </Button>
              }
            />
          ) : (
            <FaqTable
              items={faq.data ?? []}
              loading={faq.isPending}
              onAdd={() => setForm({})}
              onEdit={(entry) => setForm({ faq: entry })}
            />
          )}
        </div>
      </Card>
      {form && <FaqFormModal assignmentId={id} faq={form.faq} onClose={() => setForm(null)} />}
    </div>
  );
}
