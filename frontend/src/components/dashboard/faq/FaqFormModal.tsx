"use client";

import { useQueryClient } from "@tanstack/react-query";
import { FaqContentModal } from "@/components/dashboard/FaqContentModal";
import type { FaqView } from "@/interface/lecturerLoop.interface";
import { faqKeys } from "@/services/faq.keys";
import { createFaq, reviseFaq } from "@/services/faq.service";

// Without `faq` it creates an entry; with it, it revises that one.
export function FaqFormModal({
  assignmentId,
  faq,
  onClose,
}: {
  assignmentId: string;
  faq?: FaqView;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  return (
    <FaqContentModal
      title={faq ? `Sửa mục ${faq.ref}` : "Thêm mục FAQ"}
      okText="Lưu mục FAQ"
      assignmentId={assignmentId}
      initial={{
        question: faq?.question ?? "",
        answer: faq?.answer ?? "",
        appliesFromVersion: faq?.appliesFromVersion,
      }}
      save={(content) =>
        faq ? reviseFaq(faq.id, content) : createFaq({ assignmentId, ...content })
      }
      refresh={() => void queryClient.invalidateQueries({ queryKey: faqKeys.all })}
      onClose={onClose}
    />
  );
}
