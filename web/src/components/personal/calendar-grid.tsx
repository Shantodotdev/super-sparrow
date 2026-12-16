import { addDays, format, startOfWeek } from "date-fns";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { formatMinutes, formatTimeRange, toDateKey } from "../../lib/personal-parse";
import {
  layoutTimedBlocks,
  personalPriorityColor,
  type BlockPlacement,
} from "../../lib/personal-planner";
import type { CalendarCommitment, PersonalList, PersonalTask } from "../../lib/personal-types";
import { Icon } from "../icon";
import { CalendarUnscheduled } from "./calendar-unscheduled";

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
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
};

type Slot = { dateKey: string; minutes: number };

const hourHeight = 96;
const gutterWidth = 68;
const dayMinWidth = 132;
/** Blocks shorter than this fit only a single line of text. */
const compactHeight = 42;

const toolbarGroup =
  "flex items-center gap-0.5 rounded-full border border-[#252b36] bg-[#101318] p-[3px]";
const blockAction =
  "grid size-5 shrink-0 place-items-center rounded-[5px] border-0 bg-transparent p-0 text-[#b4c8f5] hover:bg-[#2a3a66] hover:text-white";
const toolbarIconButton =
  "grid size-8 place-items-center rounded-full border-0 bg-transparent text-[#9ba9be] hover:bg-[#1c212c] hover:text-white disabled:opacity-35";

