import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Icon, type IconName } from "../components/icon";
import { PageHeader } from "../components/page-header";
import { meQuery } from "../queries/project";

export const Route = createFileRoute("/integrations")({
  staticData: { section: "integrations" },
  component: IntegrationsPage,
});

type IntegrationCard = {
  id: string;
  name: string;
  category: "Agent" | "Development" | "Communication" | "Productivity";
  description: string;
  status: "available" | "planned";
  icon: IconName;
  accent: string;
  to?: "/settings/cli" | "/settings/github" | "/settings/discord" | "/settings";
  actionLabel?: string;
  ownerOnly?: boolean;
};

const integrationCards: IntegrationCard[] = [
  {
    id: "claude-codex-mcp",
    name: "Claude Code & Codex CLI",
    category: "Agent",
    description:
      "Connect local CLI and MCP sessions with actor attribution, structured results, and scoped tokens.",
    status: "available",
    icon: "terminal",
    accent: "text-[#4fc3f7]",
    to: "/settings/cli",
    actionLabel: "Configure CLI",
  },
  {
    id: "antigravity",
    name: "Antigravity Agent",
    category: "Agent",
    description:
      "First-class agent identity, remote OAuth scopes, and interactive MCP Apps views inside sessions.",
    status: "planned",
    icon: "sparkles",
    accent: "text-[#a574ff]",
  },
  {
    id: "github",
    name: "GitHub",
    category: "Development",
    description:
      "Sync pull requests, checks, review states, and link repositories directly to Super Sparrow projects.",
    status: "available",
    icon: "github",
    accent: "text-[#edf0f6]",
    to: "/settings/github",
    actionLabel: "Manage GitHub",
    ownerOnly: true,
  },
  {
    id: "discord",
    name: "Discord",
    category: "Communication",
    description:
      "Route shared project updates and commands to approved Discord channels while keeping personal tasks private.",
    status: "available",
    icon: "message-square",
    accent: "text-[#7890ff]",
    to: "/settings/discord",
    actionLabel: "Manage Discord",
    ownerOnly: true,
  },
  {
    id: "google-calendar",
    name: "Google Calendar",
    category: "Productivity",
    description:
      "Pull fixed calendar commitments into your private personal planner to protect deep focus windows.",
    status: "planned",
    icon: "calendar",
    accent: "text-[#44ce91]",
  },
  {
    id: "tokens",
    name: "Agent Tokens & Access",
    category: "Agent",
    description:
      "Issue, inspect, and revoke scoped agent tokens for personal planning, code review, and reports.",
    status: "available",
    icon: "lock",
    accent: "text-[#f2c464]",
    to: "/settings",
    actionLabel: "Open tokens",
  },
];

/** System-level overview of connected and upcoming agent, development, and calendar integrations. */
function IntegrationsPage() {
  const identity = useQuery(meQuery);
  const isOwner = identity.data?.role === "owner";

  return (
    <>
      <PageHeader
        crumb="System / Integrations"
        title="Integrations"
        description="Connect AI agents, repositories, calendars, and team channels to your workspace."
      />

      <div className="grid grid-cols-2 gap-4 px-[26px] pt-6 pb-10 max-[900px]:grid-cols-1 max-[700px]:px-4">
        {integrationCards.map((item) => {
          const canOpen = item.to && (!item.ownerOnly || isOwner);
          return (
            <section
              key={item.id}
              className="flex flex-col justify-between gap-4 rounded-xl border border-[#242933] bg-[#101318] p-5 transition-colors hover:border-[#343c4a]"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="grid size-10 place-items-center rounded-xl border border-[#2c3340] bg-[#151922]">
                      <Icon name={item.icon} className={`size-5 ${item.accent}`} />
                    </span>
                    <div>
                      <h2 className="text-[15px] font-semibold text-[#edf0f6]">{item.name}</h2>
                      <span className="text-[12px] text-[#8290a5]">{item.category}</span>
                    </div>
                  </div>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                      item.status === "available"
                        ? "border-[#226449] bg-[#142e25] text-[#65dca4]"
                        : "border-[#323946] bg-[#1a1f28] text-[#9aa8bd]"
                    }`}
                  >
                    {item.status === "available" ? "Available" : "Planned"}
                  </span>
                </div>
                <p className="mt-3 text-[13px] leading-relaxed text-[#9ba9be]">
                  {item.description}
                </p>
              </div>
              <div className="flex items-center justify-end">
                {canOpen && item.to ? (
                  <Link
                    to={item.to}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#303641] bg-[#14171c] px-3.5 py-1.5 text-[13px] font-medium text-[#e4eaf4] transition-colors hover:bg-[#20252f]"
                  >
                    {item.actionLabel}
                    <Icon name="arrow-right" className="size-3.5" />
                  </Link>
                ) : item.ownerOnly && !isOwner ? (
                  <span className="text-[12px] text-[#7f8ea3]">Owner permission required</span>
                ) : (
                  <span className="text-[12px] text-[#7f8ea3]">Coming in upcoming phase</span>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}
