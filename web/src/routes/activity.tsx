import { createFileRoute } from "@tanstack/react-router";
import { ActivityFeed } from "../components/activity-feed";

export const Route = createFileRoute("/activity")({
  validateSearch: (search: Record<string, unknown>): { actor?: string } => ({
    actor: typeof search.actor === "string" && search.actor ? search.actor : undefined,
  }),
  component: ActivityPage,
});

function ActivityPage() {
  const { actor } = Route.useSearch();
  const navigate = Route.useNavigate();

  return (
    <ActivityFeed
      actor={actor}
      onActor={(actor) => void navigate({ search: { actor }, replace: true })}
    />
  );
}
