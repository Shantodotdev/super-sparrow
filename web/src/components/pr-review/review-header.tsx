import { useEffect, useRef, useState, type RefObject } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  CircleCheck,
  CircleDashed,
  CircleX,
  Columns2,
  ExternalLink,
  GitMerge,
  PanelLeft,
  PanelRight,
  Rows3,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { webUrl } from "../../lib/format";
import { pullRequestStateLabel } from "../../lib/pull-requests";
import {
  checkOutcome,
  mergeBlocker,
  mergeMethodLabels,
  summarizeChecks,
  type MergeMethod,
  type PullRequestReview,
} from "../../lib/pull-request-review";
import {
  setDiffMode,
  toggleHideViewed,
  toggleHideWhitespace,
  toggleWrapLines,
  useReviewStore,
  type ReviewStore,
} from "../../lib/pr-review-store";
import { FloatingMenu } from "../floating-menu";
import { buttonClass, primaryButtonClass } from "./comment-box";
import type { GitHubWrites, WriteAccess } from "./use-github-writes";

const stateStyles: Record<string, string> = {
  open: "border-[#1f5a45] bg-[#10281f] text-[#65dca4]",
  draft: "border-[#2b313a] bg-[#191c22] text-[#c5cfdd]",
  merged: "border-[#4b3a7a] bg-[#1f1832] text-[#c8b4ff]",
  closed: "border-[#713440] bg-[#30191f] text-[#f2a9ae]",
};

const toggleClass =
  "inline-flex items-center gap-1.5 rounded-md border border-[#2a2f39] bg-transparent px-2 py-1 text-[12px] text-[#9ba9bc] hover:bg-[#171a20] hover:text-[#e3e9f2] aria-pressed:border-[#3a4a78] aria-pressed:bg-[#151c2c] aria-pressed:text-[#d2e0ff]";

/**
 * The review page's header: state, title, branches and size, the linked issue, checks, view
 * toggles, the file finder, and the merge and close actions.
 */
export function ReviewHeader({
  review,
  projectSlug,
  store,
  writes,
  access,
  filesCount,
  issuePanelOpen,
  onToggleIssuePanel,
  treeOpen,
  onToggleTree,
  onOpenFinder,
}: {
  review: PullRequestReview;
  projectSlug: string;
  store: ReviewStore;
  writes: GitHubWrites;
  access: WriteAccess;
  filesCount: number;
  issuePanelOpen: boolean;
  onToggleIssuePanel: () => void;
  treeOpen: boolean;
  onToggleTree: () => void;
  onOpenFinder: () => void;
}) {
  const { pull_request: pull, detail } = review;
  const stateKey = pull.state === "open" && pull.draft ? "draft" : pull.state;
  const diffMode = useReviewStore(store, (state) => state.diffMode);
  const url = webUrl(pull.url);

  return (
    <header className="shrink-0 border-b border-[#1d2128] bg-[#0b0d10] px-5 pt-3 pb-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Link
          to="/$projectSlug/pulls"
          params={{ projectSlug }}
          search={{ state: "open" }}
          className="inline-flex items-center gap-1 text-[12.5px] text-[#8a96a8] hover:text-[#e3e9f2]"
        >
          <ArrowLeft aria-hidden="true" className="size-3.5" /> Pull requests
        </Link>
        <span
          className={`rounded-full border px-2.5 py-[2px] text-[12px] ${stateStyles[stateKey]}`}
        >
          {pullRequestStateLabel(pull)}
        </span>
        <h1 className="m-0 min-w-0 truncate text-[17px] font-semibold text-[#f5f6fa]">
          {pull.title} <span className="font-normal text-[#7d8899]">#{pull.number}</span>
        </h1>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {url && (
            <a href={url} target="_blank" rel="noreferrer noopener" className={buttonClass}>
              <ExternalLink aria-hidden="true" className="size-3.5" /> GitHub
            </a>
          )}
          {pull.state !== "merged" && (
            <button
              type="button"
              className={buttonClass}
              disabled={!access.ready || writes.setState.isPending}
              title={access.ready ? undefined : access.reason}
              onClick={() => writes.setState.mutate(pull.state === "open" ? "closed" : "open")}
            >
              {pull.state === "open" ? "Close" : "Reopen"}
            </button>
          )}
          {pull.state === "open" && <MergeButton review={review} writes={writes} access={access} />}
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] text-[#8a96a8]">
        <span>
          {pull.repository} · @{pull.author_login}
        </span>
        <code className="rounded bg-[#151920] px-1.5 py-px text-[12px] text-[#c5cfdd]">
          {pull.head_ref} → {pull.base_ref}
        </code>
        <span>
          <span className="text-[#65dca4]">+{pull.additions}</span>{" "}
          <span className="text-[#f2a9ae]">−{pull.deletions}</span> · {filesCount} file
          {filesCount === 1 ? "" : "s"}
        </span>
        {pull.issue_key && (
          <Link
            to="/$projectSlug/issues/$issue"
            params={{ projectSlug, issue: pull.issue_key }}
            className="text-[#719bff] hover:text-[#d2e0ff]"
          >
            {pull.issue_key}
          </Link>
        )}
        <ChecksSummary review={review} />

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            className={toggleClass}
            aria-pressed={treeOpen}
            onClick={onToggleTree}
            title={treeOpen ? "Hide the file tree" : "Show the file tree"}
          >
            <PanelLeft aria-hidden="true" className="size-3.5" />
            <span className="max-[1280px]:sr-only">Tree</span>
          </button>
          <button
            type="button"
            className={toggleClass}
            onClick={onOpenFinder}
            title="Find a file (T)"
          >
            <Search aria-hidden="true" className="size-3.5" />
            <span className="max-[1280px]:sr-only">Find file</span>
          </button>
          <div role="group" aria-label="Diff layout" className="inline-flex gap-1">
            <button
              type="button"
              className={toggleClass}
              aria-pressed={diffMode === "unified"}
              onClick={() => setDiffMode(store, "unified")}
              title="Unified (X)"
            >
              <Rows3 aria-hidden="true" className="size-3.5" />
              <span className="max-[1280px]:sr-only">Unified</span>
            </button>
            <button
              type="button"
              className={toggleClass}
              aria-pressed={diffMode === "split"}
              onClick={() => setDiffMode(store, "split")}
              title="Split (X). Narrow windows show one column."
            >
              <Columns2 aria-hidden="true" className="size-3.5" />
              <span className="max-[1280px]:sr-only">Split</span>
            </button>
          </div>
          <ViewOptions store={store} />
          {pull.issue_key && (
            <button
              type="button"
              className={toggleClass}
              aria-pressed={issuePanelOpen}
              onClick={onToggleIssuePanel}
              title="Show the linked issue's plan and findings"
            >
              <PanelRight aria-hidden="true" className="size-3.5" />
              <span className="max-[1280px]:sr-only">Issue</span>
            </button>
          )}
        </div>
      </div>
      {detail && pull.state === "open" && <MergeNote review={review} />}
    </header>
  );
}

