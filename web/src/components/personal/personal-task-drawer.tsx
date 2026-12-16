import { useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  issuePriorities,
  issuePriorityColor,
  issuePriorityIcon,
  issuePriorityLabel,
} from "../../lib/issue-status";
import { recurrenceLabel } from "../../lib/personal-planner";
import type {
  LinkedSharedRef,
  PersonalList,
  PersonalPriority,
  PersonalTask,
  RecurrenceRule,
} from "../../lib/personal-types";
import type { Issue } from "../../lib/types";
import { Icon } from "../icon";
import { Input, Textarea } from "../input";
import { Modal } from "../modal";
import { Select } from "../select";

type PersonalTaskDrawerProps = {
  task: PersonalTask | null;
  lists: PersonalList[];
  sharedIssues: Issue[];
  projectSlugById: Map<string, string>;
  onClose: () => void;
  onUpdate: (
    id: string,
    patch: Partial<Omit<PersonalTask, "id" | "createdAt">>,
    label?: string,
  ) => void;
  onDelete: (id: string) => void;
  onAddSubtask: (taskId: string, title: string) => void;
  onToggleSubtask: (taskId: string, subtaskId: string) => void;
  onDeleteSubtask: (taskId: string, subtaskId: string) => void;
  onConvertToTeamIssue: (task: PersonalTask) => void;
};

const recurrenceOptions = Object.entries(recurrenceLabel).map(([value, label]) => ({
  value,
  label,
}));

const priorityOptions = (["", ...issuePriorities] as PersonalPriority[]).map((level) => ({
  value: level,
  label: issuePriorityLabel[level],
  icon: issuePriorityIcon[level],
  iconClassName: issuePriorityColor[level],
  labelClassName: level ? issuePriorityColor[level] : undefined,
}));

