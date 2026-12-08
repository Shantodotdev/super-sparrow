import { useState } from "react";
import { Bot, CheckCircle2, ChevronDown, ChevronRight, Pencil, Trash2 } from "lucide-react";
import { formatRelative, webUrl } from "../../lib/format";
import { isOwnComment, type ReviewComment, type ReviewThread } from "../../lib/pull-request-review";
import { MarkdownView } from "../markdown-view";
import { buttonClass, CommentBox } from "./comment-box";
import { ThreadFindingForm } from "./thread-finding-form";
import type { GitHubWrites, WriteAccess } from "./use-github-writes";

const iconButton =
  "grid place-items-center rounded-md border-0 bg-transparent p-1 text-[#8a96a8] hover:bg-[#1b2027] hover:text-[#d7dfeb]";

/**
 * A GitHub review thread: its comments, a reply box, and Resolve. Resolved threads start folded.
 * `location` names where the thread sits when it is not shown at its line. With `linkedIssue`, the
 * thread can be filed as a finding on the pull request's issue.
 */
export function Thread({
  thread,
  writes,
  access,
  location,
  linkedIssue,
}: {
  thread: ReviewThread;
  writes: GitHubWrites;
  access: WriteAccess;
  location?: string;
  linkedIssue?: { issueKey: string; pullNumber: number };
}) {
  const [open, setOpen] = useState(!thread.is_resolved);
  const [filing, setFiling] = useState(false);
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState("");
  const first = thread.comments[0];
  const login = access.ready ? access.login : null;
  const disabledReason = access.ready ? null : access.reason;

  return (
    <section
      aria-label={`Thread by ${first?.author_login ?? "unknown"}`}
      className="my-1.5 overflow-hidden rounded-lg border border-[#262b34] bg-[#101317] font-sans"
    >
      <header className="flex flex-wrap items-center gap-2 border-b border-[#1d2128] px-3 py-1.5 text-[12px] text-[#9ba9bc]">
        <button
          type="button"
          className="inline-flex items-center gap-1 border-0 bg-transparent p-0 text-[#c5cfdd] hover:text-white"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? (
            <ChevronDown aria-hidden="true" className="size-3.5" />
          ) : (
            <ChevronRight aria-hidden="true" className="size-3.5" />
          )}
          {thread.comments.length} comment{thread.comments.length === 1 ? "" : "s"}
          {!open && first && <span className="text-[#8a96a8]"> · @{first.author_login}</span>}
        </button>
        {location && <code className="text-[11.5px] text-[#8a96a8]">{location}</code>}
        {thread.is_outdated && (
          <span className="rounded-full border border-[#5e4a1c] px-2 text-[11px] text-[#f2c464]">
            Outdated
          </span>
        )}
        {thread.is_resolved && (
          <span className="inline-flex items-center gap-1 rounded-full border border-[#1f5a45] px-2 text-[11px] text-[#65dca4]">
            <CheckCircle2 aria-hidden="true" className="size-3" /> Resolved
          </span>
        )}
        {linkedIssue && (
          <button
            type="button"
            className={`${buttonClass} ml-auto py-0.5`}
            aria-expanded={filing}
            title={`File this thread as a finding on ${linkedIssue.issueKey}`}
            onClick={() => {
              setOpen(true);
              setFiling((value) => !value);
            }}
          >
            <Bot aria-hidden="true" className="size-3.5" />
            Create finding
          </button>
        )}
        <button
          type="button"
          className={`${buttonClass} ${linkedIssue ? "" : "ml-auto"} py-0.5`}
          disabled={!access.ready || writes.resolve.isPending}
          title={disabledReason ?? undefined}
          onClick={() =>
            writes.resolve.mutate({ threadId: thread.id, resolved: !thread.is_resolved })
          }
        >
          {thread.is_resolved ? "Unresolve" : "Resolve"}
        </button>
      </header>

      {open && (
        <>
          <ol className="m-0 list-none divide-y divide-[#1a1e24] p-0">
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
          {filing && linkedIssue && (
            <ThreadFindingForm
              thread={thread}
              issueKey={linkedIssue.issueKey}
              pullNumber={linkedIssue.pullNumber}
              onClose={() => setFiling(false)}
            />
          )}
          <div className="border-t border-[#1d2128] px-3 py-2">
            {replying ? (
              <CommentBox
                value={reply}
                onChange={setReply}
                placeholder="Reply…"
                submitLabel="Reply"
                pending={writes.reply.isPending}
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
            ) : (
              <button
                type="button"
                className="w-full rounded-md border border-[#262b34] bg-[#0d0f12] px-3 py-1.5 text-left text-[12.5px] text-[#7d8899] hover:border-[#343c4a] hover:text-[#c5cfdd]"
                onClick={() => setReplying(true)}
              >
                Reply…
              </button>
            )}
          </div>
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

  return (
    <li className="group px-3 py-2.5">
      <div className="mb-1 flex items-center gap-2 text-[12px]">
        <span className="grid size-5 place-items-center rounded-full bg-[#1f2530] text-[10px] font-semibold text-[#c5cfdd] uppercase">
          {comment.author_login.slice(0, 1)}
        </span>
        <strong className="font-semibold text-[#e3e9f2]">@{comment.author_login}</strong>
        {url ? (
          <a
            href={url}
            target="_blank"
            rel="noreferrer noopener"
            className="text-[#8a96a8] hover:text-[#c5cfdd]"
          >
            {formatRelative(comment.created_at)}
          </a>
        ) : (
          <span className="text-[#8a96a8]">{formatRelative(comment.created_at)}</span>
        )}
        {edited && <span className="text-[#6f7c8f]">· edited</span>}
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
              <Pencil aria-hidden="true" className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label="Delete comment"
              title="Delete"
              className={`${iconButton} hover:text-[#f2a9ae]`}
              onClick={() => setConfirmingDelete(true)}
            >
              <Trash2 aria-hidden="true" className="size-3.5" />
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
          pending={writes.edit.isPending}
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
        <MarkdownView markdown={comment.body} className="pr-comment-body text-[13px]" />
      )}

      {confirmingDelete && (
        <div
          role="alert"
          className="mt-2 flex items-center gap-2 rounded-md border border-[#713440] bg-[#1c1114] px-3 py-2 text-[12.5px] text-[#f2a9ae]"
        >
          <span className="mr-auto">Delete this comment on GitHub?</span>
          <button type="button" className={buttonClass} onClick={() => setConfirmingDelete(false)}>
            Cancel
          </button>
          <button
            type="button"
            className="rounded-md border border-[#a33a48] bg-[#7d1f2c] px-2.5 py-1 text-[12.5px] font-[550] text-white hover:bg-[#962636]"
            disabled={writes.remove.isPending}
            onClick={() =>
              writes.remove.mutate(
                { commentId: comment.id, kind },
                { onSettled: () => setConfirmingDelete(false) },
              )
            }
          >
            Delete
          </button>
        </div>
      )}
    </li>
  );
}
