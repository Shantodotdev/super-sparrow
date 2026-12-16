import { createFileRoute, Link } from "@tanstack/react-router";
import { Icon, type IconName } from "../components/icon";
import { PageHeader } from "../components/page-header";
import { useProject } from "../hooks/use-project";
import { loadQuery } from "../queries/options";
import { projectsQuery } from "../queries/project";

export const Route = createFileRoute("/$projectSlug/alerts")({
  staticData: { section: "alerts" },
  loader: async ({ context }) => {
    await loadQuery(context.queryClient, projectsQuery);
  },
  component: ProjectAlertsPage,
});

const upcomingSignals: Array<{ icon: IconName; title: string; detail: string; accent: string }> = [
  {
    icon: "shield-alert",
    title: "Failed CI runs & broken builds",
    detail: "Automatically capture failing GitHub workflows and recurring test failures.",
    accent: "text-[#f38b8b]",
  },
  {
    icon: "triangle-alert",
    title: "Deployment & webhook errors",
    detail: "Surface stalled deploys, delivery retries, and signature verification failures.",
    accent: "text-[#f2c464]",
  },
  {
    icon: "lock",
    title: "Security notifications",
    detail: "Track dependency advisories and critical findings without leaving the project.",
    accent: "text-[#a574ff]",
  },
];

/** Project-level Alerts page with an intentional empty state ready for CI and deployment signals. */
function ProjectAlertsPage() {
  const project = useProject();

  return (
    <>
      <PageHeader
        crumb={`${project.name} / Alerts`}
        title="Alerts"
        description="Operational signals, failed checks, and security alerts for this project."
        action={
          <Link
            to="/integrations"
            className="inline-flex shrink-0 items-center gap-2 rounded-full border border-[#303641] bg-[#14171c] px-[15px] py-[8px] font-[550] whitespace-nowrap text-[#edf0f6] transition-colors hover:bg-[#20242b]"
          >
            <Icon name="blocks" className="text-[#a574ff]" /> Manage integrations
          </Link>
        }
      />

      <div className="grid gap-5 px-[26px] pt-6 pb-10 max-[700px]:px-4">
        <section className="grid justify-items-center gap-3 rounded-xl border border-dashed border-[#2b3039] bg-[#0c0e12] px-6 py-14 text-center">
          <span className="grid size-12 place-items-center rounded-full border border-[#2c3340] bg-[#141821] text-[#44ce91]">
            <Icon name="circle-check" className="size-6" />
          </span>
          <h2 className="text-[17px] font-semibold text-[#edf0f6]">All clear in {project.name}</h2>
          <p className="max-w-[520px] text-sm leading-relaxed text-[#9ba9be]">
            No active alerts right now. As CI checks, deployment hooks, and security monitors are
            connected, actionable alerts will appear here and route into your personal Inbox.
          </p>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/$projectSlug/pulls"
              params={{ projectSlug: project.slug }}
              search={{ state: "open" }}
              className="rounded-full border border-[#303641] bg-[#14171c] px-4 py-2 text-[13px] font-medium text-[#dbe3f0] transition-colors hover:bg-[#20242b]"
            >
              Inspect pull requests →
            </Link>
            <Link
              to="/inbox"
              className="rounded-full border border-[#2a385c] bg-[#131b30] px-4 py-2 text-[13px] font-medium text-[#9cb6ff] transition-colors hover:bg-[#1a2542]"
            >
              Open Inbox
            </Link>
          </div>
        </section>

        <section aria-label="Planned alert sources">
          <h2 className="mb-3 text-[13px] font-medium tracking-wide text-[#8290a5] uppercase">
            Signal sources
          </h2>
          <div className="grid grid-cols-3 gap-3 max-[900px]:grid-cols-1">
            {upcomingSignals.map((signal) => (
              <div
                key={signal.title}
                className="rounded-xl border border-[#232832] bg-[#101318] p-4"
              >
                <div className="mb-2 flex items-center gap-2.5">
                  <Icon name={signal.icon} className={`size-[18px] ${signal.accent}`} />
                  <strong className="text-[14px] font-semibold text-[#edf0f6]">
                    {signal.title}
                  </strong>
                </div>
                <p className="text-[13px] leading-relaxed text-[#94a2b8]">{signal.detail}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
