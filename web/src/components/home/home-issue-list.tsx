import { Link } from "@tanstack/react-router";
import { useProjectSlugs } from "../../hooks/use-project";
import { useIssuePointerPreload } from "../../hooks/use-pointer-preload";
import {
  issuePriorityColor,
  issuePriorityIcon,
  issuePriorityLabel,
  issueStatusLabel,
  statusIcon,
  statusIconColor,
} from "../../lib/issue-status";
import type { Issue } from "../../lib/types";
import { Icon } from "../icon";
import { useIssueContextMenu } from "../issue-context-menu";

/** One-line issue rows that open the issue, with the same right-click menu as the issue list. */
export function HomeIssueList({ issues }: { issues: Issue[] }) {
  const projectSlug = useProjectSlugs();
  const contextMenu = useIssueContextMenu();
  const pointerPreload = useIssuePointerPreload();

  return (
    <>
      {issues.map((issue) => {
        const params = { projectSlug: projectSlug(issue.project_id), issue: issue.key };

        return (
          <Link
            key={issue.id}
            to="/$projectSlug/issues/$issue"
            params={params}
            preload={false}
            {...pointerPreload(params)}
            onContextMenu={contextMenu.open(issue)}
            data-shortcut-row
            className={`flex min-h-[45px] items-center gap-3 rounded-[10px] px-3 text-inherit no-underline hover:bg-[#18191a] ${contextMenu.activeId === issue.id ? "bg-[#18191a]" : ""}`}
          >
            <span className="flex" title={issueStatusLabel[issue.status]}>
              <Icon name={statusIcon[issue.status]} className={statusIconColor[issue.status]} />
            </span>
            <span className="w-[64px] shrink-0 truncate text-[13px] text-[#8290a5] tabular-nums">
              {issue.key}
            </span>
            <span className="min-w-0 flex-1 truncate text-[14px] text-[#eef0f5]">
              {issue.title}
            </span>
            {issue.priority && (
              <span
                className="flex"
                role="img"
                aria-label={`${issuePriorityLabel[issue.priority]} priority`}
                title={`${issuePriorityLabel[issue.priority]} priority`}
              >
                <Icon
                  name={issuePriorityIcon[issue.priority]}
                  className={issuePriorityColor[issue.priority]}
                />
              </span>
            )}
          </Link>
        );
      })}
      {contextMenu.menu}
    </>
  );
}
