import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { CalendarGrid } from "../components/personal/calendar-grid";
import { PersonalTaskDrawer } from "../components/personal/personal-task-drawer";
import { useToast } from "../components/toast";
import { usePersonalStore } from "../lib/personal-store";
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

/** Dedicated Calendar view for drag-and-drop time blocking. */
function PersonalCalendarPage() {
  const { notify } = useToast();
  const { data: projects = [] } = useQuery(projectsQuery);
  const { data: sharedIssues = [] } = useQuery(issuesQuery);
  const store = usePersonalStore();

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const projectSlugById = useMemo(
    () => new Map(projects.map((project) => [project.id, project.slug])),
    [projects],
  );

  const selectedTask = store.tasks.find((task) => task.id === selectedTaskId) ?? null;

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
          notify("Removed time block");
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
    </>
  );
}
