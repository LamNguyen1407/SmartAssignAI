"use client";

import { useQueryClient } from "@tanstack/react-query";
import { FaqContentModal } from "@/components/dashboard/FaqContentModal";
import type { EscalationLecturerView } from "@/interface/lecturerLoop.interface";
import { escalationKeys } from "@/services/escalation.keys";
import { answerEscalation } from "@/services/escalation.service";
import { faqKeys } from "@/services/faq.keys";

export function AnswerEscalationModal({
  escalation,
  onClose,
}: {
  escalation: EscalationLecturerView;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  return (
    <FaqContentModal
      title="Trả lời câu hỏi"
      okText="Lưu và trả lời"
      assignmentId={escalation.assignmentId}
      initial={{ question: escalation.question, answer: "" }}
      save={async (content) => (await answerEscalation(escalation.id, content)).faq}
      refresh={() => {
        void queryClient.invalidateQueries({ queryKey: escalationKeys.all });
        void queryClient.invalidateQueries({ queryKey: faqKeys.all });
      }}
      onClose={onClose}
    />
  );
}
