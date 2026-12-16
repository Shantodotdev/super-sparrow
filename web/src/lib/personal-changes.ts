import type { PersonalList, PersonalTask, PersonalWorkspace } from "./personal-types";

/** One atomic edit of the tracker: records to create or replace, and record IDs to delete. */
export type PersonalChanges = {
  putLists: PersonalList[];
  putTasks: PersonalTask[];
  deleteTasks: string[];
  deleteLists: string[];
};

export const noChanges: PersonalChanges = {
  putLists: [],
  putTasks: [],
  deleteTasks: [],
  deleteLists: [],
};

export function hasChanges(changes: PersonalChanges): boolean {
  return Object.values(changes).some((items) => items.length > 0);
}

/** Applies changes the way the server does: puts first, then deletions. */
export function applyChanges(
  workspace: PersonalWorkspace,
  changes: PersonalChanges,
): PersonalWorkspace {
  const lists = new Map(workspace.lists.map((list) => [list.id, list]));
  for (const list of changes.putLists) lists.set(list.id, list);

  const tasks = new Map(workspace.tasks.map((task) => [task.id, task]));
  const added = changes.putTasks.filter((task) => !tasks.has(task.id));
  for (const task of changes.putTasks) tasks.set(task.id, task);
  for (const id of changes.deleteTasks) tasks.delete(id);

  for (const id of changes.deleteLists) lists.delete(id);
  const removed = new Set(changes.deleteLists);

  const next = [...tasks.values()].map((task) =>
    removed.has(task.listId) ? { ...task, listId: "inbox" } : task,
  );
  // The server lists tasks newest first, so a new or restored task takes its place by creation time.
  if (added.length) next.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return { lists: [...lists.values()], tasks: next };
}

/** The changes that undo `changes` when they are applied to the result of applying them. */
export function invertChanges(
  before: PersonalWorkspace,
  changes: PersonalChanges,
): PersonalChanges {
  const lists = new Map(before.lists.map((list) => [list.id, list]));
  const tasks = new Map(before.tasks.map((task) => [task.id, task]));
  const inverse: PersonalChanges = {
    putLists: [],
    putTasks: [],
    deleteTasks: [],
    deleteLists: [],
  };
  const restored = new Map<string, PersonalTask>();

  for (const list of changes.putLists) {
    const previous = lists.get(list.id);
    if (previous) inverse.putLists.push(previous);
    else inverse.deleteLists.push(list.id);
  }
  for (const task of changes.putTasks) {
    const previous = tasks.get(task.id);
    if (previous) restored.set(task.id, previous);
    else inverse.deleteTasks.push(task.id);
  }
  for (const id of changes.deleteTasks) {
    const previous = tasks.get(id);
    if (previous) restored.set(id, previous);
  }
  for (const id of changes.deleteLists) {
    const previous = lists.get(id);
    if (!previous) continue;
    inverse.putLists.push(previous);
    for (const task of before.tasks) if (task.listId === id) restored.set(task.id, task);
  }

  inverse.putTasks = [...restored.values()];
  return inverse;
}

function mergeRecords<T extends { id: string }>(
  puts: T[],
  deletes: string[],
  nextPuts: T[],
  nextDeletes: string[],
): [T[], string[]] {
  const merged = new Map(puts.map((item) => [item.id, item]));
  const removed = new Set(deletes);
  for (const item of nextPuts) {
    merged.set(item.id, item);
    removed.delete(item.id);
  }
  for (const id of nextDeletes) {
    merged.delete(id);
    removed.add(id);
  }
  return [[...merged.values()], [...removed]];
}

/** Combines edits waiting to be sent, so only each record's latest state goes to the server. */
export function mergeChanges(first: PersonalChanges, next: PersonalChanges): PersonalChanges {
  const [putTasks, deleteTasks] = mergeRecords(
    first.putTasks,
    first.deleteTasks,
    next.putTasks,
    next.deleteTasks,
  );
  const [putLists, deleteLists] = mergeRecords(
    first.putLists,
    first.deleteLists,
    next.putLists,
    next.deleteLists,
  );
  return { putLists, putTasks, deleteTasks, deleteLists };
}
