import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { all, Filter } from "../components/filter";
import { Icon, type IconName } from "../components/icon";
import { Input } from "../components/input";
import { PersonalCapture } from "../components/personal/personal-capture";
import { PersonalTaskDrawer } from "../components/personal/personal-task-drawer";
import { PersonalTaskRow } from "../components/personal/personal-task-row";
import { useToast } from "../components/toast";
import {
  issuePriorities,
  issuePriorityColor,
  issuePriorityIcon,
  issuePriorityLabel,
} from "../lib/issue-status";
import { toDateKey } from "../lib/personal-parse";
import { countPersonalViews, isTaskOverdue, matchesPersonalView } from "../lib/personal-planner";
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

const priorityFilterOptions = issuePriorities.map((level) => ({
  value: level,
  label: issuePriorityLabel[level],
  icon: issuePriorityIcon[level],
  iconClassName: issuePriorityColor[level],
  labelClassName: issuePriorityColor[level],
}));

const teamLinkFilterOptions = [
  {
    value: "linked",
    label: "Linked to team",
    icon: "link" as const,
    iconClassName: "text-[#8ba7ff]",
  },
  {
    value: "unlinked",
    label: "Personal only",
    icon: "square-check" as const,
    iconClassName: "text-[#44ce91]",
  },
];

function TaskGroup({
  title,
  count,
  icon,
  iconClassName,
  bgClassName,
  collapsed,
  onToggle,
  action,
  children,
}: {
  title: string;
  count: number;
  icon: IconName;
  iconClassName: string;
  bgClassName: string;
  collapsed: boolean;
  onToggle: () => void;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className={`flex w-full items-center rounded-[8px] ${bgClassName}`}>
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={onToggle}
          className="group/toggle flex min-w-0 flex-1 items-center gap-[10px] rounded-[8px] border-0 bg-transparent px-[12px] py-[8px] text-left"
        >
          <Icon
            name="chevron-down"
            className="transition-transform duration-180 ease-[ease] group-aria-[expanded=false]/toggle:-rotate-90 motion-reduce:transition-none"
          />
          <Icon name={icon} className={`text-[17px] ${iconClassName}`} />
          <strong>{title}</strong>
          <span className="text-[13px] font-medium text-[#9ba9bc]">{count}</span>
        </button>
        {action && <div className="pr-[8px]">{action}</div>}
      </div>
      {!collapsed && <div className="mt-1">{children}</div>}
    </section>
  );
}

