import { addDays, format, startOfWeek } from "date-fns";
import { useMemo, useState, type DragEvent } from "react";
import {
  formatDuration,
  formatMinutes,
  formatTimeRange,
  toDateKey,
} from "../../lib/personal-parse";
import { personalPriorityColor } from "../../lib/personal-planner";
import type { CalendarCommitment, PersonalList, PersonalTask } from "../../lib/personal-types";
import { Icon } from "../icon";

type CalendarMode = "day" | "week";

type CalendarGridProps = {
  tasks: PersonalTask[];
  lists: PersonalList[];
  commitments: CalendarCommitment[];
  selectedTaskId: string | null;
  onSelectTask: (id: string) => void;
  onToggleComplete: (id: string) => void;
  onScheduleTask: (
    taskId: string,
    date: string,
    startMinutes: number,
    estimatedMinutes?: number,
  ) => void;
  onUnscheduleTask: (taskId: string) => void;
  onQuickCreateAtSlot: (date: string, startMinutes: number, title: string) => void;
  onOpenPlanner: (dateKey: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
};

const startHour = 7;
const endHour = 21;
const hours = Array.from({ length: endHour - startHour }, (_, index) => startHour + index);
const hourHeight = 64;

/** Interactive day/week time-blocking calendar with drag-and-drop scheduling and distinct due-date chips. */
export function CalendarGrid({
  tasks,
  lists,
  commitments,
  selectedTaskId,
  onSelectTask,
  onToggleComplete,
  onScheduleTask,
  onUnscheduleTask,
  onQuickCreateAtSlot,
  onOpenPlanner,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: CalendarGridProps) {
  const [mode, setMode] = useState<CalendarMode>("week");
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const [dropSlot, setDropSlot] = useState<{ dateKey: string; minutes: number } | null>(null);
  const [railFilter, setRailFilter] = useState("");
  const [quickSlot, setQuickSlot] = useState<{ dateKey: string; minutes: number } | null>(null);
  const [quickTitle, setQuickTitle] = useState("");

  const todayKey = toDateKey(new Date());
  const listMap = useMemo(() => new Map(lists.map((item) => [item.id, item])), [lists]);

  const visibleDays = useMemo(() => {
    if (mode === "day") return [anchorDate];
    const monday = startOfWeek(anchorDate, { weekStartsOn: 1 });
    return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  }, [mode, anchorDate]);

  const unscheduledTasks = useMemo(() => {
    const q = railFilter.trim().toLowerCase();
    return tasks
      .filter((task) => !task.completed && !task.someday && task.scheduledStartMinutes === null)
      .filter((task) => !q || task.title.toLowerCase().includes(q));
  }, [tasks, railFilter]);

  const stepDays = (delta: number) => {
    setAnchorDate((prev) => addDays(prev, mode === "day" ? delta : delta * 7));
  };

  const handleDragStart = (event: DragEvent, taskId: string) => {
    setDraggingTaskId(taskId);
    event.dataTransfer.setData("text/plain", taskId);
    event.dataTransfer.effectAllowed = "move";
  };

  const handleDragEnd = () => {
    setDraggingTaskId(null);
    setDropSlot(null);
  };

  const handleSlotDrop = (event: DragEvent, dateKey: string, minutes: number) => {
    event.preventDefault();
    const taskId = event.dataTransfer.getData("text/plain") || draggingTaskId;
    setDraggingTaskId(null);
    setDropSlot(null);
    if (!taskId) return;
    onScheduleTask(taskId, dateKey, minutes);
  };

  const rangeLabel =
    mode === "day"
      ? format(anchorDate, "EEEE, MMMM d, yyyy")
      : `${format(visibleDays[0]!, "MMM d")} – ${format(visibleDays[6]!, "MMM d, yyyy")}`;

  return (
    <div className="workspace-pane flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Top toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f242d] bg-[#08090b] px-[26px] py-4 max-[700px]:px-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#edf0f6]">Calendar</h1>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#23324f] bg-[#101829] px-2.5 py-0.5 text-[11px] font-medium text-[#8ba7ff]">
            <Icon name="lock" className="size-3" /> Private
          </span>
          <div className="ml-2 flex items-center gap-1 rounded-full border border-[#252b36] bg-[#101318] p-0.5">
            <button
              type="button"
              onClick={() => stepDays(-1)}
              aria-label={mode === "day" ? "Previous day" : "Previous week"}
              className="grid size-7 place-items-center rounded-full border-0 bg-transparent text-[#9ba9be] hover:bg-[#1c212c] hover:text-white"
            >
              <Icon name="chevron-left" className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => setAnchorDate(new Date())}
              className="rounded-full border-0 bg-transparent px-2.5 py-1 text-[12px] font-medium text-[#dbe3f0] hover:bg-[#1c212c]"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => stepDays(1)}
              aria-label={mode === "day" ? "Next day" : "Next week"}
              className="grid size-7 place-items-center rounded-full border-0 bg-transparent text-[#9ba9be] hover:bg-[#1c212c] hover:text-white"
            >
              <Icon name="chevron-right" className="size-4" />
            </button>
          </div>
          <span className="text-[14px] font-medium text-[#b9c6d8]">{rangeLabel}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(canUndo || canRedo) && (
            <div className="flex items-center gap-1 rounded-full border border-[#252b36] bg-[#101318] p-0.5">
              <button
                type="button"
                disabled={!canUndo}
                onClick={onUndo}
                title="Undo"
                aria-label="Undo last schedule change"
                className="grid size-7 place-items-center rounded-full border-0 bg-transparent text-[#a8b6ca] hover:bg-[#1c212c] hover:text-white disabled:opacity-35"
              >
                <Icon name="undo-2" className="size-3.5" />
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={onRedo}
                title="Redo"
                aria-label="Redo schedule change"
                className="grid size-7 place-items-center rounded-full border-0 bg-transparent text-[#a8b6ca] hover:bg-[#1c212c] hover:text-white disabled:opacity-35"
              >
                <Icon name="redo-2" className="size-3.5" />
              </button>
            </div>
          )}

          <div
            className="flex items-center rounded-full border border-[#252b36] bg-[#101318] p-0.5 text-[12px]"
            role="group"
            aria-label="Calendar range"
          >
            {(["day", "week"] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setMode(option)}
                className={`rounded-full border-0 px-3 py-1 font-medium capitalize transition-colors ${
                  mode === option
                    ? "bg-[#1f2633] text-[#edf0f6]"
                    : "bg-transparent text-[#8d9cb2] hover:text-[#dce4f2]"
                }`}
              >
                {option}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => onOpenPlanner(toDateKey(anchorDate))}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#5f7fff] bg-[#2455eb] px-3.5 py-1.5 text-[13px] font-[550] text-white shadow-[0_4px_14px_#2455eb38,inset_0_1px_#ffffff24] transition-colors hover:border-[#89a0ff] hover:bg-[#3566f6]"
          >
            <Icon name="sparkles" className="size-3.5" />
            Plan my day
          </button>
        </div>
      </header>

      {/* Main split: Unscheduled rail + Calendar grid */}
      <div className="flex min-h-0 flex-1 overflow-hidden max-[920px]:flex-col">
        {/* Unscheduled personal tasks rail */}
        <aside className="flex w-[276px] shrink-0 flex-col border-r border-[#1f242d] bg-[#0a0c10] max-[920px]:max-h-60 max-[920px]:w-full max-[920px]:border-r-0 max-[920px]:border-b">
          <div className="border-b border-[#1b2029] px-4 py-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[13px] font-semibold text-[#dce4f2]">
                Unscheduled ({unscheduledTasks.length})
              </h2>
              <span className="text-[11px] text-[#78879c]">Drag to block time</span>
            </div>
            <div className="relative mt-2">
              <Icon
                name="search"
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[#6e7d92]"
              />
              <input
                type="text"
                value={railFilter}
                onChange={(event) => setRailFilter(event.target.value)}
                placeholder="Filter unscheduled…"
                aria-label="Filter unscheduled tasks"
                className="h-8 w-full rounded-lg border border-[#242a35] bg-[#0e1117] pr-2.5 pl-8 text-[12px] text-[#edf0f6] placeholder:text-[#667489]"
              />
            </div>
          </div>

          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
            {unscheduledTasks.length === 0 ? (
              <p className="px-2 py-6 text-center text-[12px] text-[#7c8ba0]">
                All active tasks have time blocks on your calendar.
              </p>
            ) : (
              unscheduledTasks.map((task) => {
                const list = listMap.get(task.listId);
                return (
                  <div
                    key={task.id}
                    draggable
                    onDragStart={(event) => handleDragStart(event, task.id)}
                    onDragEnd={handleDragEnd}
                    onClick={() => onSelectTask(task.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelectTask(task.id);
                      }
                    }}
                    className={`group cursor-grab rounded-xl border p-2.5 transition-colors active:cursor-grabbing ${
                      selectedTaskId === task.id
                        ? "border-[#4161c4] bg-[#131926]"
                        : "border-[#212733] bg-[#101319] hover:border-[#323a49]"
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <Icon
                        name="grip-vertical"
                        className="mt-0.5 size-3.5 shrink-0 text-[#5d6b80]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium text-[#e8edf6]">
                          {task.title}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="rounded-full border border-[#242c39] bg-[#151922] px-1.5 py-0.5 text-[#98a7bd]">
                            {formatDuration(task.estimatedMinutes)}
                          </span>
                          {task.dueDate && (
                            <span className="rounded-full border border-[#54411e] bg-[#241c0d] px-1.5 py-0.5 text-[#f2c464]">
                              Due {task.dueDate.slice(5)}
                            </span>
                          )}
                          {list && (
                            <span className="inline-flex items-center gap-1 text-[#95a4ba]">
                              <span
                                className="size-1.5 rounded-full"
                                style={{ backgroundColor: list.color }}
                              />
                              {list.name}
                            </span>
                          )}
                          {task.linkedRef && (
                            <span className="font-mono text-[10px] text-[#8ba7ff]">
                              {task.linkedRef.key}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Scrollable day/week grid */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#08090b]">
          {/* Day column headers + separate Due-Date deadlines strip */}
          <div
            className="grid shrink-0 border-b border-[#1f242d] bg-[#0a0c10]"
            style={{
              gridTemplateColumns: `64px repeat(${visibleDays.length}, minmax(130px, 1fr))`,
            }}
          >
            <div className="flex items-end justify-end border-r border-[#1b2029] px-2 pb-2 text-[10px] font-medium text-[#6e7d92] uppercase">
              Due
            </div>
            {visibleDays.map((day) => {
              const key = toDateKey(day);
              const isToday = key === todayKey;
              const dueTasks = tasks.filter((t) => !t.completed && t.dueDate === key);
              return (
                <div
                  key={key}
                  className={`border-r border-[#1b2029] px-2.5 py-2.5 last:border-r-0 ${
                    isToday ? "bg-[#0f1626]" : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-medium text-[#8a99af] uppercase">
                      {format(day, "EEE")}
                    </span>
                    <span
                      className={`inline-flex size-6 items-center justify-center rounded-full text-[12px] font-semibold tabular-nums ${
                        isToday ? "bg-[#2455eb] text-white" : "text-[#dce4f2]"
                      }`}
                    >
                      {format(day, "d")}
                    </span>
                  </div>
                  <div className="mt-1.5 flex min-h-[22px] flex-wrap gap-1">
                    {dueTasks.slice(0, 2).map((task) => (
                      <button
                        key={task.id}
                        type="button"
                        onClick={() => onSelectTask(task.id)}
                        title={`Deadline: ${task.title} (distinct from scheduled focus time)`}
                        className="max-w-full truncate rounded border border-[#59441e] bg-[#241c0d] px-1.5 py-0.5 text-[10px] font-medium text-[#f2c464] hover:border-[#8c6b2d]"
                      >
                        Due: {task.title}
                      </button>
                    ))}
                    {dueTasks.length > 2 && (
                      <span className="text-[10px] text-[#9c844a]">+{dueTasks.length - 2}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Time slots canvas */}
          <div className="min-h-0 flex-1 overflow-auto">
            <div
              className="grid"
              style={{
                gridTemplateColumns: `64px repeat(${visibleDays.length}, minmax(130px, 1fr))`,
              }}
            >
              {/* Left time axis */}
              <div className="border-r border-[#1b2029] bg-[#090b0f]">
                {hours.map((hour) => (
                  <div
                    key={hour}
                    style={{ height: hourHeight }}
                    className="relative border-b border-[#151922] pr-2 text-right"
                  >
                    <span className="relative -top-2 text-[11px] text-[#6d7c92] tabular-nums">
                      {formatMinutes(hour * 60)}
                    </span>
                  </div>
                ))}
              </div>

              {/* Day columns */}
              {visibleDays.map((day) => {
                const dateKey = toDateKey(day);
                const isToday = dateKey === todayKey;
                const dayTasks = tasks.filter(
                  (task) => task.scheduledDate === dateKey && task.scheduledStartMinutes !== null,
                );
                const dayCommitments = commitments.filter((item) => item.date === dateKey);

                return (
                  <div
                    key={dateKey}
                    className={`relative border-r border-[#1b2029] last:border-r-0 ${
                      isToday ? "bg-[#0b0f19]" : ""
                    }`}
                    style={{ height: hours.length * hourHeight }}
                  >
                    {/* Half-hour drop zones */}
                    {hours.map((hour) =>
                      [0, 30].map((half) => {
                        const slotMinutes = hour * 60 + half;
                        const isOver =
                          dropSlot?.dateKey === dateKey && dropSlot.minutes === slotMinutes;
                        return (
                          <div
                            key={`${hour}-${half}`}
                            onDragOver={(event) => {
                              event.preventDefault();
                              if (!isOver) setDropSlot({ dateKey, minutes: slotMinutes });
                            }}
                            onDragLeave={() => {
                              if (isOver) setDropSlot(null);
                            }}
                            onDrop={(event) => handleSlotDrop(event, dateKey, slotMinutes)}
                            onClick={() => {
                              setQuickSlot({ dateKey, minutes: slotMinutes });
                              setQuickTitle("");
                            }}
                            style={{
                              top: ((slotMinutes - startHour * 60) / 60) * hourHeight,
                              height: hourHeight / 2,
                            }}
                            className={`absolute inset-x-0 cursor-pointer border-b transition-colors ${
                              half === 0 ? "border-[#141821]" : "border-[#1b202a]"
                            } ${isOver ? "bg-[#2455eb33]" : "hover:bg-[#151b2855]"}`}
                          />
                        );
                      }),
                    )}

                    {/* Fixed calendar commitments */}
                    {dayCommitments.map((item) => {
                      const top = ((item.startMinutes - startHour * 60) / 60) * hourHeight;
                      const height = Math.max(26, (item.durationMinutes / 60) * hourHeight - 3);
                      return (
                        <div
                          key={item.id}
                          style={{ top: top + 1, height }}
                          className="pointer-events-none absolute inset-x-1.5 z-1 overflow-hidden rounded-lg border border-[#2a313e] bg-[#161a23cc] px-2 py-1"
                        >
                          <div className="truncate text-[11px] font-medium text-[#b5c2d4]">
                            {item.title}
                          </div>
                          <div className="text-[10px] text-[#7c8ba0] tabular-nums">
                            {formatTimeRange(item.startMinutes, item.durationMinutes)} · Commitment
                          </div>
                        </div>
                      );
                    })}

                    {/* Scheduled personal task blocks */}
                    {dayTasks.map((task) => {
                      const startMins = task.scheduledStartMinutes!;
                      const top = ((startMins - startHour * 60) / 60) * hourHeight;
                      const height = Math.max(32, (task.estimatedMinutes / 60) * hourHeight - 3);
                      const isSelected = selectedTaskId === task.id;
                      const list = listMap.get(task.listId);
                      return (
                        <div
                          key={task.id}
                          draggable
                          onDragStart={(event) => handleDragStart(event, task.id)}
                          onDragEnd={handleDragEnd}
                          onClick={(event) => {
                            event.stopPropagation();
                            onSelectTask(task.id);
                          }}
                          style={{ top: top + 1, height }}
                          className={`group absolute inset-x-1.5 z-2 flex cursor-grab flex-col justify-between overflow-hidden rounded-lg border px-2 py-1.5 transition-colors active:cursor-grabbing ${
                            task.completed
                              ? "border-[#22503e] bg-[#10261e]/85 text-[#7ccfa8]"
                              : isSelected
                                ? "border-[#6384ff] bg-[#182852] text-[#f2f6ff] shadow-[0_6px_18px_#0008]"
                                : "border-[#2c437d] bg-[#131e3a]/95 text-[#e6eeff] hover:border-[#4c6ed4]"
                          }`}
                        >
                          <div className="flex items-start gap-1.5">
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                onToggleComplete(task.id);
                              }}
                              aria-label={`Toggle ${task.title}`}
                              className={`mt-0.5 grid size-3.5 shrink-0 place-items-center rounded-full border ${
                                task.completed
                                  ? "border-[#44ce91] bg-[#44ce91] text-[#081510]"
                                  : "border-[#6e8be0] bg-transparent text-transparent"
                              }`}
                            >
                              <Icon name="check" className="size-2.5 stroke-3" />
                            </button>
                            <span
                              className={`min-w-0 flex-1 truncate text-[12px] font-medium ${
                                task.completed ? "line-through opacity-75" : ""
                              }`}
                            >
                              {task.title}
                            </span>
                            {task.priority && (
                              <Icon
                                name="flag"
                                className={`size-3 shrink-0 ${personalPriorityColor[task.priority]}`}
                              />
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-1 text-[10px] text-[#95b0e8] tabular-nums">
                            <span className="truncate">
                              {formatTimeRange(startMins, task.estimatedMinutes)}
                              {list ? ` · ${list.name}` : ""}
                            </span>
                            <div className="hidden items-center gap-0.5 group-hover:flex">
                              <button
                                type="button"
                                title="Shorter (-15m)"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onScheduleTask(
                                    task.id,
                                    dateKey,
                                    startMins,
                                    Math.max(15, task.estimatedMinutes - 15),
                                  );
                                }}
                                className="rounded bg-[#0d1426] px-1 text-[10px] text-[#b4c8f5] hover:text-white"
                              >
                                -
                              </button>
                              <button
                                type="button"
                                title="Longer (+15m)"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onScheduleTask(
                                    task.id,
                                    dateKey,
                                    startMins,
                                    Math.min(240, task.estimatedMinutes + 15),
                                  );
                                }}
                                className="rounded bg-[#0d1426] px-1 text-[10px] text-[#b4c8f5] hover:text-white"
                              >
                                +
                              </button>
                              <button
                                type="button"
                                title="Unschedule (keeps due date)"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onUnscheduleTask(task.id);
                                }}
                                className="rounded bg-[#0d1426] px-1 text-[10px] text-[#f59da5] hover:text-white"
                              >
                                ×
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {/* Inline quick-create popover on slot click */}
                    {quickSlot?.dateKey === dateKey && (
                      <form
                        onClick={(event) => event.stopPropagation()}
                        onSubmit={(event) => {
                          event.preventDefault();
                          if (quickTitle.trim()) {
                            onQuickCreateAtSlot(dateKey, quickSlot.minutes, quickTitle.trim());
                          }
                          setQuickSlot(null);
                          setQuickTitle("");
                        }}
                        style={{
                          top: Math.max(
                            4,
                            ((quickSlot.minutes - startHour * 60) / 60) * hourHeight,
                          ),
                        }}
                        className="absolute inset-x-1.5 z-4 rounded-xl border border-[#4c6ed4] bg-[#121826] p-2 shadow-[0_12px_32px_#000b]"
                      >
                        <div className="mb-1 flex items-center justify-between text-[10px] font-medium text-[#8ba7ff]">
                          <span>Block {formatMinutes(quickSlot.minutes)}</span>
                          <button
                            type="button"
                            onClick={() => setQuickSlot(null)}
                            className="border-0 bg-transparent text-[#8290a5] hover:text-white"
                          >
                            ×
                          </button>
                        </div>
                        <input
                          autoFocus
                          type="text"
                          value={quickTitle}
                          onChange={(event) => setQuickTitle(event.target.value)}
                          placeholder="Task title…"
                          aria-label="New time block title"
                          className="h-7 w-full rounded-md border border-[#2c364b] bg-[#0a0d14] px-2 text-[12px] text-white"
                        />
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
