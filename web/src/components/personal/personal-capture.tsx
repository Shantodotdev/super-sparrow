import { addDays } from "date-fns";
import { useMemo, useState, type FormEvent } from "react";
import { parsePersonalCapture, toDateKey } from "../../lib/personal-parse";
import { personalPriorities, personalPriorityLabel } from "../../lib/personal-planner";
import type { NewPersonalTaskInput } from "../../lib/personal-store";
import type {
  LinkedSharedRef,
  PersonalList,
  PersonalPriority,
  PersonalView,
} from "../../lib/personal-types";
import type { Issue } from "../../lib/types";
import { Icon } from "../icon";

type PersonalCaptureProps = {
  lists: PersonalList[];
  sharedIssues: Issue[];
  projectSlugById: Map<string, string>;
  activeView: PersonalView;
  activeListId: string | null;
  onAdd: (input: NewPersonalTaskInput) => void;
};

const tokenTone: Record<string, string> = {
  date: "border-[#2a3f75] bg-[#14203b] text-[#95b4ff]",
  time: "border-[#2a3f75] bg-[#14203b] text-[#95b4ff]",
  due: "border-[#634822] bg-[#2a1f10] text-[#f2c464]",
  duration: "border-[#244e5c] bg-[#10252e] text-[#7ed6f7]",
  priority: "border-[#61323b] bg-[#2b151a] text-[#f5a3ab]",
  tag: "border-[#392d57] bg-[#1c162b] text-[#c4a6ff]",
  list: "border-[#235440] bg-[#10261e] text-[#6be0ad]",
  recurrence: "border-[#2e3847] bg-[#171d26] text-[#c5d1e2]",
  flag: "border-[#5e4d20] bg-[#261f0d] text-[#f5d06f]",
};

