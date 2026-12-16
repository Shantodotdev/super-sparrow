import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import { useMemo, useState, type FormEvent } from "react";
import { Icon, type IconName } from "../components/icon";
import { DailyPlannerModal } from "../components/personal/daily-planner-modal";
import { PersonalCapture } from "../components/personal/personal-capture";
import { PersonalTaskDrawer } from "../components/personal/personal-task-drawer";
import { PersonalTaskRow } from "../components/personal/personal-task-row";
import { useToast } from "../components/toast";
import { formatDuration, toDateKey } from "../lib/personal-parse";
import {
  countPersonalViews,
  isTaskOverdue,
  matchesPersonalView,
  personalPriorities,
  personalPriorityLabel,
} from "../lib/personal-planner";
import { usePersonalStore } from "../lib/personal-store";
import type { PersonalPriority, PersonalTask, PersonalView } from "../lib/personal-types";
import type { Issue } from "../lib/types";
import { issuesQuery } from "../queries/issues";
import { loadQuery } from "../queries/options";
import { meQuery, projectsQuery } from "../queries/project";

export const Route = createFileRoute("/personal")({
  staticData: { section: "personal" },
  loader: async ({ context }) => {
    await Promise.all([
      loadQuery(context.queryClient, meQuery),
      loadQuery(context.queryClient, projectsQuery),
    ]);
    void context.queryClient.prefetchQuery(issuesQuery);
  },
  component: PersonalIssuesPage,
});

const viewItems: Array<{ id: PersonalView; label: string; icon: IconName; accent: string }> = [
  { id: "today", label: "Today", icon: "sun", accent: "text-[#f2c464]" },
  { id: "tomorrow", label: "Tomorrow", icon: "sunrise", accent: "text-[#f2a65a]" },
  { id: "upcoming", label: "Upcoming", icon: "calendar-days", accent: "text-[#4fc3f7]" },
  { id: "inbox", label: "Inbox", icon: "inbox", accent: "text-[#8ba7ff]" },
  { id: "important", label: "Important", icon: "star", accent: "text-[#f5d06f]" },
  { id: "someday", label: "Someday", icon: "cloud", accent: "text-[#a574ff]" },
  { id: "all", label: "All tasks", icon: "list", accent: "text-[#9ba9be]" },
];

const listColors = ["#5379ff", "#4fc3f7", "#44ce91", "#f2c464", "#a574ff", "#f38b8b"];

const viewSubtitle: Record<PersonalView, string> = {
  today: "Focus on today's schedule, deadlines, and carried-over tasks.",
  tomorrow: "Preview and prepare what's lined up for tomorrow.",
  upcoming: "Tasks scheduled or due from today onward, grouped by date.",
  inbox: "Unscheduled captures waiting to be triaged into a list or day.",
  important: "Starred and urgent personal priorities.",
  someday: "Ideas and lower-pressure tasks kept out of your daily queue.",
  all: "Every private personal task across all lists.",
};