/** Owner-scoped Personal Issues workspace reusing Issues list layout and controls. */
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
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([]);

  const [searchQuery, setSearchQuery] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<string>(all);
  const [scheduleFilter, setScheduleFilter] = useState<"all" | "scheduled" | "unscheduled">("all");
  const [linkFilter, setLinkFilter] = useState<string>(all);
  const [showCompleted, setShowCompleted] = useState(false);

  const [creatingList, setCreatingList] = useState(false);
  const [newListName, setNewListName] = useState("");
  const [newListColor, setNewListColor] = useState(listColors[0]!);

  const todayKey = toDateKey(new Date());
  const inTodayView = !activeListId && activeView === "today";
  const counts = useMemo(() => countPersonalViews(store.tasks), [store.tasks]);
  const listMap = useMemo(() => new Map(store.lists.map((l) => [l.id, l])), [store.lists]);
  const projectSlugById = useMemo(
    () => new Map(projects.map((project) => [project.id, project.slug])),
    [projects],
  );

  const toggleGroup = (key: string) =>
    setCollapsedGroups((items) =>
      items.includes(key) ? items.filter((item) => item !== key) : [...items, key],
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
      if (priorityFilter !== all && task.priority !== (priorityFilter as PersonalPriority)) {
        return false;
      }
      if (scheduleFilter === "scheduled" && !task.scheduledDate) return false;
      if (scheduleFilter === "unscheduled" && task.scheduledDate) return false;
      if (linkFilter === "linked" && !task.linkedRef) return false;
      if (linkFilter === "unlinked" && task.linkedRef) return false;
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
    linkFilter,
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
    notify(`Added task linked to ${issue.key}`);
  };

  return (
    <div className="workspace-pane flex min-h-0 flex-1 overflow-hidden max-[860px]:flex-col">
      {/* Left personal views & custom lists sidebar */}
      <aside className="flex w-[264px] shrink-0 flex-col border-r border-[#1e232c] bg-[#0a0c10] px-3.5 py-5 max-[860px]:w-full max-[860px]:border-r-0 max-[860px]:border-b max-[860px]:py-3">
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto max-[860px]:space-y-3">
          <div>
            <div className="mb-2 px-3 text-[13px] font-medium text-[#8290a5]">Views</div>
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
                    className={`flex h-[36px] items-center gap-3 rounded-lg border-0 px-3 text-left text-[14px] transition-colors ${
                      active
                        ? "bg-[#1a1f29] font-medium text-[#f2f5fa]"
                        : "bg-transparent text-[#aab6c8] hover:bg-[#131720] hover:text-[#e2e7ef]"
                    }`}
                  >
                    <Icon name={item.icon} className={`size-[17px] ${item.accent}`} />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {count > 0 && (
                      <span className="text-[13px] text-[#8290a5] tabular-nums">{count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="max-[860px]:hidden">
            <div className="mb-2 flex items-center justify-between px-3 text-[13px] font-medium text-[#8290a5]">
              <span>Lists</span>
              <button
                type="button"
                aria-label="New personal list"
                onClick={() => setCreatingList((open) => !open)}
                className="grid size-6 place-items-center rounded border-0 bg-transparent text-[#8b9ab0] hover:bg-[#1a1f29] hover:text-white"
              >
                <Icon name="plus" className="size-4" />
              </button>
            </div>

            {creatingList && (
              <form
                onSubmit={handleCreateList}
                className="mb-2.5 rounded-lg border border-[#28303e] bg-[#11151d] p-2.5"
              >
                <Input
                  autoFocus
                  type="text"
                  value={newListName}
                  onChange={(event) => setNewListName(event.target.value)}
                  placeholder="List name…"
                  aria-label="New list name"
                  className="h-9 rounded-[8px]"
                />
                <div className="mt-2.5 flex items-center justify-between">
                  <div className="flex gap-1.5">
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
                    className="rounded-md bg-[#2455eb] px-2.5 py-1 text-[13px] font-medium text-white"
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
                    className={`flex h-[36px] items-center gap-3 rounded-lg border-0 px-3 text-left text-[14px] transition-colors ${
                      active
                        ? "bg-[#1a1f29] font-medium text-[#f2f5fa]"
                        : "bg-transparent text-[#aab6c8] hover:bg-[#131720] hover:text-[#e2e7ef]"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: list.color }}
                    />
                    <span className="min-w-0 flex-1 truncate">{list.name}</span>
                    {count > 0 && (
                      <span className="text-[13px] text-[#8290a5] tabular-nums">{count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {allTags.length > 0 && (
            <div className="max-[860px]:hidden">
              <div className="mb-2 flex items-center justify-between px-3 text-[13px] font-medium text-[#8290a5]">
                <span>Tags</span>
                {activeTag && (
                  <button
                    type="button"
                    onClick={() => setActiveTag(null)}
                    className="border-0 bg-transparent text-[12px] text-[#8ba7ff] hover:text-white"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5 px-2.5">
                {allTags.map(([tag, count]) => {
                  const active = activeTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setActiveTag(active ? null : tag)}
                      className={`rounded-full border px-2.5 py-0.5 text-[13px] transition-colors ${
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
      </aside>

      {/* Main planning canvas */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#08090b]">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1b2029] px-[26px] py-5 max-[700px]:px-4">
          <div className="flex flex-wrap items-center gap-3">
            <h1>{headerTitle}</h1>
            {activeTag && (
              <button
                type="button"
                onClick={() => setActiveTag(null)}
                className="inline-flex items-center gap-1 rounded-full border border-[#4c3978] bg-[#1e1730] px-3 py-0.5 text-[13px] font-medium text-[#cbb2ff]"
              >
                #{activeTag} ×
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {(store.canUndo || store.canRedo) && (
              <div className="flex items-center gap-1 rounded-full border border-[#252b36] bg-[#101318] p-0.5">
                <button
                  type="button"
                  disabled={!store.canUndo}
                  onClick={() => {
                    store.undo();
                    notify("Undid last change");
                  }}
                  title="Undo"
                  aria-label="Undo last change"
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border-0 bg-transparent px-3 text-[13px] text-[#a8b6ca] hover:bg-[#1c212c] hover:text-white disabled:opacity-35"
                >
                  <Icon name="undo-2" className="size-4" />
                  Undo
                </button>
                <button
                  type="button"
                  disabled={!store.canRedo}
                  onClick={store.redo}
                  title="Redo"
                  aria-label="Redo change"
                  className="grid size-8 place-items-center rounded-full border-0 bg-transparent text-[#a8b6ca] hover:bg-[#1c212c] hover:text-white disabled:opacity-35"
                >
                  <Icon name="redo-2" className="size-4" />
                </button>
              </div>
            )}

            <Link
              to="/calendar"
              className="inline-flex items-center gap-2 rounded-full border border-[#303641] bg-[#14171c] px-4 py-2 text-[14px] font-medium text-[#dce4f2] transition-colors hover:bg-[#1f242e]"
            >
              <Icon name="calendar" className="size-4 text-[#4fc3f7]" />
              Calendar
            </Link>
          </div>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-[26px] py-5 max-[700px]:px-4">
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

          {/* Toolbar matching the Issues and Pull Requests pages */}
          <div className="flex flex-wrap items-center gap-[12px]">
            <Input
              className="w-[295px] max-w-[295px] min-w-[160px] flex-[1_1_180px] rounded-full"
              placeholder="Search tasks..."
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") event.currentTarget.blur();
              }}
              aria-label="Filter personal tasks"
            />

            <Filter
              name="Priority"
              value={priorityFilter}
              onChange={setPriorityFilter}
              options={priorityFilterOptions}
            />

            <Filter
              name="Link"
              value={linkFilter}
              onChange={setLinkFilter}
              options={teamLinkFilterOptions}
            />

            <div
              role="group"
              aria-label="Schedule filter"
              className="inline-flex gap-[4px] rounded-full border border-[#292e38] bg-[#0d0f12] p-[4px]"
            >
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
                  aria-pressed={scheduleFilter === opt.id}
                  onClick={() => setScheduleFilter(opt.id)}
                  className="rounded-full border-0 bg-transparent px-4 py-2 text-[14px] font-[550] text-[#9eabbd] hover:text-[#e4eaf4] aria-pressed:bg-[#20252d] aria-pressed:text-[#f5f6fa]"
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowCompleted((v) => !v)}
              className={`ml-auto min-h-12 rounded-[10px] border px-3.5 text-[13px] font-medium transition-colors ${
                showCompleted
                  ? "border-[#255c44] bg-[#122920] text-[#72e0ad]"
                  : "border-[#303642] bg-[#101216] text-[#d7dfeb] hover:border-[#485264] hover:bg-[#171b22]"
              }`}
            >
              {showCompleted
                ? `Hide done (${completedTasks.length})`
                : `Show done (${completedTasks.length})`}
            </button>
          </div>

          {openTasks.length === 0 && (!showCompleted || completedTasks.length === 0) ? (
            <div className="grid justify-items-center gap-2.5 rounded-xl border border-dashed border-[#2a303a] bg-[#0c0e12] px-6 py-14 text-center">
              <Icon name="square-check" className="size-8 text-[#6e7d92]" />
              <h2 className="text-[16px] font-semibold text-[#edf0f6]">Nothing here yet</h2>
            </div>
          ) : !activeListId && activeView === "upcoming" ? (
            <div className="space-y-3">
              {upcomingGroups.map(([dateKey, groupTasks]) => (
                <TaskGroup
                  key={dateKey}
                  title={dateKey === todayKey ? "Today" : format(parseISO(dateKey), "EEEE, MMM d")}
                  count={groupTasks.length}
                  icon="calendar-days"
                  iconClassName="text-[#4fc3f7]"
                  bgClassName="bg-[#1c2736]"
                  collapsed={collapsedGroups.includes(`date-${dateKey}`)}
                  onToggle={() => toggleGroup(`date-${dateKey}`)}
                >
                  {groupTasks.map((task) => (
                    <PersonalTaskRow
                      key={task.id}
                      task={task}
                      list={listMap.get(task.listId)}
                      selected={selectedTaskId === task.id}
                      hideTodayLabel={dateKey === todayKey}
                      onSelect={() => setSelectedTaskId(task.id)}
                      onToggleComplete={() => store.toggleComplete(task.id)}
                      onToggleImportant={() => store.toggleImportant(task.id)}
                    />
                  ))}
                </TaskGroup>
              ))}
            </div>
          ) : (
            <div className="space-y-3">
              {overdueOpen.length > 0 && (
                <TaskGroup
                  title="Overdue"
                  count={overdueOpen.length}
                  icon="clock"
                  iconClassName="text-[#f38b8b]"
                  bgClassName="bg-[#2c1c21]"
                  collapsed={collapsedGroups.includes("overdue")}
                  onToggle={() => toggleGroup("overdue")}
                  action={
                    <button
                      type="button"
                      onClick={() => {
                        const moved = store.moveUnfinishedToToday();
                        if (moved > 0) notify(`Moved ${moved} overdue tasks to Today.`);
                      }}
                      className="rounded-full border border-[#6e3a43] bg-[#361a20] px-3 py-1 text-[12px] font-medium text-[#ffd3d7] transition-colors hover:bg-[#49232b]"
                    >
                      Move to Today
                    </button>
                  }
                >
                  {overdueOpen.map((task) => (
                    <PersonalTaskRow
                      key={task.id}
                      task={task}
                      list={listMap.get(task.listId)}
                      selected={selectedTaskId === task.id}
                      hideTodayLabel={inTodayView}
                      onSelect={() => setSelectedTaskId(task.id)}
                      onToggleComplete={() => store.toggleComplete(task.id)}
                      onToggleImportant={() => store.toggleImportant(task.id)}
                      onQuickScheduleToday={() => {
                        store.scheduleTask(task.id, todayKey, null);
                        notify(`Moved "${task.title}" to Today`);
                      }}
                    />
                  ))}
                </TaskGroup>
              )}

              {nonOverdueOpen.length > 0 && (
                <TaskGroup
                  title={activeList ? activeList.name : "Active"}
                  count={nonOverdueOpen.length}
                  icon="circle-dot"
                  iconClassName="text-[#4c7aff]"
                  bgClassName="bg-[#1c2736]"
                  collapsed={collapsedGroups.includes("active")}
                  onToggle={() => toggleGroup("active")}
                >
                  {nonOverdueOpen.map((task) => (
                    <PersonalTaskRow
                      key={task.id}
                      task={task}
                      list={listMap.get(task.listId)}
                      selected={selectedTaskId === task.id}
                      hideTodayLabel={inTodayView}
                      onSelect={() => setSelectedTaskId(task.id)}
                      onToggleComplete={() => store.toggleComplete(task.id)}
                      onToggleImportant={() => store.toggleImportant(task.id)}
                    />
                  ))}
                </TaskGroup>
              )}
            </div>
          )}

          {showCompleted && completedTasks.length > 0 && (
            <TaskGroup
              title="Completed"
              count={completedTasks.length}
              icon="circle-check"
              iconClassName="text-[#44ce91]"
              bgClassName="bg-[#23302a]"
              collapsed={collapsedGroups.includes("completed")}
              onToggle={() => toggleGroup("completed")}
            >
              {completedTasks.map((task) => (
                <PersonalTaskRow
                  key={task.id}
                  task={task}
                  list={listMap.get(task.listId)}
                  selected={selectedTaskId === task.id}
                  hideTodayLabel={inTodayView}
                  onSelect={() => setSelectedTaskId(task.id)}
                  onToggleComplete={() => store.toggleComplete(task.id)}
                  onToggleImportant={() => store.toggleImportant(task.id)}
                />
              ))}
            </TaskGroup>
          )}

          {assignedSharedIssues.length > 0 && inTodayView && (
            <section className="pt-2">
              <div className="mb-1 flex items-center justify-between rounded-[8px] bg-[#27292c] px-[12px] py-[8px]">
                <div className="flex items-center gap-[10px]">
                  <Icon name="circle-user-round" className="text-[17px] text-[#8ba7ff]" />
                  <strong>Assigned team issues</strong>
                  <span className="text-[13px] font-medium text-[#9ba9bc]">
                    {assignedSharedIssues.length}
                  </span>
                </div>
                <Link
                  to="/issues"
                  className="text-[13px] font-medium text-[#8ba7ff] hover:text-[#bfd0ff]"
                >
                  Open My issues →
                </Link>
              </div>
              <div>
                {assignedSharedIssues.slice(0, 5).map((issue) => {
                  const alreadyLinked = linkedIssueKeys.has(issue.key);
                  return (
                    <div
                      key={issue.id}
                      className="flex min-h-[45px] items-center justify-between gap-3 rounded-[10px] px-[12px] py-[6px] transition-[background-color] duration-160 hover:bg-[#18191a]"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="w-[72px] shrink-0 text-[14px] text-[#aebed4]">
                          {issue.key}
                        </span>
                        <span className="truncate text-[15px] text-[#eef0f5]">{issue.title}</span>
                      </div>
                      {alreadyLinked ? (
                        <span className="shrink-0 text-[13px] font-medium text-[#44ce91]">
                          Linked
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleAddLinkedIssueTask(issue)}
                          className="shrink-0 rounded-full border border-[#2d3d64] bg-[#131d35] px-3 py-1 text-[13px] font-medium text-[#9cb8ff] hover:bg-[#1b294a]"
                        >
                          + Add to today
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
    </div>
  );
}
