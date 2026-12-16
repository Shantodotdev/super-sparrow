import { useQuery } from "@tanstack/react-query";
import { useMatches, useParams } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { countPersonalViews } from "../lib/personal-planner";
import { usePersonalStore } from "../lib/personal-store";
import type { NavSection } from "../lib/types";
import { projectsQuery } from "../queries/project";
import { Icon } from "./icon";
import { NavItem } from "./nav-item";
import { NewProjectModal } from "./new-project-modal";
import { Bone } from "./skeleton";

/** The main navigation. The highlighted item comes from the `section` in the route's static data. */
export function Sidebar() {
  const { data: projects } = useQuery(projectsQuery);
  const { tasks, inbox } = usePersonalStore();
  const { projectSlug } = useParams({ strict: false });
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const section = useMatches({ select: (matches) => matches.at(-1)?.staticData.section });

  const todayCount = countPersonalViews(tasks).today;
  const unreadInboxCount = inbox.filter(
    (item) => !item.resolved && !item.read && !item.snoozedUntil,
  ).length;

  return (
    <>
      <SidebarView
        section={section}
        todayCount={todayCount}
        inboxCount={unreadInboxCount}
        onAddProject={() => setCreating(true)}
      >
        {!projects ? (
          <ProjectNavSkeleton />
        ) : (
          <div className="grid gap-[4px]">
            {projects.map((project) => {
              const expanded = !collapsed.includes(project.id);
              return (
                <section key={project.id} aria-label={`${project.name} project`}>
                  <button
                    className="flex h-[34px] w-full items-center gap-[12px] rounded-[6px] border-0 bg-transparent px-[15px] text-left transition-colors duration-160 hover:bg-[#20252d] rail:justify-center rail:gap-0 rail:p-0 rail:text-[0px]"
                    aria-expanded={expanded}
                    aria-controls={`project-nav-${project.id}`}
                    onClick={() =>
                      setCollapsed((items) =>
                        expanded ? [...items, project.id] : items.filter((id) => id !== project.id),
                      )
                    }
                  >
                    <Icon
                      name="folder"
                      className="project-logo text-[20px] text-[#7890ff] rail:text-[20px]"
                    />
                    <strong className="truncate rail:hidden">{project.name}</strong>
                    <Icon
                      name={expanded ? "chevron-down" : "chevron-right"}
                      className="ml-auto text-[#a5b1c2] rail:hidden"
                    />
                  </button>
                  {expanded && (
                    <div
                      id={`project-nav-${project.id}`}
                      className="mt-[2px] ml-[16px] grid gap-[2px] rail:ml-0 [&_a]:pl-[20px] rail:[&_a]:p-0"
                    >
                      <NavItem
                        to="/$projectSlug/issues"
                        params={{ projectSlug: project.slug }}
                        icon="list-todo"
                        iconClassName="text-[#4fc3f7]"
                        label="Issues"
                        active={projectSlug === project.slug && section === "issues"}
                      />
                      <NavItem
                        to="/$projectSlug/pulls"
                        params={{ projectSlug: project.slug }}
                        icon="git-pull-request"
                        iconClassName="text-[#a574ff]"
                        label="Pull requests"
                        active={projectSlug === project.slug && section === "pulls"}
                      />
                      <NavItem
                        to="/$projectSlug/milestones"
                        params={{ projectSlug: project.slug }}
                        icon="target"
                        iconClassName="text-[#f2c464]"
                        label="Milestones"
                        active={projectSlug === project.slug && section === "milestones"}
                      />
                      <NavItem
                        to="/$projectSlug/alerts"
                        params={{ projectSlug: project.slug }}
                        icon="bell"
                        iconClassName="text-[#f38b8b]"
                        label="Alerts"
                        active={projectSlug === project.slug && section === "alerts"}
                      />
                      <NavItem
                        to="/$projectSlug/reports"
                        params={{ projectSlug: project.slug }}
                        icon="bar-chart-3"
                        iconClassName="text-[#44ce91]"
                        label="Reports"
                        active={projectSlug === project.slug && section === "reports"}
                      />
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </SidebarView>
      <NewProjectModal open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

type SidebarViewProps = {
  section?: NavSection;
  todayCount?: number;
  inboxCount?: number;
  /** Omitted while the app loads, which hides the button. */
  onAddProject?: () => void;
  children: ReactNode;
};

/**
 * The navigation as drawn, with the project list passed in. It needs no data of its own, so the
 * loading screen shows the fixed destinations before anything has arrived.
 */
export function SidebarView({
  section,
  todayCount,
  inboxCount,
  onAddProject,
  children,
}: SidebarViewProps) {
  return (
    <aside className="z-1 flex h-dvh w-[274px] shrink-0 basis-[274px] flex-col border-r border-[#20242b] bg-[#07080a] px-[13px] pt-[24px] pb-4 rail:w-[66px] rail:basis-[66px] rail:px-[8px] rail:py-[20px]">
      <div className="flex items-center justify-center px-[13px] rail:px-[5px]">
        <img
          src="/logo.png"
          className="h-[64px] w-[64px] flex-none rail:h-[40px] rail:w-[40px]"
          alt=""
        />
      </div>
      <nav className="mt-8 min-h-0 flex-1 overflow-y-auto" aria-label="Main navigation">
        <div className="mx-[15px] mb-[8px] flex items-center justify-between text-[12px] font-medium tracking-wide text-[#7f8ea3] uppercase rail:hidden">
          <span>Personal</span>
        </div>
        <div className="grid gap-[2px]">
          <NavItem
            to="/"
            icon="home"
            iconClassName="text-[#8ba7ff]"
            label="Home"
            active={section === "home"}
          />
          <NavItem
            to="/personal"
            icon="square-check"
            iconClassName="text-[#44ce91]"
            label="Personal Issues"
            active={section === "personal"}
            badge={todayCount}
          />
          <NavItem
            to="/calendar"
            icon="calendar"
            iconClassName="text-[#4fc3f7]"
            label="Calendar"
            active={section === "calendar"}
          />
          <NavItem
            to="/inbox"
            icon="inbox"
            iconClassName="text-[#f2c464]"
            label="Inbox"
            active={section === "inbox"}
            badge={inboxCount}
          />
        </div>

        <div className="mx-[15px] mt-[24px] mb-[8px] flex items-center justify-between text-[12px] font-medium tracking-wide text-[#7f8ea3] uppercase rail:justify-center">
          <span className="rail:hidden">Projects</span>
          {onAddProject && (
            <button
              aria-label="Add project"
              className="grid place-items-center border-0 bg-transparent p-1 text-[#9ba9be] transition-colors hover:text-[#edf0f6] rail:mx-auto"
              onClick={onAddProject}
            >
              <Icon name="plus" />
            </button>
          )}
        </div>
        {children}
      </nav>

      <div className="mt-3 border-t border-[#1b1f27] pt-3">
        <div className="mx-[15px] mb-[6px] text-[12px] font-medium tracking-wide text-[#7f8ea3] uppercase rail:hidden">
          System
        </div>
        <div className="grid gap-[2px]">
          <NavItem
            to="/integrations"
            icon="blocks"
            iconClassName="text-[#a574ff]"
            label="Integrations"
            active={section === "integrations"}
          />
          <NavItem
            to="/settings"
            icon="settings"
            label="Settings"
            active={section === "settings"}
          />
        </div>
      </div>
    </aside>
  );
}

/** Placeholder projects, each a folder row with its pages under it. */
export function ProjectNavSkeleton() {
  return (
    <div role="status" aria-label="Loading projects" className="grid gap-3 px-[15px] rail:px-2">
      {["w-28", "w-24"].map((width) => (
        <div key={width} className="grid gap-3">
          <div className="flex items-center gap-3">
            <Bone className="size-5 shrink-0" />
            <Bone className={`h-4 rail:hidden ${width}`} />
          </div>
          {["w-16", "w-24", "w-20"].map((line) => (
            <div key={line} className="ml-5 flex items-center gap-3 rail:hidden">
              <Bone className="size-4 shrink-0" />
              <Bone className={`h-3.5 ${line}`} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
