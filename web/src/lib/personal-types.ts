export type PersonalView =
  "inbox" | "today" | "tomorrow" | "upcoming" | "important" | "someday" | "all";

export type PersonalPriority = "" | "urgent" | "high" | "medium" | "low";

export type RecurrenceRule = "" | "daily" | "weekdays" | "weekly" | "monthly";

export type PersonalSubtask = {
  id: string;
  title: string;
  done: boolean;
};

/** Read-only reference to a team issue or pull request; personal scheduling never mutates it. */
export type LinkedSharedRef = {
  kind: "issue" | "pr";
  key: string;
  title: string;
  projectSlug?: string;
  status?: string;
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
  someday: boolean;
  priority: PersonalPriority;
  listId: string;
  tags: string[];
  /** Deadline date (YYYY-MM-DD), kept strictly distinct from scheduled time blocks. */
  dueDate: string | null;
  /** Calendar time-block date (YYYY-MM-DD). */
  scheduledDate: string | null;
  /** Minutes from midnight (e.g. 540 = 09:00) for the scheduled calendar block. */
  scheduledStartMinutes: number | null;
  estimatedMinutes: number;
  recurrence: RecurrenceRule;
  /** Local reminder time in HH:MM (24h) format. */
  reminderTime: string | null;
  subtasks: PersonalSubtask[];
  linkedRef: LinkedSharedRef | null;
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
  linkedKey?: string;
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