/** Owner-scoped Personal Issues & daily planning workspace. */
function PersonalIssuesPage() {
  const { notify } = useToast();
  const { data: me } = useQuery(meQuery);
  const { data: projects = [] } = useQuery(projectsQuery);
  const { data: sharedIssues = [] } = useQuery(issuesQuery);
  const store = usePersonalStore();

  const [activeView, setActiveView] = useState<PersonalView>("today");
  const [activeListId, setActiveListId] = useState<string | null>(null);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [plannerOpen, setPlannerOpen] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<PersonalPriority | "all">("all");
  const [scheduleFilter, setScheduleFilter] = useState<"all" | "scheduled" | "unscheduled">("all");
  const [linkedOnly, setLinkedOnly] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);

  const [creatingList, setCreatingList] = useState(false);
  const [newListName, setNewListName] = useState("");
  const [newListColor, setNewListColor] = useState(listColors[0]!);

  const todayKey = toDateKey(new Date());
  const counts = useMemo(() => countPersonalViews(store.tasks), [store.tasks]);
  const listMap = useMemo(() => new Map(store.lists.map((l) => [l.id, l])), [store.lists]);
  const projectSlugById = useMemo(
    () => new Map(projects.map((project) => [project.id, project.slug])),
    [projects],
  );

  const allTags = useMemo(() => {
    const tagCounts = new Map<string, number>();
    for (const task of store.tasks) {
      if (task.completed) continue;
      for (const tag of task.tags) {
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }
    }
    return [...tagCounts.entries()].sort((a, b) => b[1] - a[1]);
  }, [store.tasks]);

  const assignedSharedIssues = useMemo(
    () =>
      sharedIssues.filter(
        (issue) =>
          issue.assignee_actor_id === me?.id &&
          issue.status !== "done" &&
          issue.status !== "canceled",
      ),
    [sharedIssues, me?.id],
  );

  const linkedIssueKeys = useMemo(
    () => new Set(store.tasks.map((task) => task.linkedRef?.key).filter(Boolean)),
    [store.tasks],
  );

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return store.tasks.filter((task) => {
      if (activeListId) {
        if (task.listId !== activeListId) return false;
      } else if (!matchesPersonalView(task, activeView)) {
        return false;
      }
      if (activeTag && !task.tags.includes(activeTag)) return false;
      if (priorityFilter !== "all" && task.priority !== priorityFilter) return false;
      if (scheduleFilter === "scheduled" && !task.scheduledDate) return false;
      if (scheduleFilter === "unscheduled" && task.scheduledDate) return false;
      if (linkedOnly && !task.linkedRef) return false;
      if (
        q &&
        !task.title.toLowerCase().includes(q) &&
        !task.notes.toLowerCase().includes(q) &&
        !task.tags.some((t) => t.includes(q)) &&
        !(task.linkedRef?.key.toLowerCase().includes(q) ?? false)
      ) {
        return false;
      }
      return true;
    });
  }, [
    store.tasks,
    activeListId,
    activeView,
    activeTag,
    priorityFilter,
    scheduleFilter,
    linkedOnly,
    searchQuery,
  ]);

  const openTasks = filteredTasks.filter((task) => !task.completed);
  const completedTasks = filteredTasks.filter((task) => task.completed);
  const overdueOpen = openTasks.filter((task) => isTaskOverdue(task, todayKey));
  const nonOverdueOpen = openTasks.filter((task) => !isTaskOverdue(task, todayKey));

  const upcomingGroups = useMemo(() => {
    if (activeListId || activeView !== "upcoming") return [];
    const groups = new Map<string, PersonalTask[]>();
    for (const task of openTasks) {
      const key = task.scheduledDate ?? task.dueDate ?? todayKey;
      const list = groups.get(key) ?? [];
      list.push(task);
      groups.set(key, list);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [activeListId, activeView, openTasks, todayKey]);

  const selectedTask = store.tasks.find((task) => task.id === selectedTaskId) ?? null;
  const activeList = activeListId ? listMap.get(activeListId) : undefined;
  const headerTitle = activeList
    ? activeList.name
    : (viewItems.find((item) => item.id === activeView)?.label ?? "Personal Issues");

  const handleCreateList = (event: FormEvent) => {
    event.preventDefault();
    if (!newListName.trim()) return;
    const created = store.addList(newListName, newListColor);
    setNewListName("");
    setCreatingList(false);
    setActiveListId(created.id);
    setActiveTag(null);
  };

  const handleAddLinkedIssueTask = (issue: Issue) => {
    store.addTask({
      title: `Work on ${issue.key}: ${issue.title}`,
      scheduledDate: todayKey,
      estimatedMinutes: 45,
      priority: issue.priority ?? "",
      listId: "engineering",
      linkedRef: {
        kind: "issue",
        key: issue.key,
        title: issue.title,
        projectSlug: projectSlugById.get(issue.project_id),
        status: issue.status,
      },
    });
    notify(`Added private task linked to ${issue.key} without changing the shared issue.`);
  };

  const totalOpenMinutes = openTasks.reduce((sum, item) => sum + item.estimatedMinutes, 0);

  return (
    <div className="workspace-pane flex min-h-0 flex-1 overflow-hidden max-[860px]:flex-col">
      {/* Left personal views & custom lists rail */}
      <aside className="flex w-[228px] shrink-0 flex-col border-r border-[#1e232c] bg-[#0a0c10] px-3 py-4 max-[860px]:w-full max-[860px]:border-r-0 max-[860px]:border-b max-[860px]:py-3">
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto max-[860px]:space-y-3">
          <div>
            <div className="mb-2 px-2.5 text-[11px] font-medium tracking-wide text-[#7c8ba0] uppercase">
              Views
            </div>
            <div className="grid gap-0.5 max-[860px]:flex max-[860px]:flex-wrap max-[860px]:gap-1">
              {viewItems.map((item) => {
                const active = !activeListId && activeView === item.id;
                const count = counts[item.id];
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveView(item.id);
                      setActiveListId(null);
                    }}
                    className={`flex h-8 items-center gap-2.5 rounded-lg border-0 px-2.5 text-left text-[13px] transition-colors ${
                      active
                        ? "bg-[#1a1f29] font-medium text-[#f2f5fa]"
                        : "bg-transparent text-[#9ba9be] hover:bg-[#131720] hover:text-[#e2e7ef]"
                    }`}
                  >
                    <Icon name={item.icon} className={`size-4 ${item.accent}`} />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {count > 0 && (
                      <span className="text-[11px] text-[#7c8ba0] tabular-nums">{count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="max-[860px]:hidden">
            <div className="mb-2 flex items-center justify-between px-2.5 text-[11px] font-medium tracking-wide text-[#7c8ba0] uppercase">
              <span>Lists</span>
              <button
                type="button"
                aria-label="New personal list"
                onClick={() => setCreatingList((open) => !open)}
                className="grid size-5 place-items-center rounded border-0 bg-transparent text-[#8b9ab0] hover:bg-[#1a1f29] hover:text-white"
              >
                <Icon name="plus" className="size-3.5" />
              </button>
            </div>

            {creatingList && (
              <form
                onSubmit={handleCreateList}
                className="mb-2 rounded-lg border border-[#28303e] bg-[#11151d] p-2"
              >
                <input
                  autoFocus
                  type="text"
                  value={newListName}
                  onChange={(event) => setNewListName(event.target.value)}
                  placeholder="List name…"
                  aria-label="New list name"
                  className="h-7 w-full rounded-md border border-[#2c3340] bg-[#0a0c10] px-2 text-[12px]"
                />
                <div className="mt-2 flex items-center justify-between">
                  <div className="flex gap-1">
                    {listColors.map((color) => (
                      <button
                        key={color}
                        type="button"
                        aria-label={`Select color ${color}`}
                        onClick={() => setNewListColor(color)}
                        className={`size-4 rounded-full border-2 ${
                          newListColor === color ? "border-white" : "border-transparent"
                        }`}
                        style={{ backgroundColor: color }}
                      />
                    ))}
                  </div>
                  <button
                    type="submit"
                    className="rounded-md bg-[#2455eb] px-2 py-0.5 text-[11px] font-medium text-white"
                  >
                    Save
                  </button>
                </div>
              </form>
            )}

            <div className="grid gap-0.5">
              {store.lists.map((list) => {
                const count = store.tasks.filter(
                  (task) => !task.completed && task.listId === list.id,
                ).length;
                const active = activeListId === list.id;
                return (
                  <button
                    key={list.id}
                    type="button"
                    onClick={() => setActiveListId(list.id)}
                    className={`flex h-8 items-center gap-2.5 rounded-lg border-0 px-2.5 text-left text-[13px] transition-colors ${
                      active
                        ? "bg-[#1a1f29] font-medium text-[#f2f5fa]"
                        : "bg-transparent text-[#9ba9be] hover:bg-[#131720] hover:text-[#e2e7ef]"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: list.color }}
                    />
                    <span className="min-w-0 flex-1 truncate">{list.name}</span>
                    {count > 0 && (
                      <span className="text-[11px] text-[#7c8ba0] tabular-nums">{count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {allTags.length > 0 && (
            <div className="max-[860px]:hidden">
              <div className="mb-2 flex items-center justify-between px-2.5 text-[11px] font-medium tracking-wide text-[#7c8ba0] uppercase">
                <span>Tags</span>
                {activeTag && (
                  <button
                    type="button"
                    onClick={() => setActiveTag(null)}
                    className="border-0 bg-transparent text-[10px] text-[#8ba7ff] hover:text-white"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5 px-2">
                {allTags.map(([tag, count]) => {
                  const active = activeTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setActiveTag(active ? null : tag)}
                      className={`rounded-full border px-2 py-0.5 text-[11px] transition-colors ${
                        active
                          ? "border-[#6b52a8] bg-[#241b3b] text-[#d6c2ff]"
                          : "border-[#252a34] bg-[#12151c] text-[#9aa8bd] hover:border-[#394152]"
                      }`}
                    >
                      #{tag} <span className="opacity-65">{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="mt-3 flex items-center gap-2 rounded-lg border border-[#1d232f] bg-[#0e1117] px-2.5 py-2 text-[11px] text-[#8290a5] max-[860px]:hidden">
          <Icon name="lock" className="size-3.5 shrink-0 text-[#44ce91]" />
          <span>Private to you · excluded from team search</span>
        </div>
      </aside>

      {/* Main planning canvas */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#08090b]">
        {/* Header */}
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1b2029] px-[26px] pt-5 pb-4 max-[700px]:px-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.03em] text-[#edf0f6]">
                {headerTitle}
              </h1>
              <span className="inline-flex items-center gap-1 rounded-full border border-[#223452] bg-[#0f1729] px-2.5 py-0.5 text-[11px] font-medium text-[#8ba7ff]">
                <Icon name="lock" className="size-3" /> Private
              </span>
              {activeTag && (
                <button
                  type="button"
                  onClick={() => setActiveTag(null)}
                  className="inline-flex items-center gap-1 rounded-full border border-[#4c3978] bg-[#1e1730] px-2.5 py-0.5 text-[11px] font-medium text-[#cbb2ff]"
                >
                  #{activeTag} ×
                </button>
              )}
            </div>
            <p className="mt-1 text-[13px] text-[#8f9eb3]">
              {activeList
                ? `Custom personal list · ${openTasks.length} open (${formatDuration(totalOpenMinutes)})`
                : `${viewSubtitle[activeView]} · ${openTasks.length} open (${formatDuration(totalOpenMinutes)})`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(store.canUndo || store.canRedo) && (
              <div className="flex items-center gap-1 rounded-full border border-[#252b36] bg-[#101318] p-0.5">
                <button
                  type="button"
                  disabled={!store.canUndo}
                  onClick={() => {
                    store.undo();
                    notify("Undid last personal change");
                  }}
                  title="Undo"
                  aria-label="Undo last change"
                  className="inline-flex h-7 items-center gap-1 rounded-full border-0 bg-transparent px-2 text-[12px] text-[#a8b6ca] hover:bg-[#1c212c] hover:text-white disabled:opacity-35"
                >
                  <Icon name="undo-2" className="size-3.5" />
                  Undo
                </button>
                <button
                  type="button"
                  disabled={!store.canRedo}
                  onClick={store.redo}
                  title="Redo"
                  aria-label="Redo change"
                  className="grid size-7 place-items-center rounded-full border-0 bg-transparent text-[#a8b6ca] hover:bg-[#1c212c] hover:text-white disabled:opacity-35"
                >
                  <Icon name="redo-2" className="size-3.5" />
                </button>
              </div>
            )}

            <Link
              to="/calendar"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#303641] bg-[#14171c] px-3.5 py-1.5 text-[13px] font-medium text-[#dce4f2] transition-colors hover:bg-[#1f242e]"
            >
              <Icon name="calendar" className="size-3.5 text-[#4fc3f7]" />
              Calendar
            </Link>

            <button
              type="button"
              onClick={() => setPlannerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#5f7fff] bg-[#2455eb] px-4 py-1.5 text-[13px] font-[550] text-white shadow-[0_4px_14px_#2455eb38,inset_0_1px_#ffffff24] transition-colors hover:border-[#89a0ff] hover:bg-[#3566f6]"
            >
              <Icon name="sparkles" className="size-3.5" />
              Plan my day
            </button>
          </div>
        </header>

        {/* Scrollable body */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-[26px] py-5 max-[700px]:px-4">
          {/* Quick capture */}
          <PersonalCapture
            lists={store.lists}
            sharedIssues={sharedIssues}
            projectSlugById={projectSlugById}
            activeView={activeView}
            activeListId={activeListId}
            onAdd={(input) => {
              const created = store.addTask(input);
              notify(`Added "${created.title}"`);
            }}
          />

          {/* Smart filter bar */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative max-w-[300px] min-w-[180px] flex-[1_1_220px]">
              <Icon
                name="search"
                className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[#738298]"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Filter personal tasks…"
                aria-label="Filter personal tasks"
                className="h-8 w-full rounded-full border border-[#242a35] bg-[#0e1117] pr-3 pl-8 text-[12px] text-[#edf0f6] placeholder:text-[#667489]"
              />
            </div>

            <select
              aria-label="Filter by priority"
              value={priorityFilter}
              onChange={(event) =>
                setPriorityFilter(event.target.value as PersonalPriority | "all")
              }
              className="h-8 w-auto rounded-full border border-[#252b36] bg-[#101318] px-3 text-[12px] text-[#c5cfdd]"
            >
              <option value="all">All priorities</option>
              {personalPriorities.map((level) => (
                <option key={level} value={level}>
                  {personalPriorityLabel[level]}
                </option>
              ))}
            </select>

            <div className="flex items-center rounded-full border border-[#252b36] bg-[#101318] p-0.5 text-[12px]">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "scheduled", label: "Scheduled" },
                  { id: "unscheduled", label: "Unscheduled" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScheduleFilter(opt.id)}
                  className={`rounded-full border-0 px-2.5 py-0.5 transition-colors ${
                    scheduleFilter === opt.id
                      ? "bg-[#1f2633] font-medium text-[#edf0f6]"
                      : "bg-transparent text-[#8b9ab0] hover:text-[#dce4f2]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setLinkedOnly((v) => !v)}
              className={`h-8 rounded-full border px-3 text-[12px] font-medium transition-colors ${
                linkedOnly
                  ? "border-[#3c569c] bg-[#15213d] text-[#a5bfff]"
                  : "border-[#252b36] bg-[#101318] text-[#95a4ba] hover:text-[#dce4f2]"
              }`}
            >
              Linked to team
            </button>

            <button
              type="button"
              onClick={() => setShowCompleted((v) => !v)}
              className={`ml-auto h-8 rounded-full border px-3 text-[12px] font-medium transition-colors ${
                showCompleted
                  ? "border-[#255c44] bg-[#122920] text-[#72e0ad]"
                  : "border-[#252b36] bg-[#101318] text-[#95a4ba] hover:text-[#dce4f2]"
              }`}
            >
              {showCompleted
                ? `Hide done (${completedTasks.length})`
                : `Show done (${completedTasks.length})`}
            </button>
          </div>

          {/* Overdue carry-over banner */}
          {overdueOpen.length > 0 && !activeListId && activeView === "today" && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#542c33] bg-[#211216] px-4 py-2.5">
              <div className="flex items-center gap-2.5 text-[13px] text-[#f6b1b8]">
                <Icon name="clock" className="size-4 shrink-0" />
                <span>
                  <strong>{overdueOpen.length}</strong> unfinished{" "}
                  {overdueOpen.length === 1 ? "task" : "tasks"} carried over from earlier days.
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const moved = store.moveUnfinishedToToday();
                  if (moved > 0) notify(`Moved ${moved} unfinished tasks to Today.`);
                }}
                className="rounded-full border border-[#6e3a43] bg-[#361a20] px-3 py-1 text-[12px] font-medium text-[#ffd3d7] transition-colors hover:bg-[#49232b]"
              >
                Move unfinished to Today
              </button>
            </div>
          )}

          {/* Task groups */}
          {openTasks.length === 0 && (!showCompleted || completedTasks.length === 0) ? (
            <div className="grid justify-items-center gap-2.5 rounded-xl border border-dashed border-[#2a303a] bg-[#0c0e12] px-6 py-14 text-center">
              <Icon name="square-check" className="size-8 text-[#6e7d92]" />
              <h2 className="text-[16px] font-semibold text-[#edf0f6]">Nothing here yet</h2>
              <p className="max-w-120 text-[13px] text-[#8d9cb2]">
                Capture a task above using natural language, or pull an assigned team issue into
                your private schedule below.
              </p>
            </div>
          ) : !activeListId && activeView === "upcoming" ? (
            <div className="space-y-5">
              {upcomingGroups.map(([dateKey, groupTasks]) => (
                <section key={dateKey} className="space-y-2">
                  <h2 className="text-[12px] font-semibold tracking-wide text-[#8c9cb2] uppercase">
                    {dateKey === todayKey ? "Today" : format(parseISO(dateKey), "EEEE, MMM d")}{" "}
                    <span className="font-normal text-[#6d7c92]">({groupTasks.length})</span>
                  </h2>
                  {groupTasks.map((task) => (
                    <PersonalTaskRow
                      key={task.id}
                      task={task}
                      list={listMap.get(task.listId)}
                      selected={selectedTaskId === task.id}
                      onSelect={() => setSelectedTaskId(task.id)}
                      onToggleComplete={() => store.toggleComplete(task.id)}
                      onToggleImportant={() => store.toggleImportant(task.id)}
                    />
                  ))}
                </section>
              ))}
            </div>
          ) : (
            <div className="space-y-5">
              {overdueOpen.length > 0 && (
                <section className="space-y-2">
                  <h2 className="text-[12px] font-semibold tracking-wide text-[#f39aa3] uppercase">
                    Overdue ({overdueOpen.length})
                  </h2>
                  {overdueOpen.map((task) => (
                    <PersonalTaskRow
                      key={task.id}
                      task={task}
                      list={listMap.get(task.listId)}
                      selected={selectedTaskId === task.id}
                      onSelect={() => setSelectedTaskId(task.id)}
                      onToggleComplete={() => store.toggleComplete(task.id)}
                      onToggleImportant={() => store.toggleImportant(task.id)}
                      onQuickScheduleToday={() => {
                        store.scheduleTask(task.id, todayKey, null);
                        notify(`Moved "${task.title}" to Today`);
                      }}
                    />
                  ))}
                </section>
              )}

              {nonOverdueOpen.length > 0 && (
                <section className="space-y-2">
                  {overdueOpen.length > 0 && (
                    <h2 className="text-[12px] font-semibold tracking-wide text-[#8c9cb2] uppercase">
                      Active ({nonOverdueOpen.length})
                    </h2>
                  )}
                  {nonOverdueOpen.map((task) => (
                    <PersonalTaskRow
                      key={task.id}
                      task={task}
                      list={listMap.get(task.listId)}
                      selected={selectedTaskId === task.id}
                      onSelect={() => setSelectedTaskId(task.id)}
                      onToggleComplete={() => store.toggleComplete(task.id)}
                      onToggleImportant={() => store.toggleImportant(task.id)}
                    />
                  ))}
                </section>
              )}
            </div>
          )}

          {showCompleted && completedTasks.length > 0 && (
            <section className="space-y-2 pt-2">
              <h2 className="text-[12px] font-semibold tracking-wide text-[#6f7e94] uppercase">
                Completed ({completedTasks.length})
              </h2>
              {completedTasks.map((task) => (
                <PersonalTaskRow
                  key={task.id}
                  task={task}
                  list={listMap.get(task.listId)}
                  selected={selectedTaskId === task.id}
                  onSelect={() => setSelectedTaskId(task.id)}
                  onToggleComplete={() => store.toggleComplete(task.id)}
                  onToggleImportant={() => store.toggleImportant(task.id)}
                />
              ))}
            </section>
          )}

          {/* Assigned shared team issues tray (read-only link into personal planning) */}
          {assignedSharedIssues.length > 0 && !activeListId && activeView === "today" && (
            <section className="rounded-xl border border-[#202631] bg-[#0c0f14] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[13px] font-semibold text-[#dce4f2]">
                    Assigned team issues ({assignedSharedIssues.length})
                  </h2>
                  <p className="mt-0.5 text-[12px] text-[#7f8ea3]">
                    Link any shared issue into your private schedule without changing its team
                    status or due date.
                  </p>
                </div>
                <Link
                  to="/issues"
                  className="text-[12px] font-medium text-[#8ba7ff] hover:text-[#bfd0ff]"
                >
                  Open My issues →
                </Link>
              </div>
              <div className="grid gap-1.5">
                {assignedSharedIssues.slice(0, 5).map((issue) => {
                  const alreadyLinked = linkedIssueKeys.has(issue.key);
                  return (
                    <div
                      key={issue.id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-[#1d222c] bg-[#101319] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <span className="mr-2 font-mono text-[12px] text-[#8ba7ff]">
                          {issue.key}
                        </span>
                        <span className="truncate text-[13px] text-[#dce4f2]">{issue.title}</span>
                      </div>
                      {alreadyLinked ? (
                        <span className="shrink-0 rounded-full border border-[#22503e] bg-[#11261e] px-2.5 py-0.5 text-[11px] font-medium text-[#6ce0ad]">
                          Linked
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleAddLinkedIssueTask(issue)}
                          className="shrink-0 rounded-full border border-[#2d3d64] bg-[#131d35] px-2.5 py-1 text-[11px] font-medium text-[#9cb8ff] hover:bg-[#1b294a]"
                        >
                          + Plan in my day
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Task Detail Drawer */}
      <PersonalTaskDrawer
        task={selectedTask}
        lists={store.lists}
        sharedIssues={sharedIssues}
        projectSlugById={projectSlugById}
        onClose={() => setSelectedTaskId(null)}
        onUpdate={store.updateTask}
        onDelete={(id) => {
          store.deleteTask(id);
          notify("Deleted personal task");
        }}
        onAddSubtask={store.addSubtask}
        onToggleSubtask={store.toggleSubtask}
        onDeleteSubtask={store.deleteSubtask}
        onConvertToTeamIssue={(task) => {
          notify(`Ready to convert "${task.title}" once backend personal promotion is connected.`);
        }}
      />

      {/* Agent-assisted Daily Planner */}
      <DailyPlannerModal
        open={plannerOpen}
        onClose={() => setPlannerOpen(false)}
        dateKey={todayKey}
        tasks={store.tasks}
        commitments={store.commitments}
        assignedSharedIssues={assignedSharedIssues}
        onApply={(changes) => {
          store.applyPlanProposal(changes);
          notify(`Scheduled ${changes.length} focus blocks. Click Undo anytime to revert.`);
        }}
        onAddLinkedIssueTask={handleAddLinkedIssueTask}
        onMoveUnfinished={() => {
          const count = store.moveUnfinishedToToday();
          if (count > 0) notify(`Moved ${count} unfinished tasks to Today.`);
        }}
      />
    </div>
  );
}
