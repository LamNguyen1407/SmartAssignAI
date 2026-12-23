import { create } from "zustand";

export interface ChatDraft {
  assignmentId: string;
  question: string;
}

interface ChatDraftStore {
  draft: ChatDraft | null;
  setDraft: (draft: ChatDraft) => void;
  clearDraft: () => void;
}

// Carries one question from the self-check page to /chat. In memory only: the
// text must not end up in the URL or in the browser storage.
export const useChatDraftStore = create<ChatDraftStore>((set) => ({
  draft: null,
  setDraft: (draft) => set({ draft }),
  clearDraft: () => set({ draft: null }),
}));
