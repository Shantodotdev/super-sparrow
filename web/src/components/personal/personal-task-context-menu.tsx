import { addDays } from "date-fns";
import { useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import {
  issuePriorities,
  issuePriorityColor,
  issuePriorityIcon,
  issuePriorityLabel,
  statusIcon,
  statusIconColor,
} from "../../lib/issue-status";
import { toDateKey } from "../../lib/personal-parse";
import { usePersonalStore } from "../../lib/personal-store";
import type { PersonalPriority, PersonalTask } from "../../lib/personal-types";
import { Icon } from "../icon";
import { ContextMenuShell, Item, Parent } from "../issue-context-menu";
import { useToast } from "../toast";

type MenuTarget = { taskId: string; x: number; y: number };

/** Opens a menu of a personal task's properties on right-click, like the one on issue rows. */
export function usePersonalTaskContextMenu() {
  const [target, setTarget] = useState<MenuTarget>();

  const open = (task: PersonalTask) => (event: MouseEvent) => {
    event.preventDefault();
    setTarget({ taskId: task.id, x: event.clientX, y: event.clientY });
  };

  const menu = target
    ? createPortal(
        <PersonalTaskContextMenu
          key={`${target.taskId}:${target.x}:${target.y}`}
          target={target}
          onClose={() => setTarget(undefined)}
        />,
        document.body,
      )
    : null;

  return { open, menu };
}

/** Lists one task's properties as pickers; each choice is saved at once and can be undone. */
function PersonalTaskContextMenu({ target, onClose }: { target: MenuTarget; onClose: () => void }) {
  const store = usePersonalStore();
  const { notify } = useToast();

  const task = store.tasks.find((item) => item.id === target.taskId);
  if (!task) return null;

  const today = new Date();
  const dates = [
    { label: "Today", icon: "sun" as const, value: toDateKey(today) },
    { label: "Tomorrow", icon: "sunrise" as const, value: toDateKey(addDays(today, 1)) },
    { label: "Next week", icon: "calendar-days" as const, value: toDateKey(addDays(today, 7)) },
  ];
  const lists = [{ id: "inbox", name: "No list", color: "#8290a5" }, ...store.lists];
  const status = task.completed ? "done" : "todo";

  return (
    <ContextMenuShell
      label={`Actions for ${task.title}`}
      x={target.x}
      y={target.y}
      onClose={onClose}
    >
      {({ onClose: close, openSub, setOpenSub }) => {
        const choose = (change: () => void) => {
          change();
          close();
        };

        return (
          <>
            <Parent
              id="status"
              label="Status"
              icon={<Icon name={statusIcon[status]} className={statusIconColor[status]} />}
              openSub={openSub}
              setOpenSub={setOpenSub}
            >
              {(["todo", "done"] as const).map((value) => (
                <Item
                  key={value}
                  label={value === "done" ? "Done" : "To do"}
                  icon={<Icon name={statusIcon[value]} className={statusIconColor[value]} />}
                  checked={status === value}
                  onSelect={() =>
                    choose(() => {
                      if (value !== status) store.toggleComplete(task.id);
                    })
                  }
                />
              ))}
            </Parent>
            <Parent
              id="priority"
              label="Priority"
              icon={
                <Icon
                  name={issuePriorityIcon[task.priority]}
                  className={issuePriorityColor[task.priority]}
                />
              }
              openSub={openSub}
              setOpenSub={setOpenSub}
            >
              {(["", ...issuePriorities] as PersonalPriority[]).map((priority) => (
                <Item
                  key={priority || "none"}
                  label={issuePriorityLabel[priority]}
                  icon={
                    <Icon
                      name={issuePriorityIcon[priority]}
                      className={issuePriorityColor[priority]}
                    />
                  }
                  checked={task.priority === priority}
                  onSelect={() =>
                    choose(() => store.updateTask(task.id, { priority }, "Updated priority"))
                  }
                />
              ))}
            </Parent>
            <Parent
              id="list"
              label="List"
              icon={<Icon name="folder" className="text-[#95a6bd]" />}
              detail={lists.find((list) => list.id === task.listId)?.name}
              openSub={openSub}
              setOpenSub={setOpenSub}
            >
              {lists.map((list) => (
                <Item
                  key={list.id}
                  label={list.name}
                  icon={
                    <span
                      aria-hidden="true"
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: list.color }}
                    />
                  }
                  checked={task.listId === list.id}
                  onSelect={() =>
                    choose(() => store.updateTask(task.id, { listId: list.id }, "Moved to list"))
                  }
                />
              ))}
            </Parent>
            <Parent
              id="schedule"
              label="Schedule"
              icon={<Icon name="calendar" className="text-[#95a6bd]" />}
              openSub={openSub}
              setOpenSub={setOpenSub}
            >
              {dates.map((date) => (
                <Item
                  key={date.label}
                  label={date.label}
                  icon={<Icon name={date.icon} className="text-[#95a6bd]" />}
                  checked={task.scheduledDate === date.value}
                  onSelect={() =>
                    choose(() =>
                      store.scheduleTask(task.id, date.value, task.scheduledStartMinutes),
                    )
                  }
                />
              ))}
              <Item
                label="Unschedule"
                icon={<Icon name="x" className="text-[#95a6bd]" />}
                disabled={!task.scheduledDate}
                onSelect={() => choose(() => store.unscheduleTask(task.id))}
              />
            </Parent>
            <Parent
              id="due"
              label="Due date"
              icon={<Icon name="clock" className="text-[#95a6bd]" />}
              detail={task.dueDate?.slice(5)}
              openSub={openSub}
              setOpenSub={setOpenSub}
            >
              {dates.map((date) => (
                <Item
                  key={date.label}
                  label={date.label}
                  icon={<Icon name={date.icon} className="text-[#95a6bd]" />}
                  checked={task.dueDate === date.value}
                  onSelect={() =>
                    choose(() =>
                      store.updateTask(task.id, { dueDate: date.value }, "Updated due date"),
                    )
                  }
                />
              ))}
              <Item
                label="No due date"
                icon={<Icon name="x" className="text-[#95a6bd]" />}
                checked={!task.dueDate}
                onSelect={() =>
                  choose(() => store.updateTask(task.id, { dueDate: null }, "Cleared due date"))
                }
              />
            </Parent>
            <Item
              label={task.important ? "Unstar" : "Star"}
              icon={<Icon name="star" className="text-[#f2c464]" />}
              onSelect={() => choose(() => store.toggleImportant(task.id))}
              onHover={() => setOpenSub(undefined)}
            />
            <div role="separator" className="mx-1 my-1 h-px shrink-0 bg-[#2c323c]" />
            <Item
              label="Copy title"
              icon={<Icon name="copy" className="text-[#95a6bd]" />}
              onSelect={() => {
                void navigator.clipboard.writeText(task.title).then(
                  () => notify("Copied title"),
                  () => notify("Could not copy to the clipboard"),
                );
                close();
              }}
              onHover={() => setOpenSub(undefined)}
            />
            <Item
              label="Delete"
              icon={<Icon name="trash-2" className="text-[#f08080]" />}
              onSelect={() =>
                choose(() => {
                  store.deleteTask(task.id);
                  notify("Deleted personal task");
                })
              }
              onHover={() => setOpenSub(undefined)}
            />
          </>
        );
      }}
    </ContextMenuShell>
  );
}
