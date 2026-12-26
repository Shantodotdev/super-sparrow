import { createFileRoute } from "@tanstack/react-router";
import { ActivityFeed } from "../components/activity-feed";
import { useProject } from "../hooks/use-project";

export const Route = createFileRoute("/$projectSlug/activity")({
  validateSearch: (search: Record<string, unknown>): { actor?: string } => ({
    actor: typeof search.actor === "string" && search.actor ? search.actor : undefined,
  }),
  component: ActivityPage,
});

function ActivityPage() {
  const { actor } = Route.useSearch();
  const navigate = Route.useNavigate();
  const project = useProject();

  return (
    <ActivityFeed
      project={project}
      key={project.id}
      actor={actor}
      onActor={(actor) => void navigate({ search: { actor }, replace: true })}
    />
  );
}
