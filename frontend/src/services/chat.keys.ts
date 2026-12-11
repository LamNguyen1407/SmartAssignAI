// `['chatSession']` is the key ChatSidebar already uses for the session list.
export const chatKeys = {
  sessions: () => ["chatSession"] as const,
  session: (id: string) => ["chatSession", id] as const,
  messages: (id: string) => ["chatMessages", id] as const,
};
