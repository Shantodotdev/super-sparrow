import { addDays, subDays } from "date-fns";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { toDateKey } from "./personal-parse";
import { isTaskOverdue } from "./personal-planner";
import type {
  CalendarCommitment,
  InboxItem,
  LinkedSharedRef,
  PersonalList,
  PersonalPriority,
  PersonalSnapshot,
  PersonalTask,
  PlanProposalChange,
  RecurrenceRule,
} from "./personal-types";

const storagePrefix = "sparrow:personal:v1:";
const maxHistory = 30;

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function createInitialSnapshot(now: Date = new Date()): PersonalSnapshot {
  const today = toDateKey(now);
  const yesterday = toDateKey(subDays(now, 1));
  const tomorrow = toDateKey(addDays(now, 1));
  const inTwoDays = toDateKey(addDays(now, 2));
  const inFourDays = toDateKey(addDays(now, 4));
  const isoNow = now.toISOString();

  const lists: PersonalList[] = [
    { id: "deep-work", name: "Deep Work", color: "#5379ff" },
    { id: "engineering", name: "Engineering", color: "#4fc3f7" },
    { id: "personal", name: "Personal", color: "#44ce91" },
  ];

  const tasks: PersonalTask[] = [
    {
      id: "pt-1",
      title: "Finalize personal planning navigation & keyboard flow",
      notes:
        "Double-check narrow rail mode and make sure Activity stays removed from global and project nav.",
      completed: false,
      completedAt: null,
      important: true,
      someday: false,
      priority: "high",
      listId: "deep-work",
      tags: ["design", "frontend"],
      dueDate: today,
      scheduledDate: today,
      scheduledStartMinutes: 9 * 60 + 30,
      estimatedMinutes: 60,
      recurrence: "",
      reminderTime: "09:20",
      subtasks: [
        { id: "st-1", title: "Verify sidebar Personal / Projects / System groups", done: true },
        { id: "st-2", title: "Check calendar drag-and-drop time blocks", done: false },
        { id: "st-3", title: "Review AI daily planner preview & undo", done: false },
      ],
      linkedRef: null,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
    {
      id: "pt-2",
      title: "Review open pull requests and clear blocking findings",
      notes: "Focus on review turnaround before afternoon focus block.",
      completed: false,
      completedAt: null,
      important: true,
      someday: false,
      priority: "urgent",
      listId: "engineering",
      tags: ["review"],
      dueDate: today,
      scheduledDate: today,
      scheduledStartMinutes: 11 * 60 + 30,
      estimatedMinutes: 45,
      recurrence: "weekdays",
      reminderTime: "11:25",
      subtasks: [],
      linkedRef: null,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
    {
      id: "pt-3",
      title: "Draft OAuth consent & scope notes for remote MCP agents",
      notes: "Keep personal task scopes strictly separated from team project scopes.",
      completed: false,
      completedAt: null,
      important: false,
      someday: false,
      priority: "high",
      listId: "deep-work",
      tags: ["mcp", "architecture"],
      dueDate: inTwoDays,
      scheduledDate: today,
      scheduledStartMinutes: null,
      estimatedMinutes: 90,
      recurrence: "",
      reminderTime: null,
      subtasks: [
        { id: "st-4", title: "Compare local stdio vs remote HTTPS auth", done: false },
        { id: "st-5", title: "List revocation and consent UX states", done: false },
      ],
      linkedRef: null,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
    {
      id: "pt-4",
      title: "Follow up on yesterday's backup restore checklist",
      notes: "Verify encrypted archive rotation notes before next release.",
      completed: false,
      completedAt: null,
      important: false,
      someday: false,
      priority: "medium",
      listId: "engineering",
      tags: ["ops"],
      dueDate: yesterday,
      scheduledDate: yesterday,
      scheduledStartMinutes: null,
      estimatedMinutes: 30,
      recurrence: "",
      reminderTime: null,
      subtasks: [],
      linkedRef: null,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
    {
      id: "pt-5",
      title: "Prepare weekly engineering summary & milestone check-in",
      notes: "",
      completed: false,
      completedAt: null,
      important: false,
      someday: false,
      priority: "medium",
      listId: "engineering",
      tags: ["planning"],
      dueDate: tomorrow,
      scheduledDate: tomorrow,
      scheduledStartMinutes: 10 * 60,
      estimatedMinutes: 45,
      recurrence: "weekly",
      reminderTime: "09:45",
      subtasks: [],
      linkedRef: null,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
    {
      id: "pt-6",
      title: "Organize quick capture notes from this week",
      notes: "Sort loose thoughts into lists or convert actionable ones into shared issues.",
      completed: false,
      completedAt: null,
      important: false,
      someday: false,
      priority: "low",
      listId: "inbox",
      tags: ["triage"],
      dueDate: null,
      scheduledDate: null,
      scheduledStartMinutes: null,
      estimatedMinutes: 20,
      recurrence: "",
      reminderTime: null,
      subtasks: [],
      linkedRef: null,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
    {
      id: "pt-7",
      title: "Book dentist appointment and renew hardware security key backup",
      notes: "",
      completed: false,
      completedAt: null,
      important: false,
      someday: false,
      priority: "low",
      listId: "personal",
      tags: ["errands"],
      dueDate: inFourDays,
      scheduledDate: inTwoDays,
      scheduledStartMinutes: 16 * 60,
      estimatedMinutes: 30,
      recurrence: "",
      reminderTime: null,
      subtasks: [],
      linkedRef: null,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
    {
      id: "pt-8",
      title: "Explore custom Sand & AMOLED theme token palettes",
      notes: "Save for Phase 1 appearance polish.",
      completed: false,
      completedAt: null,
      important: false,
      someday: true,
      priority: "",
      listId: "deep-work",
      tags: ["themes", "ideas"],
      dueDate: null,
      scheduledDate: null,
      scheduledStartMinutes: null,
      estimatedMinutes: 60,
      recurrence: "",
      reminderTime: null,
      subtasks: [],
      linkedRef: null,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
  ];

  const commitments: CalendarCommitment[] = [
    {
      id: "cc-1",
      title: "Team standup & triage",
      date: today,
      startMinutes: 10 * 60 + 45,
      durationMinutes: 30,
      source: "meeting",
    },
    {
      id: "cc-2",
      title: "Design & architecture sync",
      date: today,
      startMinutes: 14 * 60,
      durationMinutes: 45,
      source: "calendar",
    },
    {
      id: "cc-3",
      title: "Weekly release check-in",
      date: tomorrow,
      startMinutes: 15 * 60,
      durationMinutes: 30,
      source: "meeting",
    },
  ];

  const inbox: InboxItem[] = [
    {
      id: "in-1",
      kind: "agent_done",
      title: "Antigravity finished drafting Phase 1 frontend workspace layout",
      subtitle:
        "Personal Issues, Calendar time blocking, and sidebar navigation are ready for review.",
      source: "Antigravity",
      timestamp: "Just now",
      read: false,
      resolved: false,
      snoozedUntil: null,
      priority: "high",
      targetPath: "/personal",
    },
    {
      id: "in-2",
      kind: "review_request",
      title: "PR review requested on workspace navigation update",
      subtitle: "Check responsive icon rail and keyboard shortcuts before merging.",
      source: "GitHub",
      timestamp: "25m ago",
      read: false,
      resolved: false,
      snoozedUntil: null,
      priority: "high",
    },
    {
      id: "in-3",
      kind: "finding",
      title: "Blocking finding awaiting decision: scope isolation on personal routes",
      subtitle: "Confirm personal tasks stay excluded from shared search and event streams.",
      source: "Claude Code",
      timestamp: "1h ago",
      read: false,
      resolved: false,
      snoozedUntil: null,
      priority: "urgent",
    },
    {
      id: "in-4",
      kind: "overdue",
      title: "Overdue personal task: Follow up on yesterday's backup restore checklist",
      subtitle: "Scheduled for yesterday · 30m estimated",
      source: "Personal Planner",
      timestamp: "Today",
      read: false,
      resolved: false,
      snoozedUntil: null,
      priority: "normal",
      targetPath: "/personal",
    },
    {
      id: "in-5",
      kind: "agent_blocker",
      title: "Codex needs decision on open-source license choice before release docs",
      subtitle: "Compare Apache-2.0, MIT, and AGPL-3.0 in issue #12.",
      source: "Codex",
      timestamp: "3h ago",
      read: true,
      resolved: false,
      snoozedUntil: null,
      priority: "normal",
    },
  ];

  return { tasks, lists, commitments, inbox };
}

function loadSnapshot(actorId: string): PersonalSnapshot {
  if (typeof window === "undefined") return createInitialSnapshot();
  try {
    const raw = window.localStorage.getItem(`${storagePrefix}${actorId}`);
    if (!raw) return createInitialSnapshot();
    const parsed = JSON.parse(raw) as Partial<PersonalSnapshot>;
    if (!Array.isArray(parsed.tasks) || !Array.isArray(parsed.lists)) {
      return createInitialSnapshot();
    }
    const fallback = createInitialSnapshot();
    return {
      tasks: parsed.tasks,
      lists: parsed.lists,
      commitments: Array.isArray(parsed.commitments) ? parsed.commitments : fallback.commitments,
      inbox: Array.isArray(parsed.inbox) ? parsed.inbox : fallback.inbox,
    };
  } catch {
    return createInitialSnapshot();
  }
}

export type NewPersonalTaskInput = {
  title: string;
  notes?: string;
  important?: boolean;
  someday?: boolean;
  priority?: PersonalPriority;
  listId?: string;
  tags?: string[];
  dueDate?: string | null;
  scheduledDate?: string | null;
  scheduledStartMinutes?: number | null;
  estimatedMinutes?: number;
  recurrence?: RecurrenceRule;
  reminderTime?: string | null;
  linkedRef?: LinkedSharedRef | null;
};

type PersonalStoreValue = {
  tasks: PersonalTask[];
  lists: PersonalList[];
  commitments: CalendarCommitment[];
  inbox: InboxItem[];
  canUndo: boolean;
  canRedo: boolean;
  lastActionLabel: string | null;
  undo: () => void;
  redo: () => void;
  addTask: (input: NewPersonalTaskInput) => PersonalTask;
  updateTask: (
    id: string,
    patch: Partial<Omit<PersonalTask, "id" | "createdAt">>,
    label?: string,
  ) => void;
  toggleComplete: (id: string) => void;
  toggleImportant: (id: string) => void;
  deleteTask: (id: string) => void;
  addSubtask: (taskId: string, title: string) => void;
  toggleSubtask: (taskId: string, subtaskId: string) => void;
  deleteSubtask: (taskId: string, subtaskId: string) => void;
  scheduleTask: (
    taskId: string,
    date: string,
    startMinutes: number | null,
    estimatedMinutes?: number,
  ) => void;
  unscheduleTask: (taskId: string) => void;
  applyPlanProposal: (changes: PlanProposalChange[]) => void;
  moveUnfinishedToToday: () => number;
  addList: (name: string, color: string) => PersonalList;
  deleteList: (id: string) => void;
  markInboxRead: (id: string, read?: boolean) => void;
  markAllInboxRead: () => void;
  toggleInboxResolved: (id: string) => void;
  snoozeInboxItem: (id: string, label: string | null) => void;
};

const PersonalContext = createContext<PersonalStoreValue | null>(null);

type HistoryState = {
  past: PersonalSnapshot[];
  present: PersonalSnapshot;
  future: PersonalSnapshot[];
  lastActionLabel: string | null;
};

/**
 * Owner-scoped local store for Personal Issues, Calendar time blocks, and Actionable Inbox.
 * Persists per signed-in person in localStorage until backend personal endpoints are added.
 */
export function PersonalProvider({ actorId, children }: { actorId: string; children: ReactNode }) {
  const [history, setHistory] = useState<HistoryState>(() => ({
    past: [],
    present: loadSnapshot(actorId),
    future: [],
    lastActionLabel: null,
  }));

  useEffect(() => {
    setHistory({
      past: [],
      present: loadSnapshot(actorId),
      future: [],
      lastActionLabel: null,
    });
  }, [actorId]);

  useEffect(() => {
    try {
      window.localStorage.setItem(`${storagePrefix}${actorId}`, JSON.stringify(history.present));
    } catch {
      // Blocked storage keeps state in memory for the current session.
    }
  }, [actorId, history.present]);

  const commit = useCallback(
    (updater: (current: PersonalSnapshot) => PersonalSnapshot, label: string) => {
      setHistory((state) => {
        const next = updater(state.present);
        if (next === state.present) return state;
        return {
          past: [...state.past.slice(-(maxHistory - 1)), state.present],
          present: next,
          future: [],
          lastActionLabel: label,
        };
      });
    },
    [],
  );

  const undo = useCallback(() => {
    setHistory((state) => {
      const previous = state.past.at(-1);
      if (!previous) return state;
      return {
        past: state.past.slice(0, -1),
        present: previous,
        future: [state.present, ...state.future],
        lastActionLabel: "Undid last change",
      };
    });
  }, []);

  const redo = useCallback(() => {
    setHistory((state) => {
      const next = state.future[0];
      if (!next) return state;
      return {
        past: [...state.past, state.present],
        present: next,
        future: state.future.slice(1),
        lastActionLabel: "Redid change",
      };
    });
  }, []);

  const addTask = useCallback(
    (input: NewPersonalTaskInput): PersonalTask => {
      const now = new Date().toISOString();
      const task: PersonalTask = {
        id: makeId("pt"),
        title: input.title.trim(),
        notes: input.notes ?? "",
        completed: false,
        completedAt: null,
        important: input.important ?? false,
        someday: input.someday ?? false,
        priority: input.priority ?? "",
        listId: input.listId ?? "inbox",
        tags: input.tags ?? [],
        dueDate: input.dueDate ?? null,
        scheduledDate: input.scheduledDate ?? null,
        scheduledStartMinutes: input.scheduledStartMinutes ?? null,
        estimatedMinutes: input.estimatedMinutes ?? 30,
        recurrence: input.recurrence ?? "",
        reminderTime: input.reminderTime ?? null,
        subtasks: [],
        linkedRef: input.linkedRef ?? null,
        createdAt: now,
        updatedAt: now,
      };
      commit((s) => ({ ...s, tasks: [task, ...s.tasks] }), `Added "${task.title}"`);
      return task;
    },
    [commit],
  );

  const updateTask = useCallback(
    (
      id: string,
      patch: Partial<Omit<PersonalTask, "id" | "createdAt">>,
      label = "Updated task",
    ) => {
      const now = new Date().toISOString();
      commit(
        (s) => ({
          ...s,
          tasks: s.tasks.map((task) =>
            task.id === id ? { ...task, ...patch, updatedAt: now } : task,
          ),
        }),
        label,
      );
    },
    [commit],
  );

  const toggleComplete = useCallback(
    (id: string) => {
      const now = new Date().toISOString();
      commit(
        (s) => ({
          ...s,
          tasks: s.tasks.map((task) => {
            if (task.id !== id) return task;
            const completed = !task.completed;
            return {
              ...task,
              completed,
              completedAt: completed ? now : null,
              updatedAt: now,
            };
          }),
        }),
        "Toggled completion",
      );
    },
    [commit],
  );

  const toggleImportant = useCallback(
    (id: string) => {
      const now = new Date().toISOString();
      commit(
        (s) => ({
          ...s,
          tasks: s.tasks.map((task) =>
            task.id === id ? { ...task, important: !task.important, updatedAt: now } : task,
          ),
        }),
        "Updated importance",
      );
    },
    [commit],
  );

  const deleteTask = useCallback(
    (id: string) => {
      commit((s) => ({ ...s, tasks: s.tasks.filter((task) => task.id !== id) }), "Deleted task");
    },
    [commit],
  );

  const addSubtask = useCallback(
    (taskId: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      const now = new Date().toISOString();
      commit(
        (s) => ({
          ...s,
          tasks: s.tasks.map((task) =>
            task.id === taskId
              ? {
                  ...task,
                  subtasks: [...task.subtasks, { id: makeId("st"), title: trimmed, done: false }],
                  updatedAt: now,
                }
              : task,
          ),
        }),
        "Added subtask",
      );
    },
    [commit],
  );

  const toggleSubtask = useCallback(
    (taskId: string, subtaskId: string) => {
      const now = new Date().toISOString();
      commit(
        (s) => ({
          ...s,
          tasks: s.tasks.map((task) =>
            task.id === taskId
              ? {
                  ...task,
                  subtasks: task.subtasks.map((sub) =>
                    sub.id === subtaskId ? { ...sub, done: !sub.done } : sub,
                  ),
                  updatedAt: now,
                }
              : task,
          ),
        }),
        "Updated subtask",
      );
    },
    [commit],
  );

  const deleteSubtask = useCallback(
    (taskId: string, subtaskId: string) => {
      const now = new Date().toISOString();
      commit(
        (s) => ({
          ...s,
          tasks: s.tasks.map((task) =>
            task.id === taskId
              ? {
                  ...task,
                  subtasks: task.subtasks.filter((sub) => sub.id !== subtaskId),
                  updatedAt: now,
                }
              : task,
          ),
        }),
        "Removed subtask",
      );
    },
    [commit],
  );

  const scheduleTask = useCallback(
    (taskId: string, date: string, startMinutes: number | null, estimatedMinutes?: number) => {
      const now = new Date().toISOString();
      commit(
        (s) => ({
          ...s,
          tasks: s.tasks.map((task) =>
            task.id === taskId
              ? {
                  ...task,
                  someday: false,
                  scheduledDate: date,
                  scheduledStartMinutes: startMinutes,
                  estimatedMinutes: estimatedMinutes ?? task.estimatedMinutes,
                  updatedAt: now,
                }
              : task,
          ),
        }),
        "Scheduled task",
      );
    },
    [commit],
  );

  const unscheduleTask = useCallback(
    (taskId: string) => {
      const now = new Date().toISOString();
      commit(
        (s) => ({
          ...s,
          tasks: s.tasks.map((task) =>
            task.id === taskId
              ? {
                  ...task,
                  scheduledDate: null,
                  scheduledStartMinutes: null,
                  updatedAt: now,
                }
              : task,
          ),
        }),
        "Unscheduled task",
      );
    },
    [commit],
  );

  const applyPlanProposal = useCallback(
    (changes: PlanProposalChange[]) => {
      if (!changes.length) return;
      const byId = new Map(changes.map((c) => [c.taskId, c]));
      const now = new Date().toISOString();
      commit(
        (s) => ({
          ...s,
          tasks: s.tasks.map((task) => {
            const change = byId.get(task.id);
            if (!change) return task;
            return {
              ...task,
              someday: false,
              scheduledDate: change.toDate,
              scheduledStartMinutes: change.toStartMinutes,
              estimatedMinutes: change.durationMinutes,
              updatedAt: now,
            };
          }),
        }),
        `Applied daily plan (${changes.length} ${changes.length === 1 ? "block" : "blocks"})`,
      );
    },
    [commit],
  );

  const moveUnfinishedToToday = useCallback((): number => {
    const todayKey = toDateKey(new Date());
    const overdueIds = history.present.tasks
      .filter((task) => isTaskOverdue(task, todayKey))
      .map((task) => task.id);
    if (!overdueIds.length) return 0;
    const set = new Set(overdueIds);
    const now = new Date().toISOString();
    commit(
      (s) => ({
        ...s,
        tasks: s.tasks.map((task) =>
          set.has(task.id)
            ? {
                ...task,
                someday: false,
                scheduledDate: todayKey,
                scheduledStartMinutes: null,
                updatedAt: now,
              }
            : task,
        ),
      }),
      `Moved ${overdueIds.length} unfinished ${overdueIds.length === 1 ? "task" : "tasks"} to Today`,
    );
    return overdueIds.length;
  }, [commit, history.present.tasks]);

  const addList = useCallback(
    (name: string, color: string): PersonalList => {
      const list: PersonalList = { id: makeId("list"), name: name.trim(), color };
      commit((s) => ({ ...s, lists: [...s.lists, list] }), `Created list "${list.name}"`);
      return list;
    },
    [commit],
  );

  const deleteList = useCallback(
    (id: string) => {
      commit(
        (s) => ({
          ...s,
          lists: s.lists.filter((list) => list.id !== id),
          tasks: s.tasks.map((task) => (task.listId === id ? { ...task, listId: "inbox" } : task)),
        }),
        "Deleted list",
      );
    },
    [commit],
  );

  const markInboxRead = useCallback(
    (id: string, read = true) => {
      commit(
        (s) => ({
          ...s,
          inbox: s.inbox.map((item) => (item.id === id ? { ...item, read } : item)),
        }),
        read ? "Marked read" : "Marked unread",
      );
    },
    [commit],
  );

  const markAllInboxRead = useCallback(() => {
    commit(
      (s) => ({
        ...s,
        inbox: s.inbox.map((item) => ({ ...item, read: true })),
      }),
      "Marked all read",
    );
  }, [commit]);

  const toggleInboxResolved = useCallback(
    (id: string) => {
      commit(
        (s) => ({
          ...s,
          inbox: s.inbox.map((item) =>
            item.id === id
              ? { ...item, resolved: !item.resolved, read: true, snoozedUntil: null }
              : item,
          ),
        }),
        "Updated inbox item",
      );
    },
    [commit],
  );

  const snoozeInboxItem = useCallback(
    (id: string, label: string | null) => {
      commit(
        (s) => ({
          ...s,
          inbox: s.inbox.map((item) =>
            item.id === id ? { ...item, snoozedUntil: label, read: true } : item,
          ),
        }),
        label ? `Snoozed until ${label}` : "Unsnoozed item",
      );
    },
    [commit],
  );

  const value = useMemo<PersonalStoreValue>(
    () => ({
      tasks: history.present.tasks,
      lists: history.present.lists,
      commitments: history.present.commitments,
      inbox: history.present.inbox,
      canUndo: history.past.length > 0,
      canRedo: history.future.length > 0,
      lastActionLabel: history.lastActionLabel,
      undo,
      redo,
      addTask,
      updateTask,
      toggleComplete,
      toggleImportant,
      deleteTask,
      addSubtask,
      toggleSubtask,
      deleteSubtask,
      scheduleTask,
      unscheduleTask,
      applyPlanProposal,
      moveUnfinishedToToday,
      addList,
      deleteList,
      markInboxRead,
      markAllInboxRead,
      toggleInboxResolved,
      snoozeInboxItem,
    }),
    [
      history,
      undo,
      redo,
      addTask,
      updateTask,
      toggleComplete,
      toggleImportant,
      deleteTask,
      addSubtask,
      toggleSubtask,
      deleteSubtask,
      scheduleTask,
      unscheduleTask,
      applyPlanProposal,
      moveUnfinishedToToday,
      addList,
      deleteList,
      markInboxRead,
      markAllInboxRead,
      toggleInboxResolved,
      snoozeInboxItem,
    ],
  );

  return <PersonalContext.Provider value={value}>{children}</PersonalContext.Provider>;
}

/** Reads the signed-in person's private planning store. */
export function usePersonalStore(): PersonalStoreValue {
  const ctx = useContext(PersonalContext);
  if (!ctx) throw new Error("usePersonalStore must be used inside PersonalProvider");
  return ctx;
}
