import { useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays } from "date-fns";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { fetchPersonalWorkspace, sendPersonalChanges } from "../queries/personal";
import { useToast } from "../components/toast";
import {
  applyChanges,
  hasChanges,
  invertChanges,
  mergeChanges,
  noChanges,
  type PersonalChanges,
} from "./personal-changes";
import { toDateKey } from "./personal-parse";
import { isTaskOverdue } from "./personal-planner";
import type {
  CalendarCommitment,
  InboxItem,
  PersonalList,
  PersonalPriority,
  PersonalTask,
  PersonalWorkspace,
  PlanProposalChange,
} from "./personal-types";

const inboxStoragePrefix = "sparrow:personal-inbox:v1:";
const maxHistory = 30;
const saveDelay = 300;

/** Sample calendar entries and inbox items, shown until those features have a backend. */
function createSamples(now: Date = new Date()) {
  const today = toDateKey(now);
  const tomorrow = toDateKey(addDays(now, 1));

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

  return { commitments, inbox };
}

function loadInbox(actorId: string, samples: InboxItem[]): InboxItem[] {
  try {
    const raw = window.localStorage.getItem(`${inboxStoragePrefix}${actorId}`);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? (parsed as InboxItem[]) : samples;
  } catch {
    return samples;
  }
}

export type NewPersonalTaskInput = {
  title: string;
  notes?: string;
  important?: boolean;
  priority?: PersonalPriority;
  listId?: string;
  dueDate?: string | null;
  scheduledDate?: string | null;
  scheduledStartMinutes?: number | null;
  estimatedMinutes?: number;
};

