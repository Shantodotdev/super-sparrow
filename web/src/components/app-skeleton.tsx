import { useRouterState } from "@tanstack/react-router";
import type { NavSection } from "../lib/types";
import { ProjectNavSkeleton, SidebarView } from "./sidebar";
import {
  Bone,
  IssueDetailSkeleton,
  IssueListSkeleton,
  PullRequestSkeleton,
  RowsSkeleton,
} from "./skeleton";

const fixedSections: Record<string, NavSection> = {
  "/": "home",
  "/personal": "personal",
  "/calendar": "calendar",
  "/inbox": "inbox",
  "/integrations": "integrations",
  "/settings": "settings",
};

function usePathname() {
  return useRouterState({
    select: (state) => state.location.pathname.replace(/(.)\/+$/, "$1"),
  });
}

/** The app frame while sign-in is checked: the fixed navigation, with only the data as placeholders. */
export function AppShellSkeleton() {
  const pathname = usePathname();

  return (
    <div
      className="flex h-dvh overflow-hidden bg-[#08090b]"
      role="status"
      aria-label="Loading Super Sparrow"
    >
      <SidebarView section={fixedSections[pathname]}>
        <ProjectNavSkeleton />
      </SidebarView>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-none">
        <PageContentSkeleton />
      </main>
    </div>
  );
}

/** The placeholder shaped like the page being opened. */
export function PageContentSkeleton() {
  const pathname = usePathname();
  const conversation = useRouterState({
    select: (state): boolean =>
      (state.location.search as { view?: unknown }).view === "conversation",
  });

  if (pathname === "/") return <HomeSkeleton />;
  if (pathname === "/personal") return <PersonalSkeleton />;
  if (pathname === "/calendar") return <CalendarSkeleton />;
  if (/^\/[^/]+\/pulls\/\d+$/.test(pathname)) {
    return <PullRequestSkeleton conversation={conversation} />;
  }
  if (/^\/[^/]+\/issues\/[^/]+$/.test(pathname)) return <IssueDetailSkeleton />;
  if (/^\/[^/]+\/issues$/.test(pathname)) return <IssuesSkeleton />;

  return (
    <div className="grid gap-6 px-[26px] py-6 max-[700px]:px-4" role="status" aria-label="Loading">
      <div className="grid gap-2">
        <Bone className="h-8 w-52 rounded-md" />
        <Bone className="h-4 w-80 max-w-full" />
      </div>
      <RowsSkeleton label="Loading page" rows={5} />
    </div>
  );
}

function HomeSkeleton() {
  const card = "rounded-2xl border border-[#212630] bg-[#101318] p-5";

  return (
    <div role="status" aria-label="Loading home">
      <h1 className="px-[26px] pt-[24px] max-[700px]:px-4">Home</h1>
      <div className="grid gap-4 px-[26px] pt-5 pb-5 max-[700px]:px-4">
        <div className="grid grid-cols-4 gap-4 max-[1000px]:grid-cols-2">
          {["Open issues", "Open findings", "Tasks for today", "Completed in 7 days"].map(
            (label) => (
              <div key={label} className={card}>
                <div className="text-[15px] font-medium text-[#9ba9bc]">{label}</div>
                <Bone className="mt-3 h-7 w-14" />
              </div>
            ),
          )}
        </div>
        <div className="grid grid-cols-3 gap-4 max-[1100px]:grid-cols-1">
          <div className={`col-span-2 max-[1100px]:col-span-1 ${card}`}>
            <Bone className="h-5 w-56" />
            <Bone className="mt-5 h-[205px] w-full rounded-lg" />
          </div>
          <div className={card}>
            <Bone className="h-5 w-48" />
            <div className="mt-6 grid gap-7">
              {[0, 1, 2, 3].map((row) => (
                <Bone key={row} className="h-6 w-full" />
              ))}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4 max-[1100px]:grid-cols-1">
          <RowsSkeleton label="Loading tasks" rows={4} />
          <RowsSkeleton label="Loading your issues" rows={4} />
        </div>
      </div>
    </div>
  );
}

function PersonalSkeleton() {
  return (
    <div
      className="workspace-pane flex min-h-0 flex-1 overflow-hidden max-[860px]:flex-col"
      role="status"
      aria-label="Loading personal tasks"
    >
      <aside className="w-[264px] shrink-0 border-r border-[#1e232c] bg-[#0a0c10] px-6 py-6 max-[860px]:hidden">
        <div className="grid gap-5">
          {["w-20", "w-24", "w-24", "w-24", "w-20"].map((width, index) => (
            <div key={index} className="flex items-center gap-3">
              <Bone className="size-4 shrink-0" />
              <Bone className={`h-4 ${width}`} />
            </div>
          ))}
        </div>
      </aside>
      <div className="min-w-0 flex-1 px-[26px] py-5 max-[700px]:px-4">
        <Bone className="h-10 w-40 rounded-md" />
        <Bone className="mt-6 h-12 w-full rounded-full" />
        <RowsSkeleton label="Loading rows" rows={6} className="mt-6" />
      </div>
    </div>
  );
}

function CalendarSkeleton() {
  return (
    <div
      className="workspace-pane flex min-h-0 flex-1 flex-col overflow-hidden"
      role="status"
      aria-label="Loading calendar"
    >
      <header className="flex items-center justify-between gap-3 border-b border-[#1f242d] px-[26px] py-4 max-[700px]:px-4">
        <h1>Calendar</h1>
        <div className="flex gap-2">
          <Bone className="h-10 w-32 rounded-full" />
          <Bone className="h-10 w-40 rounded-full" />
        </div>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-7 overflow-hidden">
        {[0, 1, 2, 3, 4, 5, 6].map((day) => (
          <div key={day} className="border-r border-[#1b2029] px-3 pt-3 last:border-r-0">
            <Bone className="mx-auto size-9 rounded-full" />
            <Bone className={`h-16 w-full rounded-lg ${day % 2 ? "mt-24" : "mt-14"}`} />
            {day % 3 === 0 && <Bone className="mt-20 h-24 w-full rounded-lg" />}
          </div>
        ))}
      </div>
    </div>
  );
}

function IssuesSkeleton() {
  return (
    <div className="pt-6" role="status" aria-label="Loading project">
      <div className="mb-5 flex items-center gap-3 px-[26px] max-[700px]:px-4">
        <Bone className="h-10 w-[260px] rounded-full" />
        <Bone className="h-9 w-24 rounded-full" />
        <Bone className="h-9 w-24 rounded-full max-[700px]:hidden" />
        <Bone className="ml-auto h-9 w-28 rounded-full" />
      </div>
      <IssueListSkeleton />
    </div>
  );
}
