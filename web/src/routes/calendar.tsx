import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { CalendarGrid } from "../components/personal/calendar-grid";
import { DailyPlannerModal } from "../components/personal/daily-planner-modal";
import { PersonalTaskDrawer } from "../components/personal/personal-task-drawer";
import { useToast } from "../components/toast";
import { toDateKey } from "../lib/personal-parse";
import { usePersonalStore } from "../lib/personal-store";
import type { Issue } from "../lib/types";
import { issuesQuery } from "../queries/issues";
import { loadQuery } from "../queries/options";
import { meQuery, projectsQuery } from "../queries/project";

export const Route = createFileRoute("/calendar")({
  staticData: { section: "calendar" },
  loader: async ({ context }) => {
    await Promise.all([
      loadQuery(context.queryClient, meQuery),
      loadQuery(context.queryClient, projectsQuery),
    ]);
    void context.queryClient.prefetchQuery(issuesQuery);
  },
  component: PersonalCalendarPage,
});

/** Dedicated private Calendar view for drag-and-drop time blocking and daily planning. */
function PersonalCalendarPage() {
  const { notify } = useToast();
  const { data: me } = useQuery(meQuery);
  const { data: projects = [] } = useQuery(projectsQuery);
  const { data: sharedIssues = [] } = useQuery(issuesQuery);
  const store = usePersonalStore();

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [plannerDateKey, setPlannerDateKey] = useState<string | null>(null);

  const projectSlugById = useMemo(
    () => new Map(projects.map((project) => [project.id, project.slug])),
    [projects],
  );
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

  const selectedTask = store.tasks.find((task) => task.id === selectedTaskId) ?? null;

  const handleAddLinkedIssueTask = (issue: Issue) => {
    store.addTask({
      title: `Work on ${issue.key}: ${issue.title}`,
      scheduledDate: plannerDateKey ?? toDateKey(new Date()),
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
    notify(`Added private task linked to ${issue.key}`);
  };

  return (
    <>
      <CalendarGrid
        tasks={store.tasks}
        lists={store.lists}
        commitments={store.commitments}
        selectedTaskId={selectedTaskId}
        onSelectTask={setSelectedTaskId}
        onToggleComplete={store.toggleComplete}
        onScheduleTask={(taskId, date, startMinutes, duration) => {
          store.scheduleTask(taskId, date, startMinutes, duration);
        }}
        onUnscheduleTask={(taskId) => {
          store.unscheduleTask(taskId);
          notify("Removed time block (due date preserved)");
        }}
        onQuickCreateAtSlot={(date, startMinutes, title) => {
          const created = store.addTask({
            title,
            scheduledDate: date,
            scheduledStartMinutes: startMinutes,
            estimatedMinutes: 30,
          });
          setSelectedTaskId(created.id);
        }}
        onOpenPlanner={(dateKey) => setPlannerDateKey(dateKey)}
        canUndo={store.canUndo}
        canRedo={store.canRedo}
        onUndo={() => {
          store.undo();
          notify("Undid calendar change");
        }}
        onRedo={store.redo}
      />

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

      <DailyPlannerModal
        open={plannerDateKey !== null}
        onClose={() => setPlannerDateKey(null)}
        dateKey={plannerDateKey ?? toDateKey(new Date())}
        tasks={store.tasks}
        commitments={store.commitments}
        assignedSharedIssues={assignedSharedIssues}
        onApply={(changes) => {
          store.applyPlanProposal(changes);
          notify(`Applied ${changes.length} focus blocks to your calendar.`);
        }}
        onAddLinkedIssueTask={handleAddLinkedIssueTask}
        onMoveUnfinished={() => {
          const count = store.moveUnfinishedToToday();
          if (count > 0) notify(`Moved ${count} unfinished tasks to Today.`);
        }}
      />
    </>
  );
}
