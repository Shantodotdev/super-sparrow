import { useRef, useState, type CSSProperties } from "react";
import {
  conversationTimeline,
  isOwnComment,
  type PullRequestReview,
  type ReviewThread,
} from "../../lib/pull-request-review";
import { formatRelative } from "../../lib/format";
import { setDescriptionWidth, useReviewStore, type ReviewStore } from "../../lib/pr-review-store";
import { MarkdownView } from "../markdown-view";
import { CommentBox } from "./comment-box";
import { authorName, GitHubAvatar } from "./github-author";
import { ResizeHandle } from "./resize-handle";
import { MaterialIcon } from "./material-icon";
import { CommentItem, Thread, type ThreadCard } from "./thread";
import type { GitHubWrites, WriteAccess } from "./use-github-writes";

const reviewStateLabels: Record<string, string> = {
  approved: "approved these changes",
  changes_requested: "requested changes",
  commented: "reviewed",
  dismissed: "had a review dismissed",
};

/**
 * The pull request's description and its timeline of comments, line comment threads, and reviews,
 * with a comment box.
 */
export function Conversation({
  store,
  review,
  writes,
  access,
  onOpenFile,
}: {
  store: ReviewStore;
  review: PullRequestReview;
  writes: GitHubWrites;
  access: WriteAccess;
  onOpenFile: (path: string) => void;
}) {
  const { detail } = review;
  const [text, setText] = useState("");
  const descriptionWidth = useReviewStore(store, (state) => state.descriptionWidth);
  const descriptionRef = useRef<HTMLDivElement>(null);
  const login = access.ready ? access.login : null;
  const timeline = conversationTimeline(detail);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain min-[1100px]:overflow-hidden">
      <div
        style={
          descriptionWidth
            ? ({ "--description-width": `${descriptionWidth}px` } as CSSProperties)
            : undefined
        }
        className="grid min-[1100px]:h-full min-[1100px]:grid-cols-[minmax(0,min(var(--description-width,55%),calc(100%-380px)))_minmax(0,1fr)]"
      >
        <div
          ref={descriptionRef}
          className="relative min-w-0 min-[1100px]:min-h-0 min-[1100px]:border-r min-[1100px]:border-[#1d2128]"
        >
          <div className="h-full px-6 py-6 min-[1100px]:overflow-y-auto min-[1100px]:overscroll-contain">
            <DescriptionCard review={review} />
          </div>
          <ResizeHandle
            pane={descriptionRef}
            width={descriptionWidth}
            min={360}
            max={1400}
            rest={380}
            label="Resize the description"
            title="Drag to resize. Double-click to reset."
            className="max-[1099px]:hidden"
            onResize={(width, persist) => setDescriptionWidth(store, width, persist)}
          />
        </div>
        <div className="min-w-0 px-6 py-6 min-[1100px]:overflow-y-auto min-[1100px]:overscroll-contain">
          <div className="mb-5">
            <CommentBox
              value={text}
              onChange={setText}
              placeholder="Comment on this pull request"
              submitLabel="Comment"
              autoFocus={false}
              pending={writes.comment.isPending}
              disabledReason={access.ready ? null : access.reason}
              onSubmit={() => writes.comment.mutate(text, { onSuccess: () => setText("") })}
            />
          </div>

          <ol aria-label="Timeline" className="m-0 list-none space-y-4 p-0">
            {timeline.map((item) => {
              if (item.kind === "comment") {
                return (
                  <li key={`c:${item.comment.id}`}>
                    <ul className="m-0 list-none rounded-xl border border-[#262c37] bg-[#12151b] p-0 py-1">
                      <CommentItem
                        comment={item.comment}
                        kind="issue"
                        own={isOwnComment(item.comment, login)}
                        writes={writes}
                      />
                    </ul>
                  </li>
                );
              }
              if (item.kind === "thread") {
                return (
                  <li key={`t:${item.thread.id}`}>
                    <Thread
                      thread={item.thread}
                      writes={writes}
                      access={access}
                      card={threadCard(item.thread, onOpenFile)}
                    />
                  </li>
                );
              }

              const reviewer = authorName(item.review.author_name, item.review.author_login);
              return (
                <li key={`r:${item.review.id}`} className="px-1 text-[14px] text-[#b6c2d3]">
                  <div className="flex items-center gap-2.5">
                    <GitHubAvatar
                      name={reviewer}
                      url={item.review.author_avatar_url}
                      className="size-8"
                    />
                    <span>
                      <strong className="text-white">{reviewer}</strong>{" "}
                      {reviewStateLabels[item.review.state] ?? item.review.state} ·{" "}
                      {formatRelative(item.review.submitted_at)}
                    </span>
                  </div>
                  {item.review.body.trim() && (
                    <MarkdownView
                      markdown={item.review.body}
                      className="pr-comment-body mt-2 text-[14px]"
                    />
                  )}
                </li>
              );
            })}
          </ol>
          {timeline.length === 0 && (
            <p className="m-0 text-[14px] text-[#a7b3c5]">No comments yet.</p>
          )}
        </div>
      </div>
    </div>
  );
}

/** The pull request's description, headed by who opened it and when. */
function DescriptionCard({ review }: { review: PullRequestReview }) {
  const { detail } = review;
  const opener = authorName(detail.author.name, detail.author.login);

  return (
    <section aria-label="Description" className="rounded-xl border border-[#262c37] bg-[#12151b]">
      <header className="flex items-center gap-2.5 border-b border-[#1d2128] px-4 py-2.5 text-[14px] text-[#b6c2d3]">
        <GitHubAvatar name={opener} url={detail.author.avatar_url} className="size-9" />
        <strong className="text-white">{opener}</strong> opened{" "}
        {formatRelative(review.pull_request.opened_at)}
      </header>
      <div className="px-4 py-3">
        {detail.body.trim() ? (
          <MarkdownView markdown={detail.body} className="pr-comment-body text-[14px]" />
        ) : (
          <p className="m-0 text-[14px] text-[#a7b3c5]">No description.</p>
        )}
      </div>
    </section>
  );
}

const hunkLineClass: Record<string, string> = { "+": "bg-[#10261a]", "-": "bg-[#2a1215]" };

/** A line comment thread's file and line, and the code it was written on. */
function threadCard(thread: ReviewThread, onOpenFile: (path: string) => void): ThreadCard {
  const line = thread.line ?? thread.original_line;

  return {
    onViewInDiff: () => onOpenFile(thread.path),
    title: (
      <>
        <MaterialIcon path={thread.path} className="size-4 shrink-0" />
        <span className="min-w-0 truncate font-mono text-[13px] text-[#e3e9f2]">
          {thread.path}
          {line ? `:${line}` : ""}
        </span>
      </>
    ),
    code: thread.diff_hunk ? (
      <pre className="m-0 overflow-x-auto border-y border-[#1f2530] bg-[#0b0d10] py-1 font-mono text-[13px] leading-[22px] text-[#d7dfeb]">
        {thread.diff_hunk.split("\n").map((text, index) => (
          <div key={index} className={`px-3.5 ${hunkLineClass[text.charAt(0)] ?? ""}`}>
            {text || " "}
          </div>
        ))}
      </pre>
    ) : null,
  };
}
