import { format, parseISO } from "date-fns";
import { useState, type DragEvent } from "react";
import { formatDuration } from "../../lib/personal-parse";
import type { PersonalList, PersonalTask } from "../../lib/personal-types";
import { Icon } from "../icon";
import { Input } from "../input";
import { RowsSkeleton } from "../skeleton";

type CalendarUnscheduledProps = {
  tasks: PersonalTask[];
  loading: boolean;
  listMap: Map<string, PersonalList>;
  selectedTaskId: string | null;
  onSelectTask: (id: string) => void;
  onDragStart: (event: DragEvent, taskId: string) => void;
  onDragEnd: () => void;
  onDropTask: (event: DragEvent) => void;
  onClose: () => void;
};

/** Side panel of open tasks without a time block; dropping a block here unschedules it. */
export function CalendarUnscheduled({
  tasks,
  loading,
  listMap,
  selectedTaskId,
  onSelectTask,
  onDragStart,
  onDragEnd,
  onDropTask,
  onClose,
}: CalendarUnscheduledProps) {
  const [filter, setFilter] = useState("");

  const query = filter.trim().toLowerCase();
  const visible = query ? tasks.filter((task) => task.title.toLowerCase().includes(query)) : tasks;

  return (
    <aside
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDropTask}
      className="flex w-[300px] shrink-0 flex-col border-l border-[#1f242d] bg-[#0a0c10] max-[920px]:max-h-64 max-[920px]:w-full max-[920px]:border-t max-[920px]:border-l-0"
    >
      <div className="border-b border-[#1b2029] px-4 py-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-[#dce4f2]">
            Unscheduled{" "}
            <span className="text-[13px] font-medium text-[#8290a5]">{tasks.length}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Hide unscheduled tasks"
            className="grid size-7 place-items-center rounded-full border-0 bg-transparent text-[#8290a5] hover:bg-[#1c212c] hover:text-white"
          >
            <Icon name="x" className="size-4!" />
          </button>
        </div>
        <div className="mt-3">
          <Input
            type="text"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Search tasks"
            aria-label="Filter unscheduled tasks"
            className="h-10 w-full rounded-full"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {loading ? (
          <RowsSkeleton label="Loading tasks" rows={5} />
        ) : visible.length === 0 ? (
          <p className="px-2 py-8 text-center text-[13px] text-[#7c8ba0]">
            {query ? "No tasks match your search." : "Every open task has a time block."}
          </p>
        ) : (
          visible.map((task) => {
            const list = listMap.get(task.listId);

            return (
              <div
                key={task.id}
                draggable
                onDragStart={(event) => onDragStart(event, task.id)}
                onDragEnd={onDragEnd}
                onClick={() => onSelectTask(task.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelectTask(task.id);
                  }
                }}
                className={`flex cursor-grab items-start gap-2 rounded-xl border p-3 transition-colors active:cursor-grabbing ${
                  selectedTaskId === task.id
                    ? "border-[#4161c4] bg-[#131926]"
                    : "border-[#212733] bg-[#101319] hover:border-[#343d4e] hover:bg-[#131720]"
                }`}
              >
                <Icon name="grip-vertical" className="mt-0.5 size-4! shrink-0 text-[#5d6b80]" />

                <div className="min-w-0 flex-1">
                  <div className="line-clamp-2 text-[14px] leading-[1.35] font-medium text-[#eef0f5]">
                    {task.title}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[#95a4ba]">
                    <span className="inline-flex items-center gap-1">
                      <Icon name="clock" className="size-3!" />
                      {formatDuration(task.estimatedMinutes)}
                    </span>
                    {task.dueDate && (
                      <span className="inline-flex items-center gap-1 text-[#f2c464]">
                        <Icon name="flag" className="size-3!" />
                        {format(parseISO(task.dueDate), "MMM d")}
                      </span>
                    )}
                    {list && (
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="size-1.5 rounded-full"
                          style={{ backgroundColor: list.color }}
                        />
                        {list.name}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
