import { useEffect, useRef, useState, type RefObject } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Check,
  CircleCheck,
  CircleDashed,
  CircleX,
  Columns2,
  Diff,
  ExternalLink,
  FileText,
  GitBranch,
  GitMerge,
  Keyboard,
  PanelLeft,
  PanelRight,
  Rows3,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { formatCount, webUrl } from "../../lib/format";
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
  setFullFile,
  toggleHideViewed,
  toggleHideWhitespace,
  toggleWrapLines,
  useReviewStore,
  type ReviewStore,
} from "../../lib/pr-review-store";
import { formatBinding, shortcutDefinitions, type ShortcutID } from "../../lib/shortcuts";
import { usePresence } from "../../hooks/use-presence";
import { Modal } from "../modal";
import { FloatingMenu } from "../floating-menu";
import { useKeyboardShortcuts } from "../keyboard-shortcuts-provider";
import { ShortcutHelp } from "../shortcuts";
import { ButtonContent } from "./button-content";
import { CheckboxMark } from "./checkbox-mark";
import { buttonClass, primaryButtonClass } from "./comment-box";
import { authorName, GitHubAvatar } from "./github-author";
import type { GitHubWrites, WriteAccess } from "./use-github-writes";

const stateStyles: Record<string, string> = {
  open: "border-[#1f5a45] bg-[#10281f] text-[#65dca4]",
  draft: "border-[#2b313a] bg-[#191c22] text-[#c5cfdd]",
  merged: "border-[#4b3a7a] bg-[#1f1832] text-[#c8b4ff]",
  closed: "border-[#713440] bg-[#30191f] text-[#f2a9ae]",
};

const toggleClass =
  "inline-flex items-center gap-1.5 rounded-[10px] border border-[#2a2f39] bg-transparent px-3 py-1.5 text-[13.5px] text-[#b6c2d3] hover:bg-[#171a20] hover:text-[#e3e9f2] aria-pressed:border-[#3a4a78] aria-pressed:bg-[#151c2c] aria-pressed:text-[#d2e0ff]";

/**
 * The review page's header: state, title, and the merge and close actions, then the branches,
 * size, linked issue, and checks.
 */
export function ReviewHeader({
  review,
  projectSlug,
  writes,
  access,
  filesCount,
}: {
  review: PullRequestReview;
  projectSlug: string;
  writes: GitHubWrites;
  access: WriteAccess;
  filesCount: number;
}) {
  const { pull_request: pull, detail } = review;
  const stateKey = pull.state === "open" && pull.draft ? "draft" : pull.state;
  const url = webUrl(pull.url);

  return (
    <header className="shrink-0 border-b border-[#1d2128] bg-[#0b0d10] px-6 pt-5 pb-4">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
        <span
          className={`rounded-full border px-3 py-[3px] text-[13.5px] font-medium ${stateStyles[stateKey]}`}
        >
          {pullRequestStateLabel(pull)}
        </span>
        <h1 className="m-0 min-w-0 truncate text-[21px] font-semibold text-white">
          {pull.title} <span className="font-normal text-[#9aa6b8]">#{pull.number}</span>
        </h1>
        <div className="ml-auto flex flex-wrap items-center gap-2.5">
          {url && (
            <a href={url} target="_blank" rel="noreferrer noopener" className={buttonClass}>
              <ExternalLink aria-hidden="true" className="size-4" /> GitHub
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
              <ButtonContent pending={writes.setState.isPending}>
                {pull.state === "open" ? "Close" : "Reopen"}
              </ButtonContent>
            </button>
          )}
          {pull.state === "open" && <MergeButton review={review} writes={writes} access={access} />}
        </div>
      </div>

      <div className="mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[14px] text-[#b6c2d3]">
        <span className="flex items-center gap-2">
          <GitHubAvatar
            name={authorName(detail.author.name, detail.author.login)}
            url={detail.author.avatar_url}
            className="size-7"
          />
          <span className="font-medium text-white">
            {authorName(detail.author.name, detail.author.login)}
          </span>
        </span>
        <span>{pull.repository}</span>
        <BranchFlow head={pull.head_ref} base={pull.base_ref} />
        <span className="flex items-center gap-2.5 font-medium">
          <span className="font-semibold text-[#2ee68a]">+{formatCount(pull.additions)}</span>
          <span className="font-semibold text-[#ff5c6a]">−{formatCount(pull.deletions)}</span>
        </span>
        <span>
          {formatCount(filesCount)} file{filesCount === 1 ? "" : "s"}
        </span>
        {pull.issue_key && (
          <Link
            to="/$projectSlug/issues/$issue"
            params={{ projectSlug, issue: pull.issue_key }}
            className="font-semibold text-[#4d8dff] hover:text-[#9cc0ff]"
          >
            {pull.issue_key}
          </Link>
        )}
        <ChecksSummary review={review} />
      </div>
      {detail && pull.state === "open" && <MergeNote review={review} />}
    </header>
  );
}

