"use client";

import { Drawer } from "antd";
import { HistoryIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import ChatSidebar from "./ChatSidebar";

// Below lg this takes the place of the sidebar. An antd drawer, not a Sheet: the antd dialog
// that asks before a deletion must open above it and take the focus.
export function ChatHistoryDrawer() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="-ml-2 lg:hidden"
        aria-label="Các cuộc hội thoại"
        onClick={() => setOpen(true)}
      >
        <HistoryIcon aria-hidden="true" />
      </Button>
      <Drawer
        title="Các cuộc hội thoại"
        placement="left"
        size={300}
        zIndex={1001} // above the app header, sticky at z-[1000]
        open={open}
        onClose={() => setOpen(false)}
        closable={{ "aria-label": "Đóng" }}
        styles={{ body: { padding: 0, background: "#1E293B" } }}
      >
        <div
          className="h-full"
          onClick={(e) => {
            if ((e.target as Element).closest("a")) setOpen(false);
          }}
        >
          <ChatSidebar />
        </div>
      </Drawer>
    </>
  );
}