function currentMinutes() {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

/** Absolute position of a block inside its day column, sharing the width with overlapping blocks. */
function blockStyle(
  startMinutes: number,
  durationMinutes: number,
  gridStart: number,
  placement: BlockPlacement,
): CSSProperties & { height: number } {
  return {
    top: ((startMinutes - gridStart) / 60) * hourHeight + 1,
    height: Math.max(22, (durationMinutes / 60) * hourHeight - 3),
    left: `calc(${(placement.lane / placement.lanes) * 100}% + 3px)`,
    width: `calc(${100 / placement.lanes}% - ${placement.lanes === 1 ? 10 : 5}px)`,
  };
}

/** Day and week time-blocking calendar with drag-and-drop scheduling and due-date chips. */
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
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: CalendarGridProps) {
  const [mode, setMode] = useState<CalendarMode>("week");
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [panelOpen, setPanelOpen] = useState(true);
  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const [dropSlot, setDropSlot] = useState<Slot | null>(null);
  const [quickSlot, setQuickSlot] = useState<Slot | null>(null);
  const [quickTitle, setQuickTitle] = useState("");
  const [nowMinutes, setNowMinutes] = useState(currentMinutes);
  const scrollRef = useRef<HTMLDivElement>(null);

  const todayKey = toDateKey(new Date());
  const listMap = useMemo(() => new Map(lists.map((item) => [item.id, item])), [lists]);

  const visibleDays = useMemo(() => {
    if (mode === "day") return [anchorDate];
    const monday = startOfWeek(anchorDate, { weekStartsOn: 1 });
    return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  }, [mode, anchorDate]);

  const unscheduledTasks = useMemo(
    () => tasks.filter((task) => !task.completed && task.scheduledStartMinutes === null),
    [tasks],
  );

  // The grid covers the usual day and stretches to include anything booked outside it.
  const blocks = [
    ...commitments.map((item) => ({ start: item.startMinutes, length: item.durationMinutes })),
    ...tasks.flatMap((task) =>
      task.scheduledStartMinutes === null
        ? []
        : [{ start: task.scheduledStartMinutes, length: task.estimatedMinutes }],
    ),
  ];
  const startHour = Math.min(7, ...blocks.map((block) => Math.floor(block.start / 60)));
  const endHour = Math.min(
    24,
    Math.max(22, ...blocks.map((block) => Math.ceil((block.start + block.length) / 60))),
  );
  const gridStart = startHour * 60;
  const hours = Array.from({ length: endHour - startHour }, (_, index) => startHour + index);
  const gridHeight = hours.length * hourHeight;
  const gridColumns = {
    gridTemplateColumns: `${gutterWidth}px repeat(${visibleDays.length}, minmax(${dayMinWidth}px, 1fr))`,
  };

  useEffect(() => {
    const timer = window.setInterval(() => setNowMinutes(currentMinutes()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Open with the current time near the top, once.
  useEffect(() => {
    const offset = ((currentMinutes() - 90 - 7 * 60) / 60) * hourHeight;
    if (scrollRef.current) scrollRef.current.scrollTop = Math.max(0, offset);
  }, []);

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

  const takeDroppedTask = (event: DragEvent) => {
    event.preventDefault();
    const taskId = event.dataTransfer.getData("text/plain") || draggingTaskId;
    handleDragEnd();
    return taskId;
  };

  const rangeLabel =
    mode === "day"
      ? format(anchorDate, "EEEE, MMMM d, yyyy")
      : `${format(visibleDays[0]!, "MMM d")} – ${format(visibleDays[6]!, "MMM d, yyyy")}`;

  return (
    <div className="workspace-pane flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f242d] bg-[#08090b] px-[26px] py-4 max-[700px]:px-4">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h1>Calendar</h1>
          <span className="text-[16px] font-medium text-[#9ba9be]">{rangeLabel}</span>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {(canUndo || canRedo) && (
            <div className={toolbarGroup}>
              <button
                type="button"
                disabled={!canUndo}
                onClick={onUndo}
                title="Undo"
                aria-label="Undo last schedule change"
                className={toolbarIconButton}
              >
                <Icon name="undo-2" className="size-4!" />
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={onRedo}
                title="Redo"
                aria-label="Redo schedule change"
                className={toolbarIconButton}
              >
                <Icon name="redo-2" className="size-4!" />
              </button>
            </div>
          )}

          <div className={toolbarGroup}>
            <button
              type="button"
              onClick={() => stepDays(-1)}
              aria-label={mode === "day" ? "Previous day" : "Previous week"}
              className={toolbarIconButton}
            >
              <Icon name="chevron-left" className="size-4!" />
            </button>
            <button
              type="button"
              onClick={() => setAnchorDate(new Date())}
              className="h-8 rounded-full border-0 bg-transparent px-3 text-[13px] font-[550] text-[#dbe3f0] hover:bg-[#1c212c]"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => stepDays(1)}
              aria-label={mode === "day" ? "Next day" : "Next week"}
              className={toolbarIconButton}
            >
              <Icon name="chevron-right" className="size-4!" />
            </button>
          </div>

          <div
            className={`relative isolate inline-flex shrink-0 gap-[2px] rounded-full border border-[#292e38] bg-[#101216] p-[3px] before:pointer-events-none before:absolute before:inset-y-[3px] before:left-[3px] before:z-0 before:w-[calc(50%-4px)] before:rounded-full before:bg-[#273142] before:transition-transform before:duration-220 before:ease-[cubic-bezier(0.2,0.8,0.2,1)] before:content-[''] motion-reduce:before:transition-none ${mode === "week" ? "before:translate-x-[calc(100%+2px)]" : ""}`}
            role="group"
            aria-label="Calendar range"
          >
            {(["day", "week"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={mode === option}
                onClick={() => setMode(option)}
                className="relative z-1 inline-flex h-8 w-20 shrink-0 items-center justify-center rounded-full border-0 bg-transparent text-[13px] font-[550] text-[#9ba9bc] capitalize transition-colors duration-180 ease-[ease] hover:text-[#edf0f6] aria-pressed:text-[#edf0f6] motion-reduce:transition-none"
              >
                {option}
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-pressed={panelOpen}
            onClick={() => setPanelOpen((open) => !open)}
            className="inline-flex h-10 items-center gap-2 rounded-full border border-[#252b36] bg-[#101318] px-4 text-[13px] font-[550] text-[#9ba9bc] hover:text-white aria-pressed:border-[#37476f] aria-pressed:bg-[#172036] aria-pressed:text-[#dbe5ff]"
          >
            <Icon name="list-todo" className="size-4!" />
            Unscheduled
            <span className="text-[12px] tabular-nums opacity-75">{unscheduledTasks.length}</span>
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden max-[920px]:flex-col">
        <div
          ref={scrollRef}
          className="relative z-0 min-h-0 min-w-0 flex-1 overflow-auto bg-[#08090b]"
        >
          <div style={{ minWidth: gutterWidth + visibleDays.length * dayMinWidth }}>
            {/* Day headers and due dates stay in view while the hours scroll */}
            <div
              className="sticky top-0 z-20 grid border-b border-[#252b36] bg-[#0a0c10]"
              style={gridColumns}
            >
              <div className="sticky left-0 z-1 flex items-end justify-end border-r border-[#1b2029] bg-[#0a0c10] px-2 pb-2.5 text-[11px] font-medium text-[#6e7d92]">
                Due
              </div>
              {visibleDays.map((day) => {
                const key = toDateKey(day);
                const isToday = key === todayKey;
                const dueTasks = tasks.filter((task) => !task.completed && task.dueDate === key);

                return (
                  <div
                    key={key}
                    className="min-w-0 border-r border-[#1b2029] px-1.5 py-2 last:border-r-0"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setAnchorDate(day);
                        setMode("day");
                      }}
                      aria-label={`Show ${format(day, "EEEE, MMMM d")}`}
                      className="mx-auto flex flex-col items-center gap-0.5 rounded-lg border-0 bg-transparent px-3 py-1 hover:bg-[#161b26]"
                    >
                      <span
                        className={`text-[12px] font-medium ${isToday ? "text-[#8ba7ff]" : "text-[#8a99af]"}`}
                      >
                        {format(day, "EEE")}
                      </span>
                      <span
                        className={`grid size-9 place-items-center rounded-full text-[19px] font-semibold tabular-nums ${
                          isToday ? "bg-[#2455eb] text-white" : "text-[#e3eaf6]"
                        }`}
                      >
                        {format(day, "d")}
                      </span>
                    </button>

                    <div className="mt-1.5 flex min-h-[24px] flex-col gap-1">
                      {(mode === "day" ? dueTasks : dueTasks.slice(0, 2)).map((task) => (
                        <button
                          key={task.id}
                          type="button"
                          onClick={() => onSelectTask(task.id)}
                          title={`Due: ${task.title}`}
                          className="block w-full truncate rounded-md border border-[#4d3c1c] bg-[#221b0d] px-2 py-1 text-left text-[12px] font-medium text-[#f2c464] hover:border-[#8c6b2d]"
                        >
                          {task.title}
                        </button>
                      ))}
                      {mode === "week" && dueTasks.length > 2 && (
                        <button
                          type="button"
                          onClick={() => {
                            setAnchorDate(day);
                            setMode("day");
                          }}
                          className="border-0 bg-transparent px-2 text-left text-[12px] text-[#b99a55] hover:text-[#f2c464]"
                        >
                          {dueTasks.length - 2} more
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid" style={gridColumns}>
              <div className="sticky left-0 z-10 border-r border-[#1b2029] bg-[#090b0f]">
                {hours.map((hour, index) => (
                  <div
                    key={hour}
                    style={{ height: hourHeight }}
                    className="relative pr-2 text-right"
                  >
                    {index > 0 && (
                      <span className="relative -top-2 text-[12px] text-[#6d7c92] tabular-nums">
                        {formatMinutes(hour * 60)}
                      </span>
                    )}
                  </div>
                ))}
              </div>

              {visibleDays.map((day) => {
                const dateKey = toDateKey(day);
                const isToday = dateKey === todayKey;
                const dayTasks = tasks.filter(
                  (task) => task.scheduledDate === dateKey && task.scheduledStartMinutes !== null,
                );
                const dayCommitments = commitments.filter((item) => item.date === dateKey);
                const placements = layoutTimedBlocks([
                  ...dayCommitments.map((item) => ({
                    id: item.id,
                    start: item.startMinutes,
                    end: item.startMinutes + item.durationMinutes,
                  })),
                  ...dayTasks.map((task) => ({
                    id: task.id,
                    start: task.scheduledStartMinutes!,
                    end: task.scheduledStartMinutes! + task.estimatedMinutes,
                  })),
                ]);

                return (
                  <div
                    key={dateKey}
                    className="relative min-w-0 border-r border-[#1b2029] last:border-r-0"
                    style={{ height: gridHeight }}
                  >
                    {/* Half-hour slots accept drops and clicks */}
                    {hours.flatMap((hour) =>
                      [0, 30].map((half) => {
                        const minutes = hour * 60 + half;
                        const isOver =
                          dropSlot?.dateKey === dateKey && dropSlot.minutes === minutes;

                        return (
                          <div
                            key={minutes}
                            onDragOver={(event) => {
                              event.preventDefault();
                              if (!isOver) setDropSlot({ dateKey, minutes });
                            }}
                            onDragLeave={() => {
                              if (isOver) setDropSlot(null);
                            }}
                            onDrop={(event) => {
                              const taskId = takeDroppedTask(event);
                              if (taskId) onScheduleTask(taskId, dateKey, minutes);
                            }}
                            onClick={() => {
                              setQuickSlot({ dateKey, minutes });
                              setQuickTitle("");
                            }}
                            style={{
                              top: ((minutes - gridStart) / 60) * hourHeight,
                              height: hourHeight / 2,
                            }}
                            className={`absolute inset-x-0 cursor-pointer border-b transition-colors ${
                              half === 0 ? "border-dashed border-[#12161e]" : "border-[#1b202a]"
                            } ${isOver ? "bg-[#2455eb33]" : "hover:bg-[#151b2855]"}`}
                          >
                            {isOver && (
                              <span className="px-2 text-[11px] text-[#a9bfff] tabular-nums">
                                {formatMinutes(minutes)}
                              </span>
                            )}
                          </div>
                        );
                      }),
                    )}

                    {dayCommitments.map((item) => {
                      const style = blockStyle(
                        item.startMinutes,
                        item.durationMinutes,
                        gridStart,
                        placements.get(item.id)!,
                      );
                      const compact = style.height < compactHeight;

                      return (
                        <div
                          key={item.id}
                          style={style}
                          title={`${item.title} · ${formatTimeRange(item.startMinutes, item.durationMinutes)}`}
                          className={`pointer-events-none absolute z-1 flex overflow-hidden rounded-lg border border-l-[3px] border-[#2a313e] border-l-[#66748c] bg-[#161a23] px-2 ${
                            compact ? "items-center gap-2" : "flex-col gap-0.5 py-1.5"
                          }`}
                        >
                          <span className="truncate text-[13px] font-medium text-[#c3cfe0]">
                            {item.title}
                          </span>
                          <span className="shrink-0 truncate text-[12px] text-[#7c8ba0] tabular-nums">
                            {compact
                              ? formatMinutes(item.startMinutes)
                              : formatTimeRange(item.startMinutes, item.durationMinutes)}
                          </span>
                        </div>
                      );
                    })}

                    {dayTasks.map((task) => {
                      const start = task.scheduledStartMinutes!;
                      const style = blockStyle(
                        start,
                        task.estimatedMinutes,
                        gridStart,
                        placements.get(task.id)!,
                      );
                      const compact = style.height < compactHeight;
                      const list = listMap.get(task.listId);
                      const resize = (length: number) =>
                        onScheduleTask(task.id, dateKey, start, length);

                      return (
                        <div
                          key={task.id}
                          draggable
                          onDragStart={(event) => handleDragStart(event, task.id)}
                          onDragEnd={handleDragEnd}
                          onClick={() => onSelectTask(task.id)}
                          style={{ ...style, borderLeftColor: list?.color ?? "#5379ff" }}
                          title={`${task.title} · ${formatTimeRange(start, task.estimatedMinutes)}`}
                          className={`group absolute z-2 flex cursor-grab overflow-hidden rounded-lg border border-l-[3px] px-2 transition-colors active:cursor-grabbing ${
                            compact ? "items-center gap-1.5" : "flex-col gap-1 py-1.5"
                          } ${
                            task.completed
                              ? "border-[#22503e] bg-[#10261e] text-[#7ccfa8]"
                              : selectedTaskId === task.id
                                ? "border-[#6384ff] bg-[#1b2d5c] text-[#f2f6ff] shadow-[0_6px_18px_#0008]"
                                : "border-[#2c437d] bg-[#141f3d] text-[#e6eeff] hover:border-[#4c6ed4] hover:bg-[#182549]"
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                onToggleComplete(task.id);
                              }}
                              aria-label={`Toggle ${task.title}`}
                              className={`grid size-4 shrink-0 place-items-center rounded-full border p-0 ${
                                task.completed
                                  ? "border-[#44ce91] bg-[#44ce91] text-[#081510]"
                                  : "border-[#6e8be0] bg-transparent text-transparent hover:text-[#9db4ff]"
                              }`}
                            >
                              <Icon name="check" className="size-2.5! stroke-3" />
                            </button>
                            <span
                              className={`min-w-0 truncate text-[13px] font-medium ${task.completed ? "line-through opacity-75" : ""}`}
                            >
                              {task.title}
                            </span>
                            {task.priority && (
                              <Icon
                                name="flag"
                                className={`size-3! shrink-0 ${personalPriorityColor[task.priority]}`}
                              />
                            )}
                          </div>

                          <span className="shrink-0 truncate text-[12px] text-[#95b0e8] tabular-nums">
                            {compact
                              ? formatMinutes(start)
                              : formatTimeRange(start, task.estimatedMinutes)}
                          </span>
                          {style.height >= 72 && list && (
                            <span className="truncate text-[12px] text-[#7f93bd]">{list.name}</span>
                          )}

                          <div
                            onClick={(event) => event.stopPropagation()}
                            className={`absolute right-1 hidden items-center gap-px rounded-lg border border-[#33436f] bg-[#0f172c] p-px group-focus-within:flex group-hover:flex ${
                              compact ? "top-1/2 -translate-y-1/2" : "bottom-1"
                            }`}
                          >
                            <button
                              type="button"
                              title="15 minutes shorter"
                              aria-label={`Shorten ${task.title}`}
                              onClick={() => resize(Math.max(15, task.estimatedMinutes - 15))}
                              className={blockAction}
                            >
                              <Icon name="minus" className="size-3!" />
                            </button>
                            <button
                              type="button"
                              title="15 minutes longer"
                              aria-label={`Extend ${task.title}`}
                              onClick={() => resize(Math.min(240, task.estimatedMinutes + 15))}
                              className={blockAction}
                            >
                              <Icon name="plus" className="size-3!" />
                            </button>
                            <button
                              type="button"
                              title="Remove from calendar (keeps due date)"
                              aria-label={`Unschedule ${task.title}`}
                              onClick={() => onUnscheduleTask(task.id)}
                              className={blockAction}
                            >
                              <Icon name="x" className="size-3!" />
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    {isToday && nowMinutes >= gridStart && nowMinutes < endHour * 60 && (
                      <div
                        aria-hidden="true"
                        style={{ top: ((nowMinutes - gridStart) / 60) * hourHeight }}
                        className="pointer-events-none absolute inset-x-0 z-3 border-t-2 border-[#f0616d] before:absolute before:top-[-5px] before:-left-1 before:size-2 before:rounded-full before:bg-[#f0616d] before:content-['']"
                      />
                    )}

                    {quickSlot?.dateKey === dateKey && (
                      <form
                        onSubmit={(event) => {
                          event.preventDefault();
                          if (quickTitle.trim()) {
                            onQuickCreateAtSlot(dateKey, quickSlot.minutes, quickTitle.trim());
                          }
                          setQuickSlot(null);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") setQuickSlot(null);
                        }}
                        style={{
                          top: Math.min(
                            gridHeight - 84,
                            ((quickSlot.minutes - gridStart) / 60) * hourHeight,
                          ),
                        }}
                        className="absolute inset-x-1 z-4 rounded-xl border border-[#4c6ed4] bg-[#121826] p-2 shadow-[0_12px_32px_#000b]"
                      >
                        <div className="mb-1.5 flex items-center justify-between text-[12px] font-medium text-[#8ba7ff]">
                          <span>New task at {formatMinutes(quickSlot.minutes)}</span>
                          <button
                            type="button"
                            onClick={() => setQuickSlot(null)}
                            aria-label="Cancel"
                            className="grid place-items-center border-0 bg-transparent p-0 text-[#8290a5] hover:text-white"
                          >
                            <Icon name="x" className="size-3.5!" />
                          </button>
                        </div>
                        <input
                          autoFocus
                          type="text"
                          value={quickTitle}
                          maxLength={300}
                          onChange={(event) => setQuickTitle(event.target.value)}
                          placeholder="Task title"
                          aria-label="New time block title"
                          className="h-8 w-full rounded-md border border-[#2c364b] bg-[#0a0d14] px-2 text-[13px] text-white"
                        />
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {panelOpen && (
          <CalendarUnscheduled
            tasks={unscheduledTasks}
            listMap={listMap}
            selectedTaskId={selectedTaskId}
            onSelectTask={onSelectTask}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onDropTask={(event) => {
              const taskId = takeDroppedTask(event);
              const task = tasks.find((item) => item.id === taskId);
              if (task && task.scheduledStartMinutes !== null) onUnscheduleTask(task.id);
            }}
            onClose={() => setPanelOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
