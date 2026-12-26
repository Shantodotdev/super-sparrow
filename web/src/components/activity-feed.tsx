import { useSuspenseQuery } from "@tanstack/react-query";
import { EventLine } from "../components/event-line";
import { Filter, all } from "../components/filter";
import { PageHeader } from "../components/page-header";
import { formatDate } from "../lib/format";
import type { ActivityEvent } from "../lib/types";
import { useState } from "react";
import { activityQuery, actorsQuery } from "../queries/project";

/** Groups events by the day they happened, newest day and newest event first. */
function byDay(events: ActivityEvent[]): { day: string; events: ActivityEvent[] }[] {
  const days = new Map<string, ActivityEvent[]>();
  for (const event of [...events].reverse()) {
    const day = formatDate(event.created_at);
    const group = days.get(day);
    if (group) group.push(event);
    else days.set(day, [event]);
  }
  return [...days].map(([day, dayEvents]) => ({ day, events: dayEvents }));
}

/** A timeline of what people and agents did, grouped by day and filterable by actor. */
export function ActivityFeed({
  project,
  actor,
  onActor,
}: {
  project?: { id: string; name: string };
  actor: string | undefined;
  onActor: (actor: string | undefined) => void;
}) {
  const [visible, setVisible] = useState(100);
  const { data: allEvents } = useSuspenseQuery(activityQuery);
  const { data: actors } = useSuspenseQuery(actorsQuery);

  const events = project ? allEvents.filter((event) => event.project_id === project.id) : allEvents;
  const actorIDs = new Set(events.map((event) => event.actor_id));
  const actorOptions = actors
    .filter((item) => actorIDs.has(item.id))
    .map((item) => ({ value: item.id, label: item.display_name }));
  const filtered = actor ? events.filter((event) => event.actor_id === actor) : events;
  const days = byDay(filtered.slice(-visible));

  return (
    <>
      <PageHeader
        crumb={project?.name}
        title="Activity"
        description={
          project
            ? "Track what’s happening in this project."
            : "Track what’s happening across your projects, issues, and agents."
        }
      />
      <div className="px-[32px] py-[25px] [&_h2]:mx-0 [&_h2]:my-[25px]">
        <div className="mx-0 mt-0 mb-[20px] flex flex-wrap items-center gap-[12px]">
          <Filter
            name="Actor"
            value={actor ?? all}
            onChange={(value) => onActor(value === all ? undefined : value)}
            options={actorOptions}
          />
        </div>
        {days.length === 0 && <p className="muted text-[#a2aec2]">No activity yet.</p>}
        {days.map(({ day, events: dayEvents }) => (
          <section key={day}>
            <h2>{day}</h2>
            <div className="timeline">
              {dayEvents.map((event) => (
                <EventLine key={event.id} event={event} />
              ))}
            </div>
          </section>
        ))}
        {filtered.length > visible && (
          <button
            type="button"
            className="mt-4 underline"
            onClick={() => setVisible((count) => count + 100)}
          >
            Show older activity
          </button>
        )}
      </div>
    </>
  );
}
