import { describe, expect, test } from "bun:test";
import { applyChanges, invertChanges, mergeChanges, noChanges } from "./personal-changes";
import type { PersonalTask, PersonalWorkspace } from "./personal-types";

function task(id: string, patch: Partial<PersonalTask> = {}): PersonalTask {
  return {
    id,
    title: id,
    notes: "",
    completed: false,
    completedAt: null,
    important: false,
    priority: "",
    listId: "inbox",
    dueDate: null,
    scheduledDate: null,
    scheduledStartMinutes: null,
    estimatedMinutes: 30,
    subtasks: [],
    createdAt: "2026-12-16T09:00:00.000Z",
    updatedAt: "2026-12-16T09:00:00.000Z",
    ...patch,
  };
}

const workspace: PersonalWorkspace = {
  lists: [{ id: "work", name: "Work", color: "#5379ff" }],
  tasks: [
    task("new", { createdAt: "2026-12-16T11:00:00.000Z", listId: "work" }),
    task("old", { createdAt: "2026-12-16T10:00:00.000Z" }),
  ],
};

describe("personal changes", () => {
  test("undoing an edit, an addition, and a deletion restores the tracker", () => {
    const changes = {
      ...noChanges,
      putTasks: [task("added", { createdAt: "2026-12-16T12:00:00.000Z" }), task("old")],
      deleteTasks: ["new"],
    };
    const after = applyChanges(workspace, changes);
    expect(after.tasks.map((item) => item.id)).toEqual(["added", "old"]);
    expect(applyChanges(after, invertChanges(workspace, changes))).toEqual(workspace);
  });

  test("deleting a list moves its tasks to the inbox, and undo moves them back", () => {
    const changes = { ...noChanges, deleteLists: ["work"] };
    const after = applyChanges(workspace, changes);
    expect(after.tasks[0]!.listId).toBe("inbox");
    expect(applyChanges(after, invertChanges(workspace, changes))).toEqual(workspace);
  });

  test("merging keeps only each record's latest state", () => {
    const typed = mergeChanges(
      { ...noChanges, putTasks: [task("a", { title: "B" })] },
      { ...noChanges, putTasks: [task("a", { title: "Bu" })] },
    );
    expect(typed.putTasks.map((item) => item.title)).toEqual(["Bu"]);

    const deleted = mergeChanges(typed, { ...noChanges, deleteTasks: ["a"] });
    expect(deleted.putTasks).toEqual([]);
    expect(deleted.deleteTasks).toEqual(["a"]);

    const restored = mergeChanges(deleted, { ...noChanges, putTasks: [task("a")] });
    expect(restored.deleteTasks).toEqual([]);
    expect(restored.putTasks).toHaveLength(1);
  });
});
