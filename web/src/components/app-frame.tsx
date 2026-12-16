import type { ReactNode } from "react";
import { Sidebar } from "./sidebar";

/**
 * Keeps navigation and page geometry independent of resource loading and background refreshes.
 * The frame fills the viewport and only `main` scrolls: scrolling the document made the desktop
 * webview reposition the sticky sidebar and headers a frame late, so they bounced and flashed.
 * Long pages go further: the issue list scrolls in its own pane below a toolbar that stays put.
 */
export function AppFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-dvh overflow-hidden">
      <Sidebar />
      <main
        id="app-main"
        className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-none [&:has(>_.issue-board)]:flex [&:has(>_.issue-board)]:flex-col [&:has(>_.issue-board)]:overflow-hidden [&:has(>_.issue-list-pane)]:flex [&:has(>_.issue-list-pane)]:flex-col [&:has(>_.issue-list-pane)]:overflow-hidden [&:has(>_.pr-review)]:flex [&:has(>_.pr-review)]:flex-col [&:has(>_.pr-review)]:overflow-hidden [&:has(>_.workspace-pane)]:flex [&:has(>_.workspace-pane)]:flex-col [&:has(>_.workspace-pane)]:overflow-hidden"
      >
        {children}
      </main>
    </div>
  );
}
