import { useState } from "react";
import { isOwnComment, type PullRequestReview } from "../../lib/pull-request-review";
import { formatRelative } from "../../lib/format";
import { MarkdownView } from "../markdown-view";
import { CommentBox } from "./comment-box";
import { authorName, GitHubAvatar } from "./github-author";
import { CommentItem } from "./thread";
import type { GitHubWrites, WriteAccess } from "./use-github-writes";

const reviewStateLabels: Record<string, string> = {
  approved: "approved these changes",
  changes_requested: "requested changes",
  commented: "reviewed",
  dismissed: "had a review dismissed",
};

/** The pull request's description, reviews, and conversation comments, with a comment box. */
export function Conversation({
  review,
  writes,
  access,
}: {
  review: PullRequestReview;
  writes: GitHubWrites;
  access: WriteAccess;
}) {
  const { detail } = review;
  const opener = authorName(detail.author.name, detail.author.login);
  const [text, setText] = useState("");
  const login = access.ready ? access.login : null;
  // GitHub wraps every single diff comment in a "commented" review with no text; only reviews
  // that decided something or said something are worth listing.
  const reviews = detail.reviews.filter((item) => item.state !== "commented" || item.body.trim());

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="mx-auto max-w-[860px] px-6 py-6">
        <section
          aria-label="Description"
          className="rounded-lg border border-[#262b34] bg-[#101317]"
        >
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

        {reviews.length > 0 && (
          <ul aria-label="Reviews" className="m-0 mt-5 list-none space-y-2 p-0">
            {reviews.map((item) => (
              <li
                key={item.id}
                className="rounded-lg border border-[#20242b] bg-[#0d0f12] px-4 py-2.5 text-[14px] text-[#b6c2d3]"
              >
                <GitHubAvatar
                  name={authorName(item.author_name, item.author_login)}
                  url={item.author_avatar_url}
                  className="mr-2 inline-block size-8 align-middle"
                />
                <strong className="text-white">
                  {authorName(item.author_name, item.author_login)}
                </strong>{" "}
                {reviewStateLabels[item.state] ?? item.state} · {formatRelative(item.submitted_at)}
                {item.body.trim() && (
                  <MarkdownView
                    markdown={item.body}
                    className="pr-comment-body mt-1.5 text-[14px]"
                  />
                )}
              </li>
            ))}
          </ul>
        )}

        <h2 className="mt-7 mb-2 text-[14px] font-semibold text-[#c5cfdd]">
          Conversation{detail.comments.length > 0 ? ` · ${detail.comments.length}` : ""}
        </h2>
        {detail.comments.length > 0 ? (
          <ol className="m-0 list-none divide-y divide-[#1a1e24] overflow-hidden rounded-lg border border-[#262b34] bg-[#101317] p-0">
            {detail.comments.map((comment) => (
              <CommentItem
                key={comment.id}
                comment={comment}
                kind="issue"
                own={isOwnComment(comment, login)}
                writes={writes}
              />
            ))}
          </ol>
        ) : (
          <p className="m-0 text-[14px] text-[#a7b3c5]">No comments yet.</p>
        )}

        <div className="mt-4">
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
      </div>
    </div>
  );
}
