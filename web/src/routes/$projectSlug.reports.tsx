import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Icon } from "../components/icon";
import { PageHeader } from "../components/page-header";
import { useProject } from "../hooks/use-project";
import { issueStatusLabel, issueStatuses } from "../lib/issue-status";
import { loadQuery } from "../queries/options";
import { projectsQuery } from "../queries/project";
import { projectIssuesQuery } from "../queries/project-resources";

export const Route = createFileRoute("/$projectSlug/reports")({
  staticData: { section: "reports" },
  loader: async ({ context, params }) => {
    const projects = await loadQuery(context.queryClient, projectsQuery);
    const project = projects.find((item) => item.slug === params.projectSlug);
    if (!project) return;
    void context.queryClient.prefetchQuery(projectIssuesQuery(project.key));
  },
  component: ProjectReportsPage,
});

const statusBarColor: Record<string, string> = {
  backlog: "bg-[#65748b]",
  todo: "bg-[#8ba7ff]",
  in_progress: "bg-[#4c7aff]",
  in_review: "bg-[#a574ff]",
  done: "bg-[#44ce91]",
  canceled: "bg-[#4b5362]",
};

/** Project Reports foundation showing live issue summary metrics and an empty state for custom charts. */
function ProjectReportsPage() {
  const project = useProject();
  const { data: allIssues = [] } = useQuery(projectIssuesQuery(project.key));
  const issues = allIssues.filter((item) => item.project_id === project.id);

  const openCount = issues.filter((i) => i.status !== "done" && i.status !== "canceled").length;
  const doneCount = issues.filter((i) => i.status === "done").length;
  const inReviewCount = issues.filter((i) => i.status === "in_review").length;
  const openFindings = issues.reduce((sum, i) => sum + i.unresolved_findings, 0);

  const metrics = [
    { label: "Open issues", value: openCount, accent: "text-[#4fc3f7]" },
    { label: "In review", value: inReviewCount, accent: "text-[#a574ff]" },
    { label: "Completed", value: doneCount, accent: "text-[#44ce91]" },
    { label: "Open findings", value: openFindings, accent: "text-[#f2c464]" },
  ];

  return (
    <>
      <PageHeader
        crumb={`${project.name} / Reports`}
        title="Reports"
        description="Live project metrics and space for validated custom dashboards."
        action={
          <Link
            to="/$projectSlug/issues"
            params={{ projectSlug: project.slug }}
            className="inline-flex shrink-0 items-center gap-2 rounded-full border border-[#303641] bg-[#14171c] px-[15px] py-[8px] font-[550] whitespace-nowrap text-[#edf0f6] transition-colors hover:bg-[#20242b]"
          >
            <Icon name="list-todo" className="text-[#4fc3f7]" /> View issues
          </Link>
        }
      />

      <div className="grid gap-5 px-[26px] pt-6 pb-10 max-[700px]:px-4">
        <div className="grid grid-cols-4 gap-3 max-[900px]:grid-cols-2">
          {metrics.map((metric) => (
            <div
              key={metric.label}
              className="rounded-xl border border-[#242933] bg-[#101318] px-4 py-4"
            >
              <div className="text-[12px] font-medium text-[#8a99af]">{metric.label}</div>
              <div className={`mt-2 text-[28px] font-semibold tabular-nums ${metric.accent}`}>
                {metric.value}
              </div>
            </div>
          ))}
        </div>

        <section className="rounded-xl border border-[#242933] bg-[#101318] p-5">
          <div className="mb-4 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-[15px] font-semibold text-[#edf0f6]">Issues by status</h2>
              <p className="mt-1 text-[13px] text-[#8d9cb2]">
                Live breakdown from {issues.length} tracked{" "}
                {issues.length === 1 ? "issue" : "issues"}.
              </p>
            </div>
          </div>
          <div className="grid gap-3">
            {issueStatuses.map((status) => {
              const count = issues.filter((item) => item.status === status).length;
              const pct = issues.length ? Math.round((count / issues.length) * 100) : 0;
              return (
                <div
                  key={status}
                  className="grid grid-cols-[120px_1fr_56px] items-center gap-3 text-[13px]"
                >
                  <span className="text-[#c5cfdd]">{issueStatusLabel[status]}</span>
                  <div className="h-2.5 overflow-hidden rounded-full bg-[#1e232c]">
                    <div
                      className={`h-full rounded-full transition-all ${statusBarColor[status] ?? "bg-[#4c7aff]"}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="text-right font-medium text-[#a2b0c4] tabular-nums">
                    {count}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="grid justify-items-center gap-3 rounded-xl border border-dashed border-[#2b3039] bg-[#0c0e12] px-6 py-12 text-center">
          <Icon name="bar-chart-3" className="size-8 text-[#78869a]" />
          <h2 className="text-[16px] font-semibold text-[#edf0f6]">
            Custom & agent-authored reports
          </h2>
          <p className="max-w-[520px] text-sm leading-relaxed text-[#9ba9be]">
            Validated custom dashboards, review turnaround trends, CI pass rates, and versioned
            agent-created reports will appear here with preview and rollback support.
          </p>
        </section>
      </div>
    </>
  );
}
