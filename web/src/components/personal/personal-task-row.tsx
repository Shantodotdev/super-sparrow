import { addDays, format, parseISO } from "date-fns";
import { issuePriorityColor, issuePriorityIcon, issuePriorityLabel } from "../../lib/issue-status";
import { formatDuration, formatTimeRange, toDateKey } from "../../lib/personal-parse";
import { isTaskOverdue } from "../../lib/personal-planner";
import type { PersonalList, PersonalTask } from "../../lib/personal-types";
import { Icon } from "../icon";

type PersonalTaskRowProps = {
  task: PersonalTask;
  list?: PersonalList;
  selected?: boolean;
  onSelect: () => void;
  onToggleComplete: () => void;
  onToggleImportant: () => void;
  onQuickScheduleToday?: () => void;
};

function formatShortDate(dateKey: string): string {
  const now = new Date();
  if (dateKey === toDateKey(now)) return "Today";
  if (dateKey === toDateKey(addDays(now, 1))) return "Tomorrow";
  try {
    return format(parseISO(dateKey), "MMM d");
  } catch {
    return dateKey;
  }
}

/** A personal task row matching the Issues page typography and priority indicators. */
export function PersonalTaskRow({
  task,
  list,
  selected = false,
  onSelect,
  onToggleComplete,
  onToggleImportant,
  onQuickScheduleToday,
}: PersonalTaskRowProps) {
  const todayKey = toDateKey(new Date());
  const overdueDue = !task.completed && task.dueDate !== null && task.dueDate < todayKey;
  const overdueSchedule =
    !task.completed && task.scheduledDate !== null && task.scheduledDate < todayKey;
  const overdue = isTaskOverdue(task, todayKey);
  const doneSubtasks = task.subtasks.filter((item) => item.done).length;

  return (
    <div
      className={`group flex items-start gap-3.5 rounded-xl border px-4 py-3 transition-colors ${
        selected
          ? "border-[#4161c4] bg-[#131926]"
          : "border-[#1f242d] bg-[#0e1015] hover:border-[#2e3543] hover:bg-[#12151c]"
      }`}
    >
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onToggleComplete();
        }}
        aria-label={task.completed ? `Mark "${task.title}" incomplete` : `Complete "${task.title}"`}
        aria-pressed={task.completed}
        className={`mt-1 grid size-[20px] shrink-0 place-items-center rounded-full border transition-colors ${
          task.completed
            ? "border-[#44ce91] bg-[#44ce91] text-[#081510]"
            : "border-[#4c5669] bg-transparent text-transparent hover:border-[#8ba7ff]"
        }`}
      >
        <Icon name="check" className="size-3 stroke-[2.5]" />
      </button>

      <button
        type="button"
        onClick={onSelect}
        className="min-w-0 flex-1 border-0 bg-transparent p-0 text-left focus-visible:outline-none"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`text-[15px] leading-snug font-medium ${
              task.completed ? "text-[#6f7c90] line-through" : "text-[#eef0f5]"
            }`}
          >
            {task.title}
          </span>
          {task.linkedRef && (
            <span
              title="Linked shared issue"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#2c3b5e] bg-[#131b2e] px-2.5 py-0.5 text-[13px] font-medium text-[#95b4ff]"
            >
              <Icon name="link" className="size-3.5" />
              {task.linkedRef.key}
            </span>
          )}
          {task.recurrence && (
            <span
              title={`Repeats ${task.recurrence}`}
              className="inline-flex items-center text-[#8290a5]"
            >
              <Icon name="repeat" className="size-4" />
            </span>
          )}
          {task.reminderTime && (
            <span
              title={`Reminder at ${task.reminderTime}`}
              className="inline-flex items-center gap-1 text-[13px] text-[#8d9cb2]"
            >
              <Icon name="bell" className="size-3.5" />
              {task.reminderTime}
            </span>
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
          {task.scheduledDate && (
            <span
              title="Scheduled personal focus time"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[13px] font-medium tabular-nums ${
                overdueSchedule
                  ? "border-[#63333b] bg-[#281519] text-[#f59da5]"
                  : "border-[#253b6e] bg-[#111c36] text-[#91b1ff]"
              }`}
            >
              <Icon name="clock" className="size-3.5" />
              {formatShortDate(task.scheduledDate)}
              {task.scheduledStartMinutes !== null
                ? ` · ${formatTimeRange(task.scheduledStartMinutes, task.estimatedMinutes)}`
                : ` · ${formatDuration(task.estimatedMinutes)}`}
            </span>
          )}

          {task.dueDate && (
            <span
              title="Due date"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[13px] font-medium ${
                overdueDue
                  ? "border-[#6b3038] bg-[#2c1418] text-[#ff99a2]"
                  : "border-[#54411e] bg-[#241c0d] text-[#f2c464]"
              }`}
            >
              <Icon name="calendar" className="size-3.5" />
              Due {formatShortDate(task.dueDate)}
            </span>
          )}

          {!task.scheduledDate && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#232934] bg-[#141820] px-2.5 py-0.5 text-[13px] text-[#94a3b8]">
              {formatDuration(task.estimatedMinutes)}
            </span>
          )}

          {task.priority && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border border-[#252a34] bg-[#14171f] px-2.5 py-0.5 text-[13px] font-medium ${issuePriorityColor[task.priority]}`}
            >
              <Icon
                name={issuePriorityIcon[task.priority]}
                className={`size-3.5 ${issuePriorityColor[task.priority]}`}
              />
              {issuePriorityLabel[task.priority]}
            </span>
          )}

          {list && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#232833] bg-[#13161d] px-2.5 py-0.5 text-[13px] text-[#b4c0d2]">
              <span
                aria-hidden="true"
                className="size-2 rounded-full"
                style={{ backgroundColor: list.color }}
              />
              {list.name}
            </span>
          )}

          {task.subtasks.length > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#232833] bg-[#13161d] px-2.5 py-0.5 text-[13px] text-[#9ba9be] tabular-nums">
              <Icon name="list-todo" className="size-3.5" />
              {doneSubtasks}/{task.subtasks.length}
            </span>
          )}

          {task.tags.map((tag) => (
            <span
              key={tag}
              className="rounded-full border border-[#2c2540] bg-[#171324] px-2.5 py-0.5 text-[13px] text-[#b79df7]"
            >
              #{tag}
            </span>
          ))}
        </div>
      </button>

      <div className="flex shrink-0 items-center gap-1.5">
        {overdue && onQuickScheduleToday && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onQuickScheduleToday();
            }}
            className="rounded-full border border-[#2e3e6b] bg-[#141f38] px-3 py-1 text-[13px] font-medium text-[#95b4ff] opacity-0 transition-opacity group-hover:opacity-100 hover:bg-[#1b2a4d] focus-visible:opacity-100"
          >
            Move to today
          </button>
        )}
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onToggleImportant();
          }}
          aria-label={task.important ? "Remove important mark" : "Mark as important"}
          aria-pressed={task.important}
          className={`grid size-8 place-items-center rounded-lg border-0 bg-transparent transition-colors hover:bg-[#1e232d] ${
            task.important ? "text-[#f2c464]" : "text-[#58657a] hover:text-[#c7d1e0]"
          }`}
        >
          <Icon name="star" className={`size-[17px] ${task.important ? "fill-[#f2c464]" : ""}`} />
        </button>
      </div>
    </div>
  );
}
