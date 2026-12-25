"use client";

import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Card, Segmented, Skeleton, Typography } from "antd";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { AnswerEscalationModal } from "@/components/dashboard/escalation/AnswerEscalationModal";
import { CloseEscalationModal } from "@/components/dashboard/escalation/CloseEscalationModal";
import {
  ESCALATION_STATUS_LABELS,
  EscalationTable,
} from "@/components/dashboard/escalation/EscalationTable";
import { LinkFaqModal } from "@/components/dashboard/escalation/LinkFaqModal";
import type { EscalationLecturerView, EscalationStatus } from "@/interface/lecturerLoop.interface";
import { getErrorMessage } from "@/lib/api-error";
import { escalationsQueryOptions } from "@/services/escalation.keys";

const STATUSES: EscalationStatus[] = ["open", "answered", "closed"];

const MODALS = {
  answer: AnswerEscalationModal,
  link: LinkFaqModal,
  close: CloseEscalationModal,
};

function Escalations() {
  const router = useRouter();
  const requested = useSearchParams().get("status");
  const status = STATUSES.find((s) => s === requested) ?? "open";
  const escalations = useQuery(escalationsQueryOptions({ status }));
  const [active, setActive] = useState<{
    action: keyof typeof MODALS;
    escalation: EscalationLecturerView;
  } | null>(null);
  const ActiveModal = active && MODALS[active.action];

  return (
    <Card
      // On a phone the controls go below the title.
      classNames={{ header: "max-md:!py-3 max-md:[&>div]:!flex-col max-md:[&>div]:!items-start max-md:[&>div]:gap-2", extra: "max-md:!ms-0" }}
      title={<Typography.Title level={4} className="!m-0">Câu hỏi chuyển tới</Typography.Title>}
      extra={
        <Segmented<EscalationStatus>
          aria-label="Trạng thái câu hỏi"
          value={status}
          onChange={(next) => router.replace(`/dashboard/escalations?status=${next}`)}
          options={STATUSES.map((s) => ({ value: s, label: ESCALATION_STATUS_LABELS[s] }))}
        />
      }
    >
      {escalations.isError ? (
        <Alert
          type="error"
          showIcon
          title={getErrorMessage(escalations.error)}
          action={
            <Button size="small" onClick={() => void escalations.refetch()}>
              Thử lại
            </Button>
          }
        />
      ) : (
        <EscalationTable
          items={escalations.data ?? []}
          loading={escalations.isPending}
          onAnswer={(escalation) => setActive({ action: "answer", escalation })}
          onLink={(escalation) => setActive({ action: "link", escalation })}
          onClose={(escalation) => setActive({ action: "close", escalation })}
        />
      )}
      {active && ActiveModal && (
        <ActiveModal escalation={active.escalation} onClose={() => setActive(null)} />
      )}
    </Card>
  );
}

export default function EscalationsPage() {
  return (
    <Suspense fallback={<Skeleton active />}>
      <Escalations />
    </Suspense>
  );
}
