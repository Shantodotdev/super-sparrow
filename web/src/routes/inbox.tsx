import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Icon, type IconName } from "../components/icon";
import { PageHeader } from "../components/page-header";
import { useToast } from "../components/toast";
import { toDateKey } from "../lib/personal-parse";
import { usePersonalStore } from "../lib/personal-store";
import type { InboxItem, InboxItemKind } from "../lib/personal-types";

export const Route = createFileRoute("/inbox")({
  staticData: { section: "inbox" },
  component: ActionableInboxPage,
});

type InboxTab = "active" | "unread" | "snoozed" | "resolved";

const kindMeta: Record<InboxItemKind, { label: string; icon: IconName; accent: string }> = {
  mention: { label: "Mention", icon: "message-square", accent: "text-[#8ba7ff]" },
  review_request: { label: "PR Review", icon: "git-pull-request", accent: "text-[#a574ff]" },
  agent_done: { label: "Agent Done", icon: "sparkles", accent: "text-[#44ce91]" },
  finding: { label: "Finding", icon: "triangle-alert", accent: "text-[#f2c464]" },
  overdue: { label: "Overdue", icon: "clock", accent: "text-[#f38b8b]" },
  ci_failure: { label: "CI Failure", icon: "shield-alert", accent: "text-[#ff8087]" },
  agent_blocker: { label: "Agent Blocker", icon: "flag", accent: "text-[#f2a65a]" },
};