type PersonalStoreValue = {
  tasks: PersonalTask[];
  lists: PersonalList[];
  commitments: CalendarCommitment[];
  inbox: InboxItem[];
  /** True until the tracker has loaded from the server; edits are ignored until then. */
  loading: boolean;
  error: Error | null;
  reload: () => void;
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

type HistoryEntry = { changes: PersonalChanges; inverse: PersonalChanges };

type HistoryState = {
  past: HistoryEntry[];
  future: HistoryEntry[];
  lastActionLabel: string | null;
};

const emptyHistory: HistoryState = { past: [], future: [], lastActionLabel: null };
const emptyWorkspace: PersonalWorkspace = { tasks: [], lists: [] };

/**
 * The signed-in person's personal tasks, kept on the server. Edits show at once and are saved in
 * order, one request at a time; edits made while waiting are combined. Mount it with the person's
 * ID as its key, so nothing carries over between accounts.
 */
export function PersonalProvider({ actorId, children }: { actorId: string; children: ReactNode }) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const queryKey = useMemo(() => ["personal", actorId], [actorId]);

  const pending = useRef<PersonalChanges>(noChanges);
  const sending = useRef<PersonalChanges>(noChanges);
  const timer = useRef<number | undefined>(undefined);
  const historyRef = useRef<HistoryState>(emptyHistory);
  const [history, setHistory] = useState<HistoryState>(emptyHistory);

  const workspaceQuery = useQuery({
    queryKey,
    // Unsaved edits are replayed over what the server returns, so a refresh never hides them.
    queryFn: async () => {
      const workspace = await fetchPersonalWorkspace();
      return applyChanges(applyChanges(workspace, sending.current), pending.current);
    },
    staleTime: 15_000,
    refetchOnWindowFocus: "always",
  });
  const workspace = workspaceQuery.data ?? emptyWorkspace;

  const updateHistory = useCallback((next: HistoryState) => {
    historyRef.current = next;
    setHistory(next);
  }, []);

  const flush = useCallback(
    async (closing = false) => {
      window.clearTimeout(timer.current);
      if (hasChanges(sending.current) && !closing) return;

      // A title being retyped can be empty for a moment; it is sent once it has text again.
      const changes = {
        ...pending.current,
        putTasks: pending.current.putTasks.filter((task) => task.title.trim()),
      };
      pending.current = noChanges;
      if (!hasChanges(changes)) return;
      sending.current = changes;

      try {
        await sendPersonalChanges(changes, closing);
        sending.current = noChanges;
        await queryClient.cancelQueries({ queryKey });
        if (hasChanges(pending.current)) void flush();
      } catch (error) {
        // The screen no longer matches the server, so drop the unsaved edits and reload.
        sending.current = noChanges;
        pending.current = noChanges;
        updateHistory(emptyHistory);
        notify(`Could not save: ${error instanceof Error ? error.message : "request failed"}`);
        void queryClient.invalidateQueries({ queryKey });
      }
    },
    [notify, queryClient, queryKey, updateHistory],
  );

  useEffect(() => {
    const saveNow = () => void flush(true);
    window.addEventListener("pagehide", saveNow);
    return () => {
      window.removeEventListener("pagehide", saveNow);
      saveNow();
    };
  }, [flush]);

  const read = useCallback(
    () => queryClient.getQueryData<PersonalWorkspace>(queryKey),
    [queryClient, queryKey],
  );

  /** Shows changes at once and queues them to be saved. */
  const save = useCallback(
    (changes: PersonalChanges) => {
      void queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<PersonalWorkspace>(queryKey, (current) =>
        current ? applyChanges(current, changes) : current,
      );
      pending.current = mergeChanges(pending.current, changes);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), saveDelay);
    },
    [flush, queryClient, queryKey],
  );

  /** Saves an edit that can be undone. */
  const commit = useCallback(
    (changes: Partial<PersonalChanges>, label: string) => {
      const current = read();
      const complete = { ...noChanges, ...changes };
      if (!current || !hasChanges(complete)) return;

      const entry = { changes: complete, inverse: invertChanges(current, complete) };
      save(complete);
      updateHistory({
        past: [...historyRef.current.past.slice(-(maxHistory - 1)), entry],
        future: [],
        lastActionLabel: label,
      });
    },
    [read, save, updateHistory],
  );

  const undo = useCallback(() => {
    const { past, future } = historyRef.current;
    const entry = past.at(-1);
    if (!entry) return;
    save(entry.inverse);
    updateHistory({
      past: past.slice(0, -1),
      future: [entry, ...future],
      lastActionLabel: "Undid last change",
    });
  }, [save, updateHistory]);

  const redo = useCallback(() => {
    const { past, future } = historyRef.current;
    const entry = future[0];
    if (!entry) return;
    save(entry.changes);
    updateHistory({
      past: [...past, entry],
      future: future.slice(1),
      lastActionLabel: "Redid change",
    });
  }, [save, updateHistory]);

  /** Commits new versions of the tasks `change` returns for the matching IDs. */
  const editTasks = useCallback(
    (ids: string[], change: (task: PersonalTask) => Partial<PersonalTask>, label: string) => {
      const now = new Date().toISOString();
      const wanted = new Set(ids);
      const putTasks = (read()?.tasks ?? [])
        .filter((task) => wanted.has(task.id))
        .map((task) => ({ ...task, ...change(task), updatedAt: now }));
      commit({ putTasks }, label);
    },
    [commit, read],
  );

  const addTask = useCallback(
    (input: NewPersonalTaskInput): PersonalTask => {
      const now = new Date().toISOString();
      const task: PersonalTask = {
        id: crypto.randomUUID(),
        title: input.title.trim(),
        notes: input.notes ?? "",
        completed: false,
        completedAt: null,
        important: input.important ?? false,
        priority: input.priority ?? "",
        listId: input.listId ?? "inbox",
        dueDate: input.dueDate ?? null,
        scheduledDate: input.scheduledDate ?? null,
        scheduledStartMinutes: input.scheduledStartMinutes ?? null,
        estimatedMinutes: input.estimatedMinutes ?? 30,
        subtasks: [],
        createdAt: now,
        updatedAt: now,
      };
      commit({ putTasks: [task] }, `Added "${task.title}"`);
      return task;
    },
    [commit],
  );

  const updateTask = useCallback(
    (id: string, patch: Partial<Omit<PersonalTask, "id" | "createdAt">>, label = "Updated task") =>
      editTasks([id], () => patch, label),
    [editTasks],
  );

  const toggleComplete = useCallback(
    (id: string) =>
      editTasks(
        [id],
        (task) => ({
          completed: !task.completed,
          completedAt: task.completed ? null : new Date().toISOString(),
        }),
        "Toggled completion",
      ),
    [editTasks],
  );

  const toggleImportant = useCallback(
    (id: string) =>
      editTasks([id], (task) => ({ important: !task.important }), "Updated importance"),
    [editTasks],
  );

  const deleteTask = useCallback(
    (id: string) => commit({ deleteTasks: [id] }, "Deleted task"),
    [commit],
  );

  const addSubtask = useCallback(
    (taskId: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      const subtask = { id: crypto.randomUUID(), title: trimmed, done: false };
      editTasks([taskId], (task) => ({ subtasks: [...task.subtasks, subtask] }), "Added subtask");
    },
    [editTasks],
  );

  const toggleSubtask = useCallback(
    (taskId: string, subtaskId: string) =>
      editTasks(
        [taskId],
        (task) => ({
          subtasks: task.subtasks.map((sub) =>
            sub.id === subtaskId ? { ...sub, done: !sub.done } : sub,
          ),
        }),
        "Updated subtask",
      ),
    [editTasks],
  );

  const deleteSubtask = useCallback(
    (taskId: string, subtaskId: string) =>
      editTasks(
        [taskId],
        (task) => ({ subtasks: task.subtasks.filter((sub) => sub.id !== subtaskId) }),
        "Removed subtask",
      ),
    [editTasks],
  );

  const scheduleTask = useCallback(
    (taskId: string, date: string, startMinutes: number | null, estimatedMinutes?: number) =>
      editTasks(
        [taskId],
        (task) => ({
          scheduledDate: date,
          scheduledStartMinutes: startMinutes,
          estimatedMinutes: estimatedMinutes ?? task.estimatedMinutes,
        }),
        "Scheduled task",
      ),
    [editTasks],
  );

  const unscheduleTask = useCallback(
    (taskId: string) =>
      editTasks(
        [taskId],
        () => ({ scheduledDate: null, scheduledStartMinutes: null }),
        "Unscheduled task",
      ),
    [editTasks],
  );

  const applyPlanProposal = useCallback(
    (changes: PlanProposalChange[]) => {
      const byId = new Map(changes.map((change) => [change.taskId, change]));
      editTasks(
        [...byId.keys()],
        (task) => {
          const change = byId.get(task.id)!;
          return {
            scheduledDate: change.toDate,
            scheduledStartMinutes: change.toStartMinutes,
            estimatedMinutes: change.durationMinutes,
          };
        },
        `Applied daily plan (${changes.length} ${changes.length === 1 ? "block" : "blocks"})`,
      );
    },
    [editTasks],
  );

  const moveUnfinishedToToday = useCallback((): number => {
    const todayKey = toDateKey(new Date());
    const overdueIds = (read()?.tasks ?? [])
      .filter((task) => isTaskOverdue(task, todayKey))
      .map((task) => task.id);
    editTasks(
      overdueIds,
      () => ({ scheduledDate: todayKey, scheduledStartMinutes: null }),
      `Moved ${overdueIds.length} unfinished ${overdueIds.length === 1 ? "task" : "tasks"} to Today`,
    );
    return overdueIds.length;
  }, [editTasks, read]);

  const addList = useCallback(
    (name: string, color: string): PersonalList => {
      const list: PersonalList = { id: crypto.randomUUID(), name: name.trim(), color };
      commit({ putLists: [list] }, `Created list "${list.name}"`);
      return list;
    },
    [commit],
  );

  const deleteList = useCallback(
    (id: string) => commit({ deleteLists: [id] }, "Deleted list"),
    [commit],
  );

  const [samples] = useState(() => createSamples());
  const [inbox, setInbox] = useState(() => loadInbox(actorId, samples.inbox));

  useEffect(() => {
    try {
      window.localStorage.setItem(`${inboxStoragePrefix}${actorId}`, JSON.stringify(inbox));
    } catch {
      // Blocked storage keeps the inbox in memory for this session.
    }
  }, [actorId, inbox]);

  const editInbox = useCallback(
    (id: string | null, change: (item: InboxItem) => Partial<InboxItem>) =>
      setInbox((items) =>
        items.map((item) => (id === null || item.id === id ? { ...item, ...change(item) } : item)),
      ),
    [],
  );

  const markInboxRead = useCallback(
    (id: string, read = true) => editInbox(id, () => ({ read })),
    [editInbox],
  );

  const markAllInboxRead = useCallback(() => editInbox(null, () => ({ read: true })), [editInbox]);

  const toggleInboxResolved = useCallback(
    (id: string) =>
      editInbox(id, (item) => ({ resolved: !item.resolved, read: true, snoozedUntil: null })),
    [editInbox],
  );

  const snoozeInboxItem = useCallback(
    (id: string, label: string | null) =>
      editInbox(id, () => ({ snoozedUntil: label, read: true })),
    [editInbox],
  );

  const reload = useCallback(() => void workspaceQuery.refetch(), [workspaceQuery]);

  const value: PersonalStoreValue = {
    tasks: workspace.tasks,
    lists: workspace.lists,
    commitments: samples.commitments,
    inbox,
    loading: workspaceQuery.isPending,
    error: workspaceQuery.data ? null : workspaceQuery.error,
    reload,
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
  };

  return <PersonalContext.Provider value={value}>{children}</PersonalContext.Provider>;
}

/** Reads the signed-in person's private planning store. */
export function usePersonalStore(): PersonalStoreValue {
  const ctx = useContext(PersonalContext);
  if (!ctx) throw new Error("usePersonalStore must be used inside PersonalProvider");
  return ctx;
}
