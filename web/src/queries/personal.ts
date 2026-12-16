import { apiGet, apiWrite } from "../lib/api";
import type { PersonalChanges } from "../lib/personal-changes";
import type { PersonalTask, PersonalWorkspace } from "../lib/personal-types";

type ApiTask = {
  id: string;
  title: string;
  notes: string;
  completed_at: string | null;
  important: boolean;
  priority: PersonalTask["priority"];
  list_id: string;
  due_date: string;
  scheduled_date: string;
  scheduled_start_minutes: number | null;
  estimated_minutes: number;
  subtasks: PersonalTask["subtasks"];
  created_at: string;
  updated_at: string;
};

function fromApiTask(task: ApiTask): PersonalTask {
  return {
    id: task.id,
    title: task.title,
    notes: task.notes,
    completed: task.completed_at !== null,
    completedAt: task.completed_at,
    important: task.important,
    priority: task.priority,
    listId: task.list_id,
    dueDate: task.due_date || null,
    scheduledDate: task.scheduled_date || null,
    scheduledStartMinutes: task.scheduled_start_minutes,
    estimatedMinutes: task.estimated_minutes,
    subtasks: task.subtasks,
    createdAt: task.created_at,
    updatedAt: task.updated_at,
  };
}

function toApiTask(task: PersonalTask): ApiTask {
  return {
    id: task.id,
    title: task.title,
    notes: task.notes,
    completed_at: task.completedAt,
    important: task.important,
    priority: task.priority,
    list_id: task.listId,
    due_date: task.dueDate ?? "",
    scheduled_date: task.scheduledDate ?? "",
    scheduled_start_minutes: task.scheduledStartMinutes,
    estimated_minutes: task.estimatedMinutes,
    subtasks: task.subtasks,
    created_at: task.createdAt,
    updated_at: task.updatedAt,
  };
}

/** Loads the signed-in person's tracker; the server derives that person from the session. */
export async function fetchPersonalWorkspace(): Promise<PersonalWorkspace> {
  const workspace = await apiGet<{ lists: PersonalWorkspace["lists"]; tasks: ApiTask[] }>(
    "/api/me/personal",
  );
  return { lists: workspace.lists, tasks: workspace.tasks.map(fromApiTask) };
}

/** Saves one atomic edit. `keepalive` lets the request finish while the page is closing. */
export function sendPersonalChanges(changes: PersonalChanges, keepalive = false): Promise<void> {
  const body = {
    put_lists: changes.putLists,
    put_tasks: changes.putTasks.map(toApiTask),
    delete_tasks: changes.deleteTasks,
    delete_lists: changes.deleteLists,
  };
  const send = ((input, init) => fetch(input, { ...init, keepalive })) as typeof fetch;
  return apiWrite<void>("/api/me/personal/changes", "POST", body, send);
}
