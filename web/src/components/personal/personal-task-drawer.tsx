import { useMemo, useState, type FormEvent } from "react";
import {
  issuePriorities,
  issuePriorityColor,
  issuePriorityIcon,
  issuePriorityLabel,
} from "../../lib/issue-status";
import { formatMinutes } from "../../lib/personal-parse";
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

const durationOptions = [15, 30, 45, 60, 90, 120, 180].map((mins) => ({
  value: String(mins),
  label: mins < 60 ? `${mins}m` : `${mins / 60}h`,
}));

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

function timeStringToMinutes(value: string): number | null {
  if (!value) return null;
  const [hours, minutes] = value.split(":").map(Number);
  if (
    hours === undefined ||
    minutes === undefined ||
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes)
  ) {
    return null;
  }
  return hours * 60 + minutes;
}

/** Slide-over detail drawer reusing shared Select, Input, Textarea, and Modal components. */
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

  if (!task) {
    return (
      <Modal open={false} onClose={onClose} variant="drawer" label="Task details">
        <div />
      </Modal>
    );
  }

  const handleAddSubtask = (event: FormEvent) => {
    event.preventDefault();
    if (!subtaskTitle.trim()) return;
    onAddSubtask(task.id, subtaskTitle);
    setSubtaskTitle("");
  };

  const handleAddTag = (event: FormEvent) => {
    event.preventDefault();
    const cleaned = tagInput.trim().toLowerCase().replace(/^#/, "");
    if (!cleaned || task.tags.includes(cleaned)) {
      setTagInput("");
      return;
    }
    onUpdate(task.id, { tags: [...task.tags, cleaned] }, "Added tag");
    setTagInput("");
  };

  const handleLinkIssue = (issueKey: string) => {
    if (!issueKey) {
      onUpdate(task.id, { linkedRef: null }, "Unlinked shared issue");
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
    onUpdate(task.id, { linkedRef: ref }, `Linked to ${found.key}`);
  };

  return (
    <Modal
      open={!!task}
      onClose={onClose}
      variant="drawer"
      label="Personal task details"
      className="flex h-dvh w-[min(100%,480px)] flex-col border-l border-[#252b36] bg-[#0d1015] shadow-[-16px_0_50px_#000b]"
    >
      <div className="flex items-center justify-between border-b border-[#1f242d] px-5 py-4">
        <div className="flex items-center gap-2">
          <strong className="text-[15px] text-[#edf0f6]">Task details</strong>
          {task.someday && (
            <span className="rounded-full border border-[#303642] bg-[#181c24] px-2.5 py-0.5 text-[13px] text-[#9ba9be]">
              Someday
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onUpdate(task.id, { important: !task.important }, "Updated importance")}
            aria-label={task.important ? "Unstar task" : "Star task"}
            className={`grid size-8 place-items-center rounded-lg border-0 bg-transparent hover:bg-[#1c212b] ${
              task.important ? "text-[#f2c464]" : "text-[#8290a5]"
            }`}
          >
            <Icon name="star" className={`size-4 ${task.important ? "fill-[#f2c464]" : ""}`} />
          </button>
          <button
            type="button"
            onClick={onClose}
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
            value={task.title}
            onChange={(event) => onUpdate(task.id, { title: event.target.value }, "Renamed task")}
            className="h-auto rounded-[10px] border-transparent bg-transparent px-2 py-1.5 text-[18px] font-semibold text-[#edf0f6] hover:border-[#242a35] focus:bg-[#11151d]"
          />
          <Textarea
            aria-label="Task notes"
            rows={3}
            value={task.notes}
            placeholder="Add notes…"
            onChange={(event) => onUpdate(task.id, { notes: event.target.value }, "Updated notes")}
            className="text-[14px] leading-relaxed placeholder:text-[#667489]"
          />
        </div>

        <section className="rounded-xl border border-[#202736] bg-[#10141c] p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#8fb0ff]">
              <Icon name="clock" className="size-4" />
              Scheduled focus block
            </div>
            {task.scheduledDate && (
              <button
                type="button"
                onClick={() =>
                  onUpdate(
                    task.id,
                    { scheduledDate: null, scheduledStartMinutes: null },
                    "Unscheduled task",
                  )
                }
                className="border-0 bg-transparent text-[13px] text-[#8a99af] hover:text-[#f38b8b]"
              >
                Clear
              </button>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div className="grid gap-1.5">
              <span className="text-[13px] text-[#8290a5]">Date</span>
              <Input
                type="date"
                aria-label="Scheduled date"
                value={task.scheduledDate ?? ""}
                onChange={(event) =>
                  onUpdate(
                    task.id,
                    {
                      scheduledDate: event.target.value || null,
                      scheduledStartMinutes: event.target.value ? task.scheduledStartMinutes : null,
                      someday: false,
                    },
                    "Updated scheduled date",
                  )
                }
                className="rounded-[10px]"
              />
            </div>
            <div className="grid gap-1.5">
              <span className="text-[13px] text-[#8290a5]">Start time</span>
              <Input
                type="time"
                aria-label="Scheduled start time"
                value={
                  task.scheduledStartMinutes !== null
                    ? formatMinutes(task.scheduledStartMinutes)
                    : ""
                }
                onChange={(event) => {
                  const mins = timeStringToMinutes(event.target.value);
                  onUpdate(
                    task.id,
                    {
                      scheduledStartMinutes: mins,
                      scheduledDate:
                        mins !== null && !task.scheduledDate
                          ? new Date().toISOString().slice(0, 10)
                          : task.scheduledDate,
                      someday: false,
                    },
                    "Updated start time",
                  );
                }}
                className="rounded-[10px]"
              />
            </div>
            <div className="grid gap-1.5">
              <span className="text-[13px] text-[#8290a5]">Duration</span>
              <Select
                label="Estimated duration"
                value={String(task.estimatedMinutes)}
                onChange={(value) =>
                  onUpdate(task.id, { estimatedMinutes: Number(value) }, "Updated duration")
                }
                options={durationOptions}
              />
            </div>
          </div>
        </section>

        <section className="grid grid-cols-2 gap-3 rounded-xl border border-[#212630] bg-[#101318] p-4">
          <div className="grid gap-1.5">
            <span className="text-[13px] font-medium text-[#8290a5]">Due date</span>
            <Input
              type="date"
              aria-label="Due date"
              value={task.dueDate ?? ""}
              onChange={(event) =>
                onUpdate(task.id, { dueDate: event.target.value || null }, "Updated due date")
              }
              className="rounded-[10px]"
            />
          </div>
          <div className="grid gap-1.5">
            <span className="text-[13px] font-medium text-[#8290a5]">Reminder</span>
            <Input
              type="time"
              aria-label="Reminder time"
              value={task.reminderTime ?? ""}
              onChange={(event) =>
                onUpdate(task.id, { reminderTime: event.target.value || null }, "Updated reminder")
              }
              className="rounded-[10px]"
            />
          </div>
          <div className="grid gap-1.5">
            <span className="text-[13px] font-medium text-[#8290a5]">Repeat</span>
            <Select
              label="Recurrence"
              value={task.recurrence}
              onChange={(value) =>
                onUpdate(task.id, { recurrence: value as RecurrenceRule }, "Updated recurrence")
              }
              options={recurrenceOptions}
            />
          </div>
          <div className="grid gap-1.5">
            <span className="text-[13px] font-medium text-[#8290a5]">Priority</span>
            <Select
              label="Priority"
              value={task.priority}
              onChange={(value) =>
                onUpdate(task.id, { priority: value as PersonalPriority }, "Updated priority")
              }
              options={priorityOptions}
            />
          </div>
          <div className="grid gap-1.5">
            <span className="text-[13px] font-medium text-[#8290a5]">List</span>
            <Select
              label="List"
              value={task.listId}
              onChange={(value) => onUpdate(task.id, { listId: value }, "Moved to list")}
              options={listOptions}
            />
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={() =>
                onUpdate(
                  task.id,
                  {
                    someday: !task.someday,
                    scheduledDate: !task.someday ? null : task.scheduledDate,
                    scheduledStartMinutes: !task.someday ? null : task.scheduledStartMinutes,
                  },
                  task.someday ? "Moved out of Someday" : "Moved to Someday",
                )
              }
              className={`h-12 w-full rounded-[10px] border text-[14px] font-medium transition-colors ${
                task.someday
                  ? "border-[#4b609c] bg-[#16213c] text-[#a7c0ff]"
                  : "border-[#303642] bg-[#101216] text-[#d7dfeb] hover:border-[#485264] hover:bg-[#171b22]"
              }`}
            >
              {task.someday ? "In Someday" : "Move to Someday"}
            </button>
          </div>
        </section>

        <section className="rounded-xl border border-[#212630] bg-[#101318] p-4">
          <div className="mb-2.5 flex items-center justify-between">
            <h3 className="m-0 text-[13px] font-semibold text-[#94a3b8]">
              Subtasks ({task.subtasks.filter((s) => s.done).length}/{task.subtasks.length})
            </h3>
          </div>
          <div className="space-y-1.5">
            {task.subtasks.map((sub) => (
              <div
                key={sub.id}
                className="flex items-center gap-2.5 rounded-lg border border-[#1d222c] bg-[#0c0e13] px-3 py-2"
              >
                <button
                  type="button"
                  onClick={() => onToggleSubtask(task.id, sub.id)}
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
                  onClick={() => onDeleteSubtask(task.id, sub.id)}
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

        <section className="rounded-xl border border-[#212630] bg-[#101318] p-4">
          <h3 className="m-0 mb-2.5 text-[13px] font-semibold text-[#94a3b8]">Tags</h3>
          <div className="mb-2.5 flex flex-wrap gap-1.5">
            {task.tags.length === 0 && <span className="text-[13px] text-[#6d7b90]">No tags</span>}
            {task.tags.map((tag) => (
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
                      task.id,
                      { tags: task.tags.filter((item) => item !== tag) },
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

        <section className="rounded-xl border border-[#212630] bg-[#101318] p-4">
          <h3 className="m-0 mb-2.5 text-[13px] font-semibold text-[#94a3b8]">
            Linked shared issue
          </h3>
          <Select
            label="Linked shared issue"
            value={task.linkedRef?.key ?? ""}
            onChange={handleLinkIssue}
            options={issueOptions}
          />
        </section>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-[#1f242d] px-5 py-3.5">
        <button
          type="button"
          onClick={() => onConvertToTeamIssue(task)}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#303641] bg-[#14171c] px-3.5 py-2 text-[13px] font-medium text-[#d5deec] transition-colors hover:bg-[#1f242e]"
        >
          <Icon name="external-link" className="size-4 text-[#8ba7ff]" />
          Convert to team issue
        </button>
        <button
          type="button"
          onClick={() => {
            onDelete(task.id);
            onClose();
          }}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#5f2b34] bg-[#2a1418] px-3.5 py-2 text-[13px] font-medium text-[#f59da5] transition-colors hover:bg-[#3d1c22]"
        >
          <Icon name="trash-2" className="size-4" />
          Delete
        </button>
      </div>
    </Modal>
  );
}
