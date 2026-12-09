import { useState, type ReactNode } from "react";
import { Bot, CheckCircle2, ChevronDown, ChevronRight, Pencil, Trash2 } from "lucide-react";
import { findingStatusLabel, severityDot } from "../../lib/finding-status";
import { formatRelative, webUrl } from "../../lib/format";
import { isOwnComment, type ReviewComment, type ReviewThread } from "../../lib/pull-request-review";
import { MarkdownView } from "../markdown-view";
import { ButtonContent } from "./button-content";
import { buttonClass, CommentBox } from "./comment-box";
import { authorName, GitHubAvatar } from "./github-author";
import { ThreadFindingForm } from "./thread-finding-form";
import type { GitHubWrites, WriteAccess } from "./use-github-writes";
import type { Finding } from "../../lib/types";

/** The pull request's linked issue, and the findings already filed from its threads. */
export type LinkedIssue = { issueKey: string; pullNumber: number; filed: Map<string, Finding> };

/** How a thread shows in the conversation: its file as the title, then the code it is on. */
export type ThreadCard = { title: ReactNode; code: ReactNode; onViewInDiff: () => void };

const iconButton =
  "grid place-items-center rounded-lg border-0 bg-transparent p-1.5 text-[#a7b3c5] hover:bg-[#222833] hover:text-white";
const quietButton =
  "inline-flex items-center gap-1.5 rounded-[10px] border-0 bg-transparent px-2.5 py-1.5 text-[13px] font-medium text-[#b6c2d3] hover:bg-[#1f2530] hover:text-white disabled:cursor-not-allowed disabled:opacity-50";

/**
 * A GitHub review thread in the diff. Resolved threads, and those already filed as a finding,
 * start folded to one line. `location` names where the thread sits when it is not shown at its
 * line. With `linkedIssue`, the thread can be filed as a finding on the pull request's issue.
 * With `card`, as in the conversation, it starts open under its file and code, at full width.
 */
