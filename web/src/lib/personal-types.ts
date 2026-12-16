export type PersonalView = "inbox" | "today" | "tomorrow" | "upcoming" | "important" | "all";

export type PersonalPriority = "" | "urgent" | "high" | "medium" | "low";

export type PersonalSubtask = {
  id: string;
  title: string;
  done: boolean;
};

export type PersonalList = {
  id: string;
  name: string;
  color: string;
};

export type PersonalTask = {
  id: string;
  title: string;
  notes: string;
  completed: boolean;
  completedAt: string | null;
  important: boolean;
  priority: PersonalPriority;
  listId: string;
  /** Deadline date (YYYY-MM-DD), kept strictly distinct from scheduled time blocks. */
  dueDate: string | null;
  /** Calendar time-block date (YYYY-MM-DD). */
  scheduledDate: string | null;
  /** Minutes from midnight (e.g. 540 = 09:00) for the scheduled calendar block. */
  scheduledStartMinutes: number | null;
  estimatedMinutes: number;
  subtasks: PersonalSubtask[];
  createdAt: string;
  updatedAt: string;
};

export type CalendarCommitment = {
  id: string;
  title: string;
  date: string;
  startMinutes: number;
  durationMinutes: number;
  source: "calendar" | "meeting";
};

export type PlanningStrategy = "balanced" | "deep-work-first" | "quick-wins";

export type PlanProposalChange = {
  taskId: string;
  taskTitle: string;
  fromDate: string | null;
  fromStartMinutes: number | null;
  toDate: string;
  toStartMinutes: number;
  durationMinutes: number;
  reason: string;
};

export type InboxItemKind =
  | "mention"
  | "review_request"
  | "agent_done"
  | "finding"
  | "overdue"
  | "ci_failure"
  | "agent_blocker";

export type InboxItem = {
  id: string;
  kind: InboxItemKind;
  title: string;
  subtitle: string;
  source: string;
  timestamp: string;
  read: boolean;
  resolved: boolean;
  snoozedUntil: string | null;
  priority: "urgent" | "high" | "normal";
  targetPath?: string;
  linkedKey?: string;
};

export type PersonalSnapshot = {
  tasks: PersonalTask[];
  lists: PersonalList[];
  commitments: CalendarCommitment[];
  inbox: InboxItem[];
};