/** Slide-over detail drawer matching SubissueDrawer's portal and Modal slide animation. */
export function PersonalTaskDrawer({
  task,
  lists,
  sharedIssues,
  projectSlugById,
  onClose,
  onUpdate,
  onDelete,
  onAddSubtask,
  onToggleSubtask,
  onDeleteSubtask,
  onConvertToTeamIssue,
}: PersonalTaskDrawerProps) {
  const [subtaskTitle, setSubtaskTitle] = useState("");
  const [tagInput, setTagInput] = useState("");
  const lastTaskRef = useRef<PersonalTask | null>(task);
  if (task) lastTaskRef.current = task;
  const activeTask = task ?? lastTaskRef.current;

  const listOptions = useMemo(
    () => [
      { value: "inbox", label: "Inbox", icon: "inbox" as const, iconClassName: "text-[#8ba7ff]" },
      ...lists.map((list) => ({
        value: list.id,
        label: list.name,
        leading: (
          <span
            aria-hidden="true"
            className="size-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: list.color }}
          />
        ),
      })),
    ],
    [lists],
  );

  const issueOptions = useMemo(
    () => [
      { value: "", label: "None" },
      ...sharedIssues.slice(0, 50).map((issue) => ({
        value: issue.key,
        label: `${issue.key} · ${issue.title}`,
      })),
    ],
    [sharedIssues],
  );

  const close = () => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    onClose();
  };

  if (typeof document === "undefined") return null;

  const handleAddSubtask = (event: FormEvent) => {
    event.preventDefault();
    if (!activeTask || !subtaskTitle.trim()) return;
    onAddSubtask(activeTask.id, subtaskTitle);
    setSubtaskTitle("");
  };

  const handleAddTag = (event: FormEvent) => {
    event.preventDefault();
    if (!activeTask) return;
    const cleaned = tagInput.trim().toLowerCase().replace(/^#/, "");
    if (!cleaned || activeTask.tags.includes(cleaned)) {
      setTagInput("");
      return;
    }
    onUpdate(activeTask.id, { tags: [...activeTask.tags, cleaned] }, "Added tag");
    setTagInput("");
  };

  const handleLinkIssue = (issueKey: string) => {
    if (!activeTask) return;
    if (!issueKey) {
      onUpdate(activeTask.id, { linkedRef: null }, "Unlinked shared issue");
      return;
    }
    const found = sharedIssues.find((item) => item.key === issueKey);
    if (!found) return;
    const ref: LinkedSharedRef = {
      kind: "issue",
      key: found.key,
      title: found.title,
      projectSlug: projectSlugById.get(found.project_id),
      status: found.status,
    };
    onUpdate(activeTask.id, { linkedRef: ref }, `Linked to ${found.key}`);
  };

  return createPortal(
    <Modal
      variant="drawer"
      open={!!task}
      onClose={close}
      label={activeTask ? activeTask.title : "Personal task details"}
      className="flex h-dvh w-[min(100%,480px)] min-w-0 flex-col border-l border-[#303641] bg-[#101216] shadow-[-20px_0_60px_#0006]"
    >
      {activeTask && (
        <>
          <div className="flex items-center justify-between border-b border-[#1f242d] px-5 py-4">
            <div className="flex items-center gap-2">
              <strong className="text-[15px] text-[#edf0f6]">Task details</strong>
              {activeTask.someday && (
                <span className="rounded-full border border-[#303642] bg-[#181c24] px-2.5 py-0.5 text-[13px] text-[#9ba9be]">
                  Someday
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  onUpdate(
                    activeTask.id,
                    { important: !activeTask.important },
                    "Updated importance",
                  )
                }
                aria-label={activeTask.important ? "Unstar task" : "Star task"}
                className={`grid size-8 place-items-center rounded-lg border-0 bg-transparent hover:bg-[#1c212b] ${
                  activeTask.important ? "text-[#f2c464]" : "text-[#8290a5]"
                }`}
              >
                <Icon
                  name="star"
                  className={`size-4 ${activeTask.important ? "fill-[#f2c464]" : ""}`}
                />
              </button>
              <button
                type="button"
                onClick={close}
                aria-label="Close task details"
                className="grid size-8 place-items-center rounded-lg border-0 bg-transparent text-[#8290a5] hover:bg-[#1c212b] hover:text-[#edf0f6]"
              >
                <Icon name="x" className="size-4" />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
            <div className="space-y-3">
              <Input
                type="text"
                aria-label="Task title"
                value={activeTask.title}
                onChange={(event) =>
                  onUpdate(activeTask.id, { title: event.target.value }, "Renamed task")
                }
                className="h-auto rounded-[10px] border-transparent bg-transparent px-2 py-1.5 text-[18px] font-semibold text-[#edf0f6] hover:border-[#242a35] focus:bg-[#11151d]"
              />
              <Textarea
                aria-label="Task notes"
                rows={3}
                value={activeTask.notes}
                placeholder="Add notes…"
                onChange={(event) =>
                  onUpdate(activeTask.id, { notes: event.target.value }, "Updated notes")
                }
                className="text-[14px] leading-relaxed placeholder:text-[#667489]"
              />
            </div>

            <section className="grid grid-cols-2 gap-3 rounded-xl border border-[#212630] bg-[#12151b] p-4">
              <div className="grid gap-1.5">
                <span className="text-[13px] font-medium text-[#8290a5]">Due date</span>
                <Input
                  type="date"
                  aria-label="Due date"
                  value={activeTask.dueDate ?? ""}
                  onChange={(event) =>
                    onUpdate(
                      activeTask.id,
                      { dueDate: event.target.value || null },
                      "Updated due date",
                    )
                  }
                  className="rounded-[10px]"
                />
              </div>
              <div className="grid gap-1.5">
                <span className="text-[13px] font-medium text-[#8290a5]">Reminder</span>
                <Input
                  type="time"
                  aria-label="Reminder time"
                  value={activeTask.reminderTime ?? ""}
                  onChange={(event) =>
                    onUpdate(
                      activeTask.id,
                      { reminderTime: event.target.value || null },
                      "Updated reminder",
                    )
                  }
                  className="rounded-[10px]"
                />
              </div>
              <div className="grid gap-1.5">
                <span className="text-[13px] font-medium text-[#8290a5]">Repeat</span>
                <Select
                  label="Recurrence"
                  value={activeTask.recurrence}
                  onChange={(value) =>
                    onUpdate(
                      activeTask.id,
                      { recurrence: value as RecurrenceRule },
                      "Updated recurrence",
                    )
                  }
                  options={recurrenceOptions}
                />
              </div>
              <div className="grid gap-1.5">
                <span className="text-[13px] font-medium text-[#8290a5]">Priority</span>
                <Select
                  label="Priority"
                  value={activeTask.priority}
                  onChange={(value) =>
                    onUpdate(
                      activeTask.id,
                      { priority: value as PersonalPriority },
                      "Updated priority",
                    )
                  }
                  options={priorityOptions}
                />
              </div>
              <div className="grid gap-1.5">
                <span className="text-[13px] font-medium text-[#8290a5]">List</span>
                <Select
                  label="List"
                  value={activeTask.listId}
                  onChange={(value) => onUpdate(activeTask.id, { listId: value }, "Moved to list")}
                  options={listOptions}
                />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() =>
                    onUpdate(
                      activeTask.id,
                      {
                        someday: !activeTask.someday,
                        scheduledDate: !activeTask.someday ? null : activeTask.scheduledDate,
                        scheduledStartMinutes: !activeTask.someday
                          ? null
                          : activeTask.scheduledStartMinutes,
                      },
                      activeTask.someday ? "Moved out of Someday" : "Moved to Someday",
                    )
                  }
                  className={`h-12 w-full rounded-[10px] border text-[14px] font-medium transition-colors ${
                    activeTask.someday
                      ? "border-[#4b609c] bg-[#16213c] text-[#a7c0ff]"
                      : "border-[#303642] bg-[#101216] text-[#d7dfeb] hover:border-[#485264] hover:bg-[#171b22]"
                  }`}
                >
                  {activeTask.someday ? "In Someday" : "Move to Someday"}
                </button>
              </div>
            </section>

            <section className="rounded-xl border border-[#212630] bg-[#12151b] p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <h3 className="m-0 text-[13px] font-semibold text-[#94a3b8]">
                  Subtasks ({activeTask.subtasks.filter((s) => s.done).length}/
                  {activeTask.subtasks.length})
                </h3>
              </div>
              <div className="space-y-1.5">
                {activeTask.subtasks.map((sub) => (
                  <div
                    key={sub.id}
                    className="flex items-center gap-2.5 rounded-lg border border-[#1d222c] bg-[#0c0e13] px-3 py-2"
                  >
                    <button
                      type="button"
                      onClick={() => onToggleSubtask(activeTask.id, sub.id)}
                      aria-label={`Toggle subtask "${sub.title}"`}
                      className={`grid size-4 shrink-0 place-items-center rounded border ${
                        sub.done
                          ? "border-[#44ce91] bg-[#44ce91] text-[#081510]"
                          : "border-[#4b5568] bg-transparent text-transparent"
                      }`}
                    >
                      <Icon name="check" className="size-2.5 stroke-3" />
                    </button>
                    <span
                      className={`min-w-0 flex-1 text-[14px] ${
                        sub.done ? "text-[#6f7c90] line-through" : "text-[#dce3ef]"
                      }`}
                    >
                      {sub.title}
                    </span>
                    <button
                      type="button"
                      onClick={() => onDeleteSubtask(activeTask.id, sub.id)}
                      aria-label={`Delete subtask "${sub.title}"`}
                      className="border-0 bg-transparent p-0.5 text-[#6d7b90] hover:text-[#f38b8b]"
                    >
                      <Icon name="x" className="size-4" />
                    </button>
                  </div>
                ))}
              </div>
              <form onSubmit={handleAddSubtask} className="mt-2.5 flex gap-2">
                <Input
                  type="text"
                  value={subtaskTitle}
                  onChange={(event) => setSubtaskTitle(event.target.value)}
                  placeholder="Add a subtask…"
                  aria-label="New subtask"
                  className="h-10 flex-1 rounded-[10px]"
                />
                <button
                  type="submit"
                  disabled={!subtaskTitle.trim()}
                  className="h-10 rounded-[10px] border border-[#303642] bg-[#14171c] px-4 text-[14px] font-medium text-[#dbe3f0] hover:bg-[#202631] disabled:opacity-40"
                >
                  Add
                </button>
              </form>
            </section>

            <section className="rounded-xl border border-[#212630] bg-[#12151b] p-4">
              <h3 className="m-0 mb-2.5 text-[13px] font-semibold text-[#94a3b8]">Tags</h3>
              <div className="mb-2.5 flex flex-wrap gap-1.5">
                {activeTask.tags.length === 0 && (
                  <span className="text-[13px] text-[#6d7b90]">No tags</span>
                )}
                {activeTask.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-full border border-[#362c4f] bg-[#191429] px-2.5 py-0.5 text-[13px] text-[#c4a6ff]"
                  >
                    #{tag}
                    <button
                      type="button"
                      aria-label={`Remove tag ${tag}`}
                      onClick={() =>
                        onUpdate(
                          activeTask.id,
                          { tags: activeTask.tags.filter((item) => item !== tag) },
                          "Removed tag",
                        )
                      }
                      className="border-0 bg-transparent p-0 text-[#9c84d4] hover:text-white"
                    >
                      <Icon name="x" className="size-3.5" />
                    </button>
                  </span>
                ))}
              </div>
              <form onSubmit={handleAddTag} className="flex gap-2">
                <Input
                  type="text"
                  value={tagInput}
                  onChange={(event) => setTagInput(event.target.value)}
                  placeholder="Add tag…"
                  aria-label="New tag"
                  className="h-10 flex-1 rounded-[10px]"
                />
                <button
                  type="submit"
                  disabled={!tagInput.trim()}
                  className="h-10 rounded-[10px] border border-[#303642] bg-[#14171c] px-4 text-[14px] font-medium text-[#dbe3f0] hover:bg-[#202631] disabled:opacity-40"
                >
                  Add
                </button>
              </form>
            </section>

            <section className="rounded-xl border border-[#212630] bg-[#12151b] p-4">
              <h3 className="m-0 mb-2.5 text-[13px] font-semibold text-[#94a3b8]">
                Linked shared issue
              </h3>
              <Select
                label="Linked shared issue"
                value={activeTask.linkedRef?.key ?? ""}
                onChange={handleLinkIssue}
                options={issueOptions}
              />
            </section>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-[#1f242d] px-5 py-3.5">
            <button
              type="button"
              onClick={() => onConvertToTeamIssue(activeTask)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#303641] bg-[#14171c] px-3.5 py-2 text-[13px] font-medium text-[#d5deec] transition-colors hover:bg-[#1f242e]"
            >
              <Icon name="external-link" className="size-4 text-[#8ba7ff]" />
              Convert to team issue
            </button>
            <button
              type="button"
              onClick={() => {
                onDelete(activeTask.id);
                close();
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#5f2b34] bg-[#2a1418] px-3.5 py-2 text-[13px] font-medium text-[#f59da5] transition-colors hover:bg-[#3d1c22]"
            >
              <Icon name="trash-2" className="size-4" />
              Delete
            </button>
          </div>
        </>
      )}
    </Modal>,
    document.body,
  );
}