/** Natural-language quick capture bar with live parsed token pills and optional shared-issue linking. */
export function PersonalCapture({
  lists,
  sharedIssues,
  projectSlugById,
  activeView,
  activeListId,
  onAdd,
}: PersonalCaptureProps) {
  const [text, setText] = useState("");
  const [showOptions, setShowOptions] = useState(false);
  const [manualPriority, setManualPriority] = useState<PersonalPriority>("");
  const [manualListId, setManualListId] = useState<string>("");
  const [manualDueDate, setManualDueDate] = useState<string>("");
  const [manualDuration, setManualDuration] = useState<number>(30);
  const [linkedIssueKey, setLinkedIssueKey] = useState<string>("");

  const parsed = useMemo(() => parsePersonalCapture(text, lists), [text, lists]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const title = parsed.title || text.trim();
    if (!title) return;

    const now = new Date();
    const defaultScheduledDate =
      parsed.scheduledDate ??
      (activeView === "today"
        ? toDateKey(now)
        : activeView === "tomorrow"
          ? toDateKey(addDays(now, 1))
          : null);

    const linkedIssue = linkedIssueKey
      ? sharedIssues.find((item) => item.key === linkedIssueKey)
      : undefined;
    const linkedRef: LinkedSharedRef | null = linkedIssue
      ? {
          kind: "issue",
          key: linkedIssue.key,
          title: linkedIssue.title,
          projectSlug: projectSlugById.get(linkedIssue.project_id),
          status: linkedIssue.status,
        }
      : null;

    onAdd({
      title,
      dueDate: parsed.dueDate ?? (manualDueDate || null),
      scheduledDate: parsed.someday ? null : defaultScheduledDate,
      scheduledStartMinutes: parsed.someday ? null : parsed.scheduledStartMinutes,
      estimatedMinutes: parsed.estimatedMinutes ?? manualDuration,
      priority: parsed.priority || manualPriority,
      tags: parsed.tags,
      listId: parsed.listId ?? (manualListId || activeListId || "inbox"),
      recurrence: parsed.recurrence,
      someday: parsed.someday || activeView === "someday",
      important: parsed.important || activeView === "important",
      linkedRef,
    });

    setText("");
    setManualPriority("");
    setManualDueDate("");
    setLinkedIssueKey("");
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-xl border border-[#252b36] bg-[#101318] px-3.5 py-2.5 transition-colors focus-within:border-[#4263c7]"
    >
      <div className="flex items-center gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#192030] text-[#7c9cff]">
          <Icon name="plus" className="size-[17px]" />
        </span>
        <input
          type="text"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder='Add a personal task… e.g. "Draft OAuth spec today 2pm 1h due fri !high #mcp"'
          aria-label="Quick capture personal task"
          className="h-10 w-full border-0 bg-transparent px-1 text-[15px] text-[#edf0f6] placeholder:text-[#6f7e94] focus:outline-none focus-visible:outline-none"
        />
        <button
          type="button"
          onClick={() => setShowOptions((open) => !open)}
          aria-expanded={showOptions}
          className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[14px] font-medium transition-colors ${
            showOptions
              ? "border-[#415ba3] bg-[#16213a] text-[#a7c0ff]"
              : "border-[#2a303b] bg-[#141820] text-[#9ba9be] hover:bg-[#1c212c] hover:text-[#e2e8f2]"
          }`}
        >
          <Icon name="list-filter" className="size-4" />
          Options
        </button>
        <button
          type="submit"
          disabled={!text.trim()}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-[#5f7fff] bg-[#2455eb] px-4 text-[14px] font-[550] text-white shadow-[0_4px_14px_#2455eb38,inset_0_1px_#ffffff24] transition-colors hover:border-[#89a0ff] hover:bg-[#3566f6] disabled:opacity-40"
        >
          Add
        </button>
      </div>

      {parsed.tokens.length > 0 && (
        <div
          className="mt-2.5 flex flex-wrap items-center gap-2 pl-11"
          aria-label="Parsed capture attributes"
        >
          <span className="text-[13px] text-[#7f8ea3]">Detected:</span>
          {parsed.tokens.map((token, index) => (
            <span
              key={`${token.kind}-${token.label}-${index}`}
              className={`rounded-full border px-2.5 py-0.5 text-[13px] font-medium ${tokenTone[token.kind] ?? "border-[#303641] bg-[#181c24] text-[#c5cfdd]"}`}
            >
              {token.label}
            </span>
          ))}
        </div>
      )}

      {showOptions && (
        <div className="mt-3 grid grid-cols-5 gap-3 border-t border-[#1e232d] pt-3 pl-11 max-[960px]:grid-cols-2 max-[700px]:pl-0">
          <div className="grid gap-1.5">
            <span className="text-[13px] font-medium text-[#8290a5]">List</span>
            <select
              aria-label="Task list"
              value={manualListId || activeListId || "inbox"}
              onChange={(event) => setManualListId(event.target.value)}
              className="h-9 rounded-lg border border-[#2c3340] bg-[#0b0d11] px-2.5 text-[14px] text-[#e2e7f0]"
            >
              <option value="inbox">Inbox</option>
              {lists.map((list) => (
                <option key={list.id} value={list.id}>
                  {list.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-1.5">
            <span className="text-[13px] font-medium text-[#8290a5]">Priority</span>
            <select
              aria-label="Task priority"
              value={manualPriority}
              onChange={(event) => setManualPriority(event.target.value as PersonalPriority)}
              className="h-9 rounded-lg border border-[#2c3340] bg-[#0b0d11] px-2.5 text-[14px] text-[#e2e7f0]"
            >
              <option value="">None</option>
              {personalPriorities.map((level) => (
                <option key={level} value={level}>
                  {personalPriorityLabel[level]}
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-1.5">
            <span className="text-[13px] font-medium text-[#8290a5]">Due date</span>
            <input
              type="date"
              aria-label="Task due date"
              value={manualDueDate}
              onChange={(event) => setManualDueDate(event.target.value)}
              className="h-9 rounded-lg border border-[#2c3340] bg-[#0b0d11] px-2.5 text-[14px] text-[#e2e7f0]"
            />
          </div>

          <div className="grid gap-1.5">
            <span className="text-[13px] font-medium text-[#8290a5]">Estimate</span>
            <select
              aria-label="Estimated duration"
              value={manualDuration}
              onChange={(event) => setManualDuration(Number(event.target.value))}
              className="h-9 rounded-lg border border-[#2c3340] bg-[#0b0d11] px-2.5 text-[14px] text-[#e2e7f0]"
            >
              <option value={15}>15m</option>
              <option value={30}>30m</option>
              <option value={45}>45m</option>
              <option value={60}>1h</option>
              <option value={90}>1h 30m</option>
              <option value={120}>2h</option>
            </select>
          </div>

          <div className="grid gap-1.5 max-[960px]:col-span-2">
            <span className="text-[13px] font-medium text-[#8290a5]">Link shared issue</span>
            <select
              aria-label="Link shared issue"
              value={linkedIssueKey}
              onChange={(event) => setLinkedIssueKey(event.target.value)}
              className="h-9 rounded-lg border border-[#2c3340] bg-[#0b0d11] px-2.5 text-[14px] text-[#e2e7f0]"
            >
              <option value="">None</option>
              {sharedIssues.slice(0, 40).map((issue) => (
                <option key={issue.id} value={issue.key}>
                  {issue.key} · {issue.title}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
    </form>
  );
}