/**
 * Closes a header menu on a click outside it and its button, or on Escape. `content` wraps the
 * menu's children, since the menu itself renders in the top layer.
 */
function useDismissMenu(
  open: boolean,
  anchor: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
  close: () => void,
) {
  useEffect(() => {
    if (!open) return;

    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!anchor.current?.contains(target) && !content.current?.contains(target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close();
      anchor.current?.focus();
    };

    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open, anchor, content, close]);
}

/** Wrapping, whitespace, and viewed-file display options, kept in one menu to save room. */
function ViewOptions({ store }: { store: ReviewStore }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useDismissMenu(open, anchor, content, () => setOpen(false));
  const wrapLines = useReviewStore(store, (state) => state.wrapLines);
  const hideWhitespace = useReviewStore(store, (state) => state.hideWhitespace);
  const hideViewed = useReviewStore(store, (state) => state.hideViewed);
  const active = [wrapLines, hideWhitespace, hideViewed].filter(Boolean).length;
  const options = [
    { label: "Wrap long lines", checked: wrapLines, toggle: () => toggleWrapLines(store) },
    {
      label: "Hide whitespace changes",
      checked: hideWhitespace,
      toggle: () => toggleHideWhitespace(store),
    },
    { label: "Hide viewed files", checked: hideViewed, toggle: () => toggleHideViewed(store) },
  ];

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={toggleClass}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-pressed={active > 0}
        title="View options"
        onClick={() => setOpen((value) => !value)}
      >
        <SlidersHorizontal aria-hidden="true" className="size-3.5" />
        <span className="max-[1280px]:sr-only">View</span>
        {active > 0 && <span className="text-[11px] text-[#9fb6ff]">{active}</span>}
      </button>
      {open && (
        <FloatingMenu
          anchor={anchor}
          minWidth={230}
          onDismiss={() => setOpen(false)}
          className="rounded-lg border border-[#303641] bg-[#12151a] p-1 shadow-[0_12px_40px_#000a]"
        >
          <div ref={content} role="menu" aria-label="View options">
            {options.map((option) => (
              <button
                key={option.label}
                type="button"
                role="menuitemcheckbox"
                aria-checked={option.checked}
                className="flex w-full items-center gap-2.5 rounded border-0 bg-transparent px-2.5 py-2 text-left text-[13px] text-[#d7dfeb] hover:bg-[#1b2027]"
                onClick={option.toggle}
              >
                <span
                  aria-hidden="true"
                  className={`grid size-4 place-items-center rounded border text-[11px] ${
                    option.checked
                      ? "border-[#426fff] bg-[#426fff] text-white"
                      : "border-[#3a414d] text-transparent"
                  }`}
                >
                  ✓
                </span>
                {option.label}
              </button>
            ))}
          </div>
        </FloatingMenu>
      )}
    </>
  );
}

