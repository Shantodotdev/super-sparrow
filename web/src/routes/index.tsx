import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { CompletionChart } from "../components/home/completion-chart";
import { HomeIssueList } from "../components/home/home-issue-list";
import { Icon } from "../components/icon";
import { PageHeader } from "../components/page-header";
import { usePersonalTaskContextMenu } from "../components/personal/personal-task-context-menu";
import { PersonalTaskDrawer } from "../components/personal/personal-task-drawer";
import { PersonalTaskRow } from "../components/personal/personal-task-row";
import { Bone, RowsSkeleton } from "../components/skeleton";
import { useToast } from "../components/toast";
import { completionsByDay, sortOpenIssues } from "../lib/home-stats";
import {
  isActiveIssueStatus,
  issueStatusLabel,
  issueStatuses,
  statusIcon,
  statusIconColor,
} from "../lib/issue-status";
import { toDateKey } from "../lib/personal-parse";
import { isTaskOverdue, matchesPersonalView } from "../lib/personal-planner";
import { usePersonalStore } from "../lib/personal-store";
import { issuesQuery } from "../queries/issues";
import { loadQuery } from "../queries/options";
import { actorsQuery, meQuery } from "../queries/project";

export const Route = createFileRoute("/")({
  staticData: { section: "home" },
  loader: async ({ context }) => {
    await Promise.all([
      loadQuery(context.queryClient, issuesQuery),
      loadQuery(context.queryClient, actorsQuery),
      loadQuery(context.queryClient, meQuery),
    ]);
  },
  component: HomePage,
});

const chartDays = 14;

function Panel({
  title,
  action,
  className = "",
  children,
}: {
  title: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={`flex min-h-0 min-w-0 flex-col rounded-2xl border border-[#212630] bg-[#101318] p-5 ${className}`}
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-[17px] font-semibold text-[#edf0f6]">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The signed-in person's dashboard: their numbers, recent progress and what to work on next. */
function HomePage() {
  const { data: issues } = useSuspenseQuery(issuesQuery);
  const { data: me } = useSuspenseQuery(meQuery);
  const store = usePersonalStore();
  const { notify } = useToast();
  const taskMenu = usePersonalTaskContextMenu();
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const now = new Date();
  const todayKey = toDateKey(now);
  const listMap = new Map(store.lists.map((list) => [list.id, list]));
  const selectedTask = store.tasks.find((task) => task.id === selectedTaskId) ?? null;

  const assigned = issues.filter((issue) => issue.assignee_actor_id === me.id);
  const openIssues = sortOpenIssues(assigned.filter((issue) => isActiveIssueStatus(issue.status)));
  const todayTasks = store.tasks
    .filter((task) => !task.completed && matchesPersonalView(task, "today", now))
    .sort((a, b) => Number(isTaskOverdue(b, todayKey)) - Number(isTaskOverdue(a, todayKey)));

  const days = completionsByDay(assigned, store.tasks, now, chartDays);
  const thisWeek = days.slice(-7).reduce((total, day) => total + day.issues + day.tasks, 0);

  const personalValue = (value: number) => {
    if (store.loading) return <Bone className="h-7 w-14" />;
    return store.error ? "–" : value;
  };
  const tiles = [
    { label: "Open issues", value: openIssues.length },
    {
      label: "Open findings",
      value: openIssues.reduce((total, issue) => total + issue.unresolved_findings, 0),
    },
    { label: "Tasks for today", value: personalValue(todayTasks.length) },
    { label: "Completed in 7 days", value: personalValue(thisWeek) },
  ];

  const viewAll = (
    <Link to="/personal" className="text-[13px] text-[#719bff] no-underline hover:text-[#d2e0ff]">
      View all
    </Link>
  );

  return (
    <div className="workspace-pane flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageHeader title="Home" />

      <div className="flex min-h-0 flex-1 flex-col gap-4 px-[26px] pt-5 pb-5 max-[700px]:px-4">
        <div className="grid shrink-0 grid-cols-4 gap-4 max-[1000px]:grid-cols-2">
          {tiles.map((tile) => (
            <div
              key={tile.label}
              className="rounded-2xl border border-[#212630] bg-[#101318] px-5 py-4"
            >
              <div className="text-[15px] font-medium text-[#9ba9bc]">{tile.label}</div>
              <div className="mt-2 text-[32px] leading-none font-semibold text-[#f1f4fa]">
                {tile.value}
              </div>
            </div>
          ))}
        </div>

        <div className="grid shrink-0 grid-cols-3 gap-4 max-[1100px]:grid-cols-1">
          <Panel
            title="Completed in the last two weeks"
            className="col-span-2 max-[1100px]:col-span-1"
          >
            <CompletionChart days={days} />
          </Panel>

          <Panel title="Your open issues by status">
            <div className="grid gap-4">
              {issueStatuses.filter(isActiveIssueStatus).map((status) => {
                const count = openIssues.filter((issue) => issue.status === status).length;
                const share = openIssues.length ? (count / openIssues.length) * 100 : 0;

                return (
                  <div key={status}>
                    <div className="flex items-center gap-2.5 text-[16px] text-[#c5cfdd]">
                      <Icon name={statusIcon[status]} className={statusIconColor[status]} />
                      <span className="flex-1">{issueStatusLabel[status]}</span>
                      <span className="text-[18px] font-semibold text-[#edf0f6] tabular-nums">
                        {count}
                      </span>
                    </div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#1e232c]">
                      <div
                        className="h-full rounded-full bg-[#3987e5]"
                        style={{ width: `${share}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>
        </div>

        <div className="grid min-h-[240px] flex-1 grid-cols-2 grid-rows-[minmax(0,1fr)] gap-4 max-[1100px]:flex-none max-[1100px]:grid-cols-1 max-[1100px]:grid-rows-none">
          <Panel title="Today's tasks" action={viewAll}>
            {store.loading ? (
              <RowsSkeleton label="Loading your tasks" />
            ) : store.error ? (
              <div role="alert" className="text-[13px] text-[#f38b8b]">
                <p>{store.error.message}</p>
                <button type="button" onClick={store.reload}>
                  Try again
                </button>
              </div>
            ) : todayTasks.length ? (
              <div className="-mx-3 min-h-0 flex-1 overflow-y-auto max-[1100px]:max-h-120">
                {todayTasks.map((task) => (
                  <PersonalTaskRow
                    key={task.id}
                    task={task}
                    list={listMap.get(task.listId)}
                    selected={selectedTaskId === task.id}
                    hideTodayLabel
                    onSelect={() => setSelectedTaskId(task.id)}
                    onContextMenu={taskMenu.open(task)}
                    onToggleComplete={() => store.toggleComplete(task.id)}
                    onToggleImportant={() => store.toggleImportant(task.id)}
                  />
                ))}
              </div>
            ) : (
              <p className="py-6 text-center text-[13px] text-[#7c8ba0]">Nothing due today.</p>
            )}
          </Panel>

          <Panel title="Your issues">
            {openIssues.length ? (
              <div className="-mx-3 min-h-0 flex-1 overflow-y-auto max-[1100px]:max-h-120">
                <HomeIssueList issues={openIssues} />
              </div>
            ) : (
              <p className="py-6 text-center text-[13px] text-[#7c8ba0]">
                No issues assigned to you.
              </p>
            )}
          </Panel>
        </div>
      </div>

      {taskMenu.menu}
      <PersonalTaskDrawer
        task={selectedTask}
        lists={store.lists}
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