export function Thread({
  thread,
  writes,
  access,
  location,
  linkedIssue,
  card,
}: {
  thread: ReviewThread;
  writes: GitHubWrites;
  access: WriteAccess;
  location?: string;
  linkedIssue?: LinkedIssue;
  card?: ThreadCard;
}) {
  const finding = linkedIssue?.filed.get(thread.id);
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? (!!card || (!thread.is_resolved && !finding));
  const [filing, setFiling] = useState(false);
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState("");
  const first = thread.comments[0];
  const login = access.ready ? access.login : null;
  const disabledReason = access.ready ? null : access.reason;
  const name = first ? authorName(first.author_name, first.author_login) : "unknown";
  const replies = thread.comments.length - 1;

  const badges = (
    <>
      {location && <code className="text-[12.5px] text-[#a7b3c5]">{location}</code>}
      {thread.is_outdated && (
        <span className="rounded-full bg-[#2b2310] px-2 py-px text-[12px] text-[#f2c464]">
          Outdated
        </span>
      )}
      {thread.is_resolved && (
        <span className="inline-flex items-center gap-1 rounded-full bg-[#10281f] px-2 py-px text-[12px] text-[#65dca4]">
          <CheckCircle2 aria-hidden="true" className="size-3.5" /> Resolved
        </span>
      )}
      {finding && (
        <span
          title={`Round ${finding.round} · ${finding.label}: ${finding.title}`}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#1f1a36] px-2.5 py-px text-[12px] text-[#c8bfff]"
        >
          <span className={`size-1.5 rounded-full ${severityDot[finding.severity]}`} />
          Finding · {findingStatusLabel[finding.status]}
        </span>
      )}
    </>
  );

  const shell = `${card ? "" : "my-1.5 max-w-[760px]"} overflow-hidden rounded-xl border border-[#262c37] bg-[#12151b] font-sans`;

  if (!open && !card) {
    return (
      <section aria-label={`Thread by ${name}`} className={shell}>
        <button
          type="button"
          aria-expanded={false}
          className="flex w-full items-center gap-2.5 border-0 bg-transparent px-3.5 py-2 text-left text-[14px] hover:bg-[#171b23]"
          onClick={() => setChoice(true)}
        >
          <GitHubAvatar name={name} url={first?.author_avatar_url ?? ""} className="size-7" />
          <span className="shrink-0 font-medium text-white">{name}</span>
          <span className="min-w-0 flex-1 truncate text-[#a7b3c5]">{first?.body}</span>
          {replies > 0 && (
            <span className="shrink-0 text-[12.5px] text-[#8e9bae]">
              {replies} repl{replies === 1 ? "y" : "ies"}
            </span>
          )}
          {badges}
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-[#8e9bae]" />
        </button>
      </section>
    );
  }

  return (
    <section aria-label={`Thread by ${name}`} className={shell}>
      {card ? (
        <div className="flex items-center gap-2 pr-2">
          <button
            type="button"
            aria-expanded={open}
            title={open ? "Fold thread" : "Show thread"}
            className="flex min-w-0 flex-1 items-center gap-2.5 border-0 bg-transparent px-3.5 py-2.5 text-left hover:bg-[#171b23]"
            onClick={() => setChoice(!open)}
          >
            {open ? (
              <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-[#8e9bae]" />
            ) : (
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-[#8e9bae]" />
            )}
            {card.title}
            {badges}
          </button>
          <button type="button" className={quietButton} onClick={card.onViewInDiff}>
            View in diff
          </button>
        </div>
      ) : (
        <button
          type="button"
          aria-expanded={true}
          title="Fold thread"
          className="flex w-full flex-wrap items-center gap-2 border-0 border-b border-solid border-[#1f2530] bg-transparent px-3.5 py-2 text-left hover:bg-[#171b23]"
          onClick={() => setChoice(false)}
        >
          <span className="text-[13px] font-medium text-[#a7b3c5]">
            {thread.comments.length} comment{thread.comments.length === 1 ? "" : "s"}
          </span>
          {badges}
          <ChevronDown aria-hidden="true" className="ml-auto size-4 shrink-0 text-[#8e9bae]" />
        </button>
      )}

      {open && (
        <>
          {card?.code}
          <ol className="m-0 list-none p-0 py-1">
            {thread.comments.map((comment) => (
              <CommentItem
                key={comment.id}
                comment={comment}
                kind="review"
                own={isOwnComment(comment, login)}
                writes={writes}
              />
            ))}
          </ol>

          {filing && linkedIssue ? (
            <ThreadFindingForm
              thread={thread}
              issueKey={linkedIssue.issueKey}
              pullNumber={linkedIssue.pullNumber}
              onClose={() => setFiling(false)}
            />
          ) : replying ? (
            <div className="px-3.5 pb-3">
              <CommentBox
                value={reply}
                onChange={setReply}
                placeholder="Reply…"
                submitLabel="Reply"
                pending={writes.reply.isPending && writes.reply.variables?.commentId === first?.id}
                disabledReason={disabledReason}
                onCancel={() => setReplying(false)}
                onSubmit={() =>
                  first &&
                  writes.reply.mutate(
                    { commentId: first.id, body: reply },
                    {
                      onSuccess: () => {
                        setReply("");
                        setReplying(false);
                      },
                    },
                  )
                }
              />
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5 px-3.5 pb-3">
              <button
                type="button"
                className="min-w-40 flex-1 rounded-full border border-[#2a313d] bg-[#0d0f12] px-4 py-1.5 text-left text-[13px] text-[#8e9bae] hover:border-[#3a4454] hover:text-white"
                onClick={() => setReplying(true)}
              >
                Reply…
              </button>
              <button
                type="button"
                className={quietButton}
                disabled={!access.ready || writes.resolve.isPending}
                title={disabledReason ?? undefined}
                onClick={() =>
                  writes.resolve.mutate({ threadId: thread.id, resolved: !thread.is_resolved })
                }
              >
                <ButtonContent
                  pending={
                    writes.resolve.isPending && writes.resolve.variables?.threadId === thread.id
                  }
                >
                  <CheckCircle2 aria-hidden="true" className="size-4" />
                  {thread.is_resolved ? "Unresolve" : "Resolve"}
                </ButtonContent>
              </button>
              {linkedIssue && !finding && (
                <button
                  type="button"
                  className={quietButton}
                  title={`File this thread as a finding on ${linkedIssue.issueKey}`}
                  onClick={() => {
                    setChoice(true);
                    setFiling(true);
                  }}
                >
                  <Bot aria-hidden="true" className="size-4" /> Create finding
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

/**
 * One GitHub comment with its author and time, and Edit and Delete when the person wrote it.
 * `kind` says whether it is a review comment on the diff or a conversation comment.
 */
export function CommentItem({
  comment,
  kind,
  own,
  writes,
}: {
  comment: ReviewComment;
  kind: "review" | "issue";
  own: boolean;
  writes: GitHubWrites;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(comment.body);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const url = webUrl(comment.html_url);
  const edited = comment.updated_at !== comment.created_at;
  const name = authorName(comment.author_name, comment.author_login);

  return (
    <li className="group flex gap-3 px-3.5 py-2">
      <GitHubAvatar name={name} url={comment.author_avatar_url} className="size-9" />
      <div className="min-w-0 flex-1">
        <div className="mb-0.5 flex min-h-7 items-center gap-2 text-[13px]">
          <strong
            className="text-[14px] font-semibold text-white"
            title={`@${comment.author_login}`}
          >
            {name}
          </strong>
          {url ? (
            <a
              href={url}
              target="_blank"
              rel="noreferrer noopener"
              className="text-[#a7b3c5] hover:text-[#c5cfdd]"
            >
              {formatRelative(comment.created_at)}
            </a>
          ) : (
            <span className="text-[#a7b3c5]">{formatRelative(comment.created_at)}</span>
          )}
          {edited && <span className="text-[#8e9bae]">· edited</span>}
          {own && !editing && (
            <span className="ml-auto flex gap-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
              <button
                type="button"
                aria-label="Edit comment"
                title="Edit"
                className={iconButton}
                onClick={() => {
                  setText(comment.body);
                  setEditing(true);
                }}
              >
                <Pencil aria-hidden="true" className="size-4" />
              </button>
              <button
                type="button"
                aria-label="Delete comment"
                title="Delete"
                className={`${iconButton} hover:text-[#f2a9ae]`}
                onClick={() => setConfirmingDelete(true)}
              >
                <Trash2 aria-hidden="true" className="size-4" />
              </button>
            </span>
          )}
        </div>

        {editing ? (
          <CommentBox
            value={text}
            onChange={setText}
            placeholder="Edit comment"
            submitLabel="Save"
            pending={writes.edit.isPending && writes.edit.variables?.commentId === comment.id}
            disabledReason={null}
            onCancel={() => setEditing(false)}
            onSubmit={() =>
              writes.edit.mutate(
                { commentId: comment.id, kind, body: text },
                { onSuccess: () => setEditing(false) },
              )
            }
          />
        ) : (
          <MarkdownView markdown={comment.body} className="pr-comment-body text-[14px]" />
        )}

        {confirmingDelete && (
          <div
            role="alert"
            className="mt-2 flex items-center gap-2 rounded-md border border-[#713440] bg-[#1c1114] px-3 py-2 text-[14px] text-[#f2a9ae]"
          >
            <span className="mr-auto">Delete this comment on GitHub?</span>
            <button
              type="button"
              className={buttonClass}
              onClick={() => setConfirmingDelete(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="rounded-md border border-[#a33a48] bg-[#7d1f2c] px-2.5 py-1 text-[14px] font-[550] text-white hover:bg-[#962636]"
              disabled={writes.remove.isPending}
              onClick={() =>
                writes.remove.mutate(
                  { commentId: comment.id, kind },
                  { onSettled: () => setConfirmingDelete(false) },
                )
              }
            >
              <ButtonContent
                pending={
                  writes.remove.isPending && writes.remove.variables?.commentId === comment.id
                }
              >
                Delete
              </ButtonContent>
            </button>
          </div>
        )}
      </div>
    </li>
  );
}