/** Actionable personal Inbox covering reviews, findings, agent updates, overdue work, and blockers. */
function ActionableInboxPage() {
  const store = usePersonalStore();
  const navigate = useNavigate();
  const { notify } = useToast();
  const [tab, setTab] = useState<InboxTab>("active");
  const [kindFilter, setKindFilter] = useState<InboxItemKind | "all">("all");

  const filtered = useMemo(() => {
    return store.inbox.filter((item) => {
      if (kindFilter !== "all" && item.kind !== kindFilter) return false;
      if (tab === "active") return !item.resolved && !item.snoozedUntil;
      if (tab === "unread") return !item.resolved && !item.snoozedUntil && !item.read;
      if (tab === "snoozed") return !item.resolved && item.snoozedUntil !== null;
      return item.resolved;
    });
  }, [store.inbox, tab, kindFilter]);

  const counts = useMemo(
    () => ({
      active: store.inbox.filter((i) => !i.resolved && !i.snoozedUntil).length,
      unread: store.inbox.filter((i) => !i.resolved && !i.snoozedUntil && !i.read).length,
      snoozed: store.inbox.filter((i) => !i.resolved && i.snoozedUntil !== null).length,
      resolved: store.inbox.filter((i) => i.resolved).length,
    }),
    [store.inbox],
  );

  const handleConvertToPersonalTask = (item: InboxItem) => {
    store.addTask({
      title: item.title,
      notes: item.subtitle,
      scheduledDate: toDateKey(new Date()),
      estimatedMinutes: 30,
      priority:
        item.priority === "urgent" ? "urgent" : item.priority === "high" ? "high" : "medium",
      listId: "inbox",
    });
    store.markInboxRead(item.id, true);
    notify("Added to Personal Issues for Today");
  };

  return (
    <>
      <PageHeader
        crumb="Personal / Inbox"
        title="Inbox"
        description="Mentions, PR review requests, agent completions, critical findings, and overdue work."
        action={
          <button
            type="button"
            disabled={counts.unread === 0}
            onClick={() => {
              store.markAllInboxRead();
              notify("Marked all inbox items as read");
            }}
            className="inline-flex shrink-0 items-center gap-2 rounded-full border border-[#303641] bg-[#14171c] px-4 py-2 text-[13px] font-medium text-[#dce4f2] transition-colors hover:bg-[#1f242e] disabled:opacity-40"
          >
            <Icon name="check" className="size-3.5 text-[#44ce91]" />
            Mark all read
          </button>
        }
      />

      <div className="space-y-4 px-[26px] pt-5 pb-10 max-[700px]:px-4">
        {/* Tabs and category filter */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1d222c] pb-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "active", label: "Active", count: counts.active },
                { id: "unread", label: "Unread", count: counts.unread },
                { id: "snoozed", label: "Snoozed", count: counts.snoozed },
                { id: "resolved", label: "Resolved", count: counts.resolved },
              ] as const
            ).map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => setTab(entry.id)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] font-medium transition-colors ${
                  tab === entry.id
                    ? "border-[#3c569c] bg-[#15213d] text-[#edf0f6]"
                    : "border-transparent bg-transparent text-[#8f9eb3] hover:bg-[#141820] hover:text-[#dce4f2]"
                }`}
              >
                {entry.label}
                <span className="text-[11px] tabular-nums opacity-75">{entry.count}</span>
              </button>
            ))}
          </div>

          <select
            aria-label="Filter inbox category"
            value={kindFilter}
            onChange={(event) => setKindFilter(event.target.value as InboxItemKind | "all")}
            className="h-8 w-auto rounded-full border border-[#252b36] bg-[#101318] px-3 text-[12px] text-[#c5cfdd]"
          >
            <option value="all">All types</option>
            {(Object.keys(kindMeta) as InboxItemKind[]).map((kind) => (
              <option key={kind} value={kind}>
                {kindMeta[kind].label}
              </option>
            ))}
          </select>
        </div>

        {/* Inbox items */}
        {filtered.length === 0 ? (
          <div className="grid justify-items-center gap-2.5 rounded-xl border border-dashed border-[#2b3039] bg-[#0c0e12] px-6 py-16 text-center">
            <Icon name="inbox" className="size-8 text-[#6e7d92]" />
            <h2 className="text-[16px] font-semibold text-[#edf0f6]">Inbox zero</h2>
            <p className="max-w-120 text-[13px] text-[#8d9cb2]">
              No items in this view right now. Switch tabs or check back when agents or teammates
              need your review.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filtered.map((item) => {
              const meta = kindMeta[item.kind];
              return (
                <article
                  key={item.id}
                  className={`flex flex-wrap items-start justify-between gap-4 rounded-xl border p-4 transition-colors ${
                    !item.read && !item.resolved
                      ? "border-[#2a3754] bg-[#101521]"
                      : "border-[#1f242e] bg-[#0d1015]"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border border-[#272e3c] bg-[#141822]">
                      <Icon name={meta.icon} className={`size-4 ${meta.accent}`} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {!item.read && !item.resolved && (
                          <span
                            aria-label="Unread"
                            className="size-2 shrink-0 rounded-full bg-[#4c7aff]"
                          />
                        )}
                        <strong className="text-[14px] font-semibold text-[#edf0f6]">
                          {item.title}
                        </strong>
                        <span className="rounded-full border border-[#272e3a] bg-[#141821] px-2 py-0.5 text-[11px] text-[#9aa8bd]">
                          {meta.label}
                        </span>
                        {item.snoozedUntil && (
                          <span className="rounded-full border border-[#52401f] bg-[#241c0d] px-2 py-0.5 text-[11px] text-[#f2c464]">
                            Snoozed · {item.snoozedUntil}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[13px] text-[#95a4ba]">{item.subtitle}</p>
                      <div className="mt-2 flex items-center gap-2 text-[11px] text-[#738298]">
                        <span>{item.source}</span>
                        <span>·</span>
                        <span>{item.timestamp}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleConvertToPersonalTask(item)}
                      className="rounded-full border border-[#2a385c] bg-[#131b30] px-2.5 py-1 text-[12px] font-medium text-[#9cb6ff] hover:bg-[#1a2542]"
                    >
                      + Personal task
                    </button>
                    {!item.resolved && (
                      <button
                        type="button"
                        onClick={() => {
                          store.snoozeInboxItem(
                            item.id,
                            item.snoozedUntil ? null : "Tomorrow 09:00",
                          );
                          notify(
                            item.snoozedUntil ? "Moved back to Active" : "Snoozed until tomorrow",
                          );
                        }}
                        className="rounded-full border border-[#2b313d] bg-[#141820] px-2.5 py-1 text-[12px] text-[#b4c0d2] hover:bg-[#1e2430]"
                      >
                        {item.snoozedUntil ? "Unsnooze" : "Snooze"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => store.markInboxRead(item.id, !item.read)}
                      className="rounded-full border border-[#2b313d] bg-[#141820] px-2.5 py-1 text-[12px] text-[#b4c0d2] hover:bg-[#1e2430]"
                    >
                      {item.read ? "Unread" : "Read"}
                    </button>
                    <button
                      type="button"
                      onClick={() => store.toggleInboxResolved(item.id)}
                      className="rounded-full border border-[#235440] bg-[#10261e] px-2.5 py-1 text-[12px] font-medium text-[#6be0ad] hover:bg-[#16362b]"
                    >
                      {item.resolved ? "Reopen" : "Resolve"}
                    </button>
                    {item.targetPath && (
                      <button
                        type="button"
                        onClick={() => void navigate({ to: item.targetPath as "/personal" })}
                        className="rounded-full border border-[#303641] bg-[#161b24] px-2.5 py-1 text-[12px] font-medium text-[#edf0f6] hover:bg-[#222937]"
                      >
                        Open →
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