/**
 * The branch the pull request comes from and the one it merges into, as two chips with an arrow.
 * A long name is cut with its full text in the tooltip, and clicking the head branch copies it.
 */
function BranchFlow({ head, base }: { head: string; base: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = () => {
    void navigator.clipboard.writeText(head).then(() => {
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-2 font-mono text-[13px]">
      <button
        type="button"
        title={copied ? "Copied" : `${head} (click to copy)`}
        aria-label={`Copy the branch name ${head}`}
        className="inline-flex max-w-[320px] min-w-0 items-center gap-1.5 rounded-lg border border-[#2b3550] bg-[#151c2e] px-2.5 py-1 text-[#bcd0ff] hover:border-[#3a4a78] hover:bg-[#1a2338]"
        onClick={copy}
      >
        {copied ? (
          <Check aria-hidden="true" className="size-4 shrink-0 text-[#2ee68a]" strokeWidth={2.5} />
        ) : (
          <GitBranch aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.5} />
        )}
        <span className="truncate">{head}</span>
      </button>
      <ArrowRight aria-label="into" className="size-4 shrink-0 text-[#6b7686]" strokeWidth={1.5} />
      <span
        title={base}
        className="inline-flex max-w-[200px] min-w-0 items-center rounded-lg border border-[#2a2f39] bg-[#151920] px-2.5 py-1 text-[#e3e9f2]"
      >
        <span className="truncate">{base}</span>
      </span>
    </span>
  );
}

/** The shortcuts that act on this page, listed by the toolbar's keyboard button. */
const pageShortcuts: ShortcutID[] = [
  ...(Object.keys(shortcutDefinitions) as ShortcutID[]).filter(
    (id) => shortcutDefinitions[id].group === "Pull request page",
  ),
  "up",
  "submit",
  "help",
];

/** The most used keys of the diff view, as the toolbar shows them. */
const guide: { ids: ShortcutID[]; label: string }[] = [
  { ids: ["prNextFile", "prPreviousFile"], label: "File" },
  { ids: ["prNextHunk", "prPreviousHunk"], label: "Change" },
  { ids: ["prToggleViewed"], label: "Viewed" },
  { ids: ["prComment"], label: "Comment" },
];

/**
 * A key guide beside the toolbar, with the person's own bindings; clicking it lists every
 * shortcut of the page. Narrow windows show only the keyboard icon.
 */
function ShortcutGuide({ onShowAll }: { onShowAll: () => void }) {
  const { bindings } = useKeyboardShortcuts();

  return (
    <button
      type="button"
      aria-label="Keyboard shortcuts"
      title="All keyboard shortcuts (?)"
      className="mr-2 inline-flex items-center gap-3.5 rounded-[10px] border-0 bg-transparent px-2.5 py-1.5 text-[14px] text-[#b6c2d3] hover:bg-[#171a20] hover:text-white"
      onClick={onShowAll}
    >
      <Keyboard aria-hidden="true" className="size-[18px]" />
      {guide.map((entry) => (
        <span key={entry.label} className="inline-flex items-center gap-1 max-[1600px]:hidden">
          {entry.ids.map((id) => (
            <kbd
              key={id}
              className="rounded-md border border-[#303641] bg-[#171a20] px-2 py-px font-mono text-[13px] text-[#e3e9f2]"
            >
              {formatBinding(bindings[id])}
            </kbd>
          ))}
          {entry.label}
        </span>
      ))}
    </button>
  );
}

/** The diff view's controls: the tree, file finder, layout, display options, and issue panel. */
export function ReviewToolbar({
  store,
  hasIssue,
  issuePanelOpen,
  onToggleIssuePanel,
  treeOpen,
  onToggleTree,
  onOpenFinder,
}: {
  store: ReviewStore;
  hasIssue: boolean;
  issuePanelOpen: boolean;
  onToggleIssuePanel: () => void;
  treeOpen: boolean;
  onToggleTree: () => void;
  onOpenFinder: () => void;
}) {
  const diffMode = useReviewStore(store, (state) => state.diffMode);
  const fullFile = useReviewStore(store, (state) => state.fullFile);
  const [helpOpen, setHelpOpen] = useState(false);
  const layouts = [
    { mode: "unified", label: "Unified", Icon: Rows3, title: "Unified (X)" },
    {
      mode: "split",
      label: "Split",
      Icon: Columns2,
      title: "Split (X). Narrow windows show one column.",
    },
  ] as const;

  return (
    <div className="ml-auto flex flex-wrap items-center gap-2 py-2">
      <ShortcutGuide onShowAll={() => setHelpOpen(true)} />
      <ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} only={pageShortcuts} />
      <button
        type="button"
        className={toggleClass}
        aria-pressed={treeOpen}
        onClick={onToggleTree}
        title={treeOpen ? "Hide the file tree" : "Show the file tree"}
      >
        <PanelLeft aria-hidden="true" className="size-4" />
        <span className="max-[1280px]:sr-only">Tree</span>
      </button>
      <button type="button" className={toggleClass} onClick={onOpenFinder} title="Find a file (T)">
        <Search aria-hidden="true" className="size-4" />
        <span className="max-[1280px]:sr-only">Find file</span>
      </button>
      <div
        role="group"
        aria-label="Diff layout"
        className="inline-flex gap-[2px] rounded-[12px] border border-[#2a2f39] p-[2px]"
      >
        {layouts.map(({ mode, label, Icon, title }) => (
          <button
            key={mode}
            type="button"
            className="inline-flex items-center gap-1.5 rounded-[9px] border-0 bg-transparent px-3 py-1 text-[13px] text-[#b6c2d3] hover:text-white aria-pressed:bg-[#222b40] aria-pressed:text-white"
            aria-pressed={diffMode === mode}
            onClick={() => setDiffMode(store, mode)}
            title={title}
          >
            <Icon aria-hidden="true" className="size-4" />
            <span className="max-[1280px]:sr-only">{label}</span>
          </button>
        ))}
      </div>
      <div
        role="group"
        aria-label="Lines shown"
        className="inline-flex gap-[2px] rounded-[12px] border border-[#2a2f39] p-[2px]"
      >
        {[
          {
            full: false,
            label: "Changes",
            Icon: Diff,
            title: "Changed lines with a little context",
          },
          { full: true, label: "Full file", Icon: FileText, title: "Every line of the file" },
        ].map(({ full, label, Icon, title }) => (
          <button
            key={label}
            type="button"
            className="inline-flex items-center gap-1.5 rounded-[9px] border-0 bg-transparent px-3 py-1 text-[13px] text-[#b6c2d3] hover:text-white aria-pressed:bg-[#222b40] aria-pressed:text-white"
            aria-pressed={fullFile === full}
            onClick={() => setFullFile(store, full)}
            title={title}
          >
            <Icon aria-hidden="true" className="size-4" />
            <span className="max-[1500px]:sr-only">{label}</span>
          </button>
        ))}
      </div>
      <ViewOptions store={store} />
      {hasIssue && (
        <button
          type="button"
          className={toggleClass}
          aria-pressed={issuePanelOpen}
          onClick={onToggleIssuePanel}
          title="Show the linked issue's plan and findings"
        >
          <PanelRight aria-hidden="true" className="size-4" />
          <span className="max-[1280px]:sr-only">Issue</span>
        </button>
      )}
    </div>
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
  const menu = usePresence(open, 140);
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
        <SlidersHorizontal aria-hidden="true" className="size-4" />
        <span className="max-[1280px]:sr-only">View</span>
        {active > 0 && <span className="text-[13px] text-[#9fb6ff]">{active}</span>}
      </button>
      {menu.present && (
        <FloatingMenu
          anchor={anchor}
          closing={menu.closing}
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
                className="flex w-full items-center gap-2.5 rounded border-0 bg-transparent px-2.5 py-2 text-left text-[14px] text-[#d7dfeb] hover:bg-[#1b2027]"
                onClick={option.toggle}
              >
                <CheckboxMark checked={option.checked} />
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
  const menu = usePresence(open, 140);
  const anchor = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLUListElement>(null);
  useDismissMenu(open, anchor, content, () => setOpen(false));
  const checks = review.detail.checks;
  const summary = summarizeChecks(checks);
  if (summary === "none") return null;

  const icon = {
    success: <CircleCheck aria-hidden="true" className="size-4 text-[#65dca4]" />,
    failure: <CircleX aria-hidden="true" className="size-4 text-[#f2a9ae]" />,
    pending: <CircleDashed aria-hidden="true" className="size-4 text-[#f2c464]" />,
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
      {menu.present && (
        <FloatingMenu
          anchor={anchor}
          closing={menu.closing}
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
                  className="flex items-center gap-2 rounded px-2 py-1.5 text-[14px] text-[#c5cfdd]"
                >
                  {icon[outcome]}
                  <span className="min-w-0 flex-1 truncate">{check.name}</span>
                  <span className="text-[13px] text-[#a7b3c5]">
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
  return <p className="m-0 mt-2 text-[13.5px] text-[#f2c464]">{blocker}</p>;
}

/**
 * Merges with one of the methods the repository allows, after the person confirms in a dialog.
 * GitHub refuses the merge if new commits arrived since the page loaded.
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
  const blocker = mergeBlocker(detail);
  const chosen = method && detail.merge_methods.includes(method) ? method : detail.merge_methods[0];
  const close = () => {
    if (!writes.merge.isPending) setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        className={primaryButtonClass}
        disabled={!access.ready || detail.merge_methods.length === 0}
        title={access.ready ? (blocker ?? undefined) : access.reason}
        onClick={() => setOpen(true)}
      >
        <GitMerge aria-hidden="true" className="size-4" /> Merge
      </button>
      <Modal
        open={open}
        onClose={close}
        className="w-[min(100%,460px)] rounded-[10px] border border-[#303641] bg-[#12151a] p-[24px] shadow-[0_20px_70px_#000a]"
        label="Merge pull request"
      >
        <h2 className="m-0 mb-3">Merge pull request?</h2>
        {detail.merge_methods.length > 1 && (
          <div role="radiogroup" aria-label="Merge method" className="mb-1">
            {detail.merge_methods.map((item) => (
              <button
                key={item}
                type="button"
                role="radio"
                aria-checked={item === chosen}
                className="flex w-full items-center gap-2.5 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-[14px] text-[#d7dfeb] hover:bg-[#1b2027] aria-checked:bg-[#1c2438] aria-checked:text-white"
                onClick={() => setMethod(item)}
              >
                <span
                  aria-hidden="true"
                  className={`size-4 shrink-0 rounded-full ${
                    item === chosen
                      ? "border-[5px] border-[#5379ff] bg-white"
                      : "border border-[#4a5260]"
                  }`}
                />
                {mergeMethodLabels[item]}
              </button>
            ))}
          </div>
        )}
        {blocker && <p className="m-0 mt-2 text-[13.5px] text-[#f2c464]">{blocker}</p>}
        <div className="mt-[22px] flex justify-end gap-[8px]">
          <button
            autoFocus
            type="button"
            className="rounded-full border border-[#303641] bg-[#14171c] px-[15px] py-[10px] font-[550] hover:bg-[#20242b] disabled:opacity-50"
            disabled={writes.merge.isPending}
            onClick={close}
          >
            Cancel
          </button>
          {chosen && (
            <button
              type="button"
              className={primaryButtonClass}
              disabled={writes.merge.isPending || blocker !== null}
              onClick={() =>
                writes.merge.mutate(
                  { sha: detail.head_sha, mergeMethod: chosen },
                  { onSuccess: () => setOpen(false) },
                )
              }
            >
              <ButtonContent pending={writes.merge.isPending}>
                {mergeMethodLabels[chosen]}
              </ButtonContent>
            </button>
          )}
        </div>
      </Modal>
    </>
  );
}
