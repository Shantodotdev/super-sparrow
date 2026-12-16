import { addDays, format, parseISO } from "date-fns";
import { issuePriorityColor, issuePriorityIcon, issuePriorityLabel } from "../../lib/issue-status";
import { toDateKey } from "../../lib/personal-parse";
import { isTaskOverdue } from "../../lib/personal-planner";
import type { PersonalList, PersonalTask } from "../../lib/personal-types";
import { Icon } from "../icon";

type PersonalTaskRowProps = {
  task: PersonalTask;
  list?: PersonalList;
  selected?: boolean;
  hideTodayLabel?: boolean;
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

/** A single-line personal task row with hover actions on the left and persistent metadata flush right. */
export function PersonalTaskRow({
  task,
  list,
  selected = false,
  hideTodayLabel = false,
  onSelect,
  onToggleComplete,
  onToggleImportant,
  onQuickScheduleToday,
}: PersonalTaskRowProps) {
  const todayKey = toDateKey(new Date());
  const overdueDue = !task.completed && task.dueDate !== null && task.dueDate < todayKey;
  const overdue = isTaskOverdue(task, todayKey);
  const doneSubtasks = task.subtasks.filter((item) => item.done).length;

  const showDue =
    task.dueDate !== null && (overdueDue || !(hideTodayLabel && task.dueDate === todayKey));

  return (
    <div
      onClick={onSelect}
      className={`group/row flex min-h-[45px] cursor-pointer items-center gap-4 rounded-[10px] px-[12px] py-[6px] transition-[background-color] duration-160 ease-[ease] motion-reduce:transition-none ${
        selected ? "bg-[#1a2237]" : "hover:bg-[#18191a]"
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
        className={`grid size-[18px] shrink-0 place-items-center rounded-full border p-0 transition-colors ${
          task.completed
            ? "border-[#44ce91] bg-[#44ce91] text-[#081510]"
            : "border-[#4b5568] bg-transparent text-transparent hover:border-[#7f9bff]"
        }`}
      >
        <Icon name="check" className="size-[11px] stroke-3" />
      </button>

      {/* Fixed-width priority icon slot so every task title aligns vertically like Issues rows */}
      <span className="flex w-[20px] shrink-0 items-center justify-center">
        {task.priority ? (
          <span
            role="img"
            aria-label={`${issuePriorityLabel[task.priority]} priority`}
            title={`${issuePriorityLabel[task.priority]} priority`}
            className="flex"
          >
            <Icon
              name={issuePriorityIcon[task.priority]}
              className={issuePriorityColor[task.priority]}
            />
          </span>
        ) : null}
      </span>

      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        className="flex min-w-0 flex-1 items-center gap-3 border-0 bg-transparent p-0 text-left focus:outline-none"
      >
        <span
          className={`min-w-0 truncate text-[15px] ${
            task.completed ? "text-[#6f7c90] line-through" : "text-[#eef0f5]"
          }`}
        >
          {task.title}
        </span>

        {task.linkedRef && (
          <span
            title={`Linked to ${task.linkedRef.key}`}
            className="shrink-0 text-[13px] font-medium text-[#8ba7ff]"
          >
            {task.linkedRef.key}
          </span>
        )}
      </button>

      {/* Hover-only actions stay to the left so persistent items remain flush against the right edge */}
      <div className="flex shrink-0 items-center gap-3">
        {(overdue && onQuickScheduleToday) || !task.important ? (
          <div className="pointer-events-none flex items-center gap-1.5 opacity-0 transition-opacity duration-150 group-hover/row:pointer-events-auto group-hover/row:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 motion-reduce:transition-none">
            {overdue && onQuickScheduleToday && (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onQuickScheduleToday();
                }}
                className="rounded-full border border-[#2e3e6b] bg-[#141f38] px-2.5 py-0.5 text-[12px] font-medium text-[#95b4ff] hover:bg-[#1b2a4d]"
              >
                Today
              </button>
            )}
            {!task.important && (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleImportant();
                }}
                aria-label="Mark as important"
                aria-pressed={false}
                className="grid size-7 place-items-center rounded-md border-0 bg-transparent text-[#637086] transition-colors hover:bg-[#232730] hover:text-[#c7d1e0]"
              >
                <Icon name="star" className="size-4" />
              </button>
            )}
          </div>
        ) : null}

        {/* Always-visible metadata anchored to the rightest side */}
        <div className="flex shrink-0 items-center gap-3.5 text-[13px]">
          {task.subtasks.length > 0 && (
            <span
              title={`${doneSubtasks} of ${task.subtasks.length} subtasks done`}
              className="inline-flex items-center gap-1 text-[#8290a5] tabular-nums"
            >
              <Icon name="list-todo" className="size-3.5" />
              {doneSubtasks}/{task.subtasks.length}
            </span>
          )}

          {showDue && (
            <span
              title="Due date"
              className={`whitespace-nowrap tabular-nums ${
                overdueDue ? "text-[#f38b8b]" : "text-[#e5bc66]"
              }`}
            >
              Due {formatShortDate(task.dueDate!)}
            </span>
          )}

          {list && (
            <span
              title={list.name}
              aria-label={`List: ${list.name}`}
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: list.color }}
            />
          )}

          {task.important && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onToggleImportant();
              }}
              aria-label="Remove important mark"
              aria-pressed={true}
              className="grid size-7 place-items-center rounded-md border-0 bg-transparent text-[#f2c464] transition-colors hover:bg-[#232730]"
            >
              <Icon name="star" className="size-4 fill-[#f2c464]" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