/** The checks' overall state with a dropdown listing each run. */
function ChecksSummary({ review }: { review: PullRequestReview }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLUListElement>(null);
  useDismissMenu(open, anchor, content, () => setOpen(false));
  const checks = review.detail.checks;
  const summary = summarizeChecks(checks);
  if (summary === "none") return null;

  const icon = {
    success: <CircleCheck aria-hidden="true" className="size-3.5 text-[#65dca4]" />,
    failure: <CircleX aria-hidden="true" className="size-3.5 text-[#f2a9ae]" />,
    pending: <CircleDashed aria-hidden="true" className="size-3.5 text-[#f2c464]" />,
  };
  const failed = checks.filter((check) => checkOutcome(check) === "failure").length;
  const label =
    summary === "success"
      ? "Checks passed"
      : summary === "failure"
        ? `${failed} check${failed === 1 ? "" : "s"} failed`
        : "Checks running";

  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-expanded={open}
        className="inline-flex items-center gap-1 border-0 bg-transparent p-0 text-inherit hover:text-[#e3e9f2]"
        onClick={() => setOpen((value) => !value)}
      >
        {icon[summary]} {label}
      </button>
      {open && (
        <FloatingMenu
          anchor={anchor}
          minWidth={300}
          onDismiss={() => setOpen(false)}
          className="rounded-lg border border-[#303641] bg-[#12151a] p-1 shadow-[0_12px_40px_#000a]"
        >
          <ul ref={content} className="m-0 max-h-[50vh] list-none overflow-y-auto p-0">
            {checks.map((check, index) => {
              const outcome = checkOutcome(check);
              const href = webUrl(check.html_url);
              return (
                <li
                  key={`${check.name}:${index}`}
                  className="flex items-center gap-2 rounded px-2 py-1.5 text-[12.5px] text-[#c5cfdd]"
                >
                  {icon[outcome]}
                  <span className="min-w-0 flex-1 truncate">{check.name}</span>
                  <span className="text-[11.5px] text-[#8a96a8]">
                    {check.conclusion || check.status}
                  </span>
                  {href && (
                    <a
                      href={href}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="text-[#719bff] hover:text-[#d2e0ff]"
                    >
                      Details
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </FloatingMenu>
      )}
    </>
  );
}

/** Says why the pull request cannot be merged yet, when it cannot. */
function MergeNote({ review }: { review: PullRequestReview }) {
  const blocker = mergeBlocker(review.detail);
  if (!blocker) return null;
  return <p className="m-0 mt-2 text-[12px] text-[#f2c464]">{blocker}</p>;
}

/**
 * Merges with one of the methods the repository allows. GitHub refuses the merge if new
 * commits arrived since the page loaded, and the desktop app asks for confirmation first.
 */
function MergeButton({
  review,
  writes,
  access,
}: {
  review: PullRequestReview;
  writes: GitHubWrites;
  access: WriteAccess;
}) {
  const { detail } = review;
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<MergeMethod | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useDismissMenu(open, anchor, content, () => setOpen(false));
  const blocker = mergeBlocker(detail);
  const chosen = method && detail.merge_methods.includes(method) ? method : detail.merge_methods[0];

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={primaryButtonClass}
        aria-expanded={open}
        disabled={!access.ready || detail.merge_methods.length === 0}
        title={access.ready ? (blocker ?? undefined) : access.reason}
        onClick={() => setOpen((value) => !value)}
      >
        <GitMerge aria-hidden="true" className="size-3.5" /> Merge
      </button>
      {open && chosen && (
        <FloatingMenu
          anchor={anchor}
          minWidth={280}
          onDismiss={() => setOpen(false)}
          className="rounded-lg border border-[#303641] bg-[#12151a] p-3 shadow-[0_12px_40px_#000a]"
        >
          <div ref={content}>
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-2 text-[12px] font-semibold text-[#9ba9bc]">
                Merge method
              </legend>
              {detail.merge_methods.map((item) => (
                <label
                  key={item}
                  className="flex cursor-pointer items-center gap-2 py-1 text-[13px] text-[#d7dfeb]"
                >
                  <input
                    type="radio"
                    name="merge-method"
                    checked={item === chosen}
                    onChange={() => setMethod(item)}
                    className="accent-[#426fff]"
                  />
                  {mergeMethodLabels[item]}
                </label>
              ))}
            </fieldset>
            {blocker && <p className="m-0 mt-2 text-[12px] text-[#f2c464]">{blocker}</p>}
            <button
              type="button"
              className={`${primaryButtonClass} mt-3 w-full justify-center`}
              disabled={writes.merge.isPending || blocker !== null}
              onClick={() =>
                writes.merge.mutate(
                  { sha: detail.head_sha, mergeMethod: chosen },
                  { onSuccess: () => setOpen(false) },
                )
              }
            >
              {writes.merge.isPending ? "Merging…" : mergeMethodLabels[chosen]}
            </button>
          </div>
        </FloatingMenu>
      )}
    </>
  );
}
