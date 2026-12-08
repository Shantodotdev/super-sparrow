import type { QueryClient } from "@tanstack/react-query";
import type { ActivityEvent, Issue } from "../lib/types";
import type { Project } from "./resources";

/** Refreshes affected cached resources once per event batch, retaining unrelated project data. */
export function refreshLiveEvents(client: QueryClient, events: ActivityEvent[]): void {
  const projects = client.getQueryData<Project[]>(["projects"]) ?? [];
  const affected = new Set<string>(["activity"]);
  const projectKeys = new Set<string>();
  const issueIDs = new Set<string>();
  const eventIssueKeys = new Set<string>();
  const attachmentIssues = new Set<string>();
  let githubChanged = false;
  for (const event of events) {
    if (event.kind.startsWith("github.") || event.kind === "discord.channel.set") {
      githubChanged = true;
    }
    if (typeof event.payload.issue_key === "string") {
      eventIssueKeys.add(event.payload.issue_key.toUpperCase());
    }
    if (typeof event.payload.key === "string") {
      eventIssueKeys.add(event.payload.key.toUpperCase());
    }
    if (
      event.kind === "attachment.created" ||
      event.kind === "attachment.updated" ||
      event.kind === "attachment.deleted"
    ) {
      if (typeof event.payload.issue_key === "string") {
        attachmentIssues.add(event.payload.issue_key.toUpperCase());
      }
      continue;
    }
    const project = projects.find((p) => p.id === event.project_id);
    if (project) projectKeys.add(project.key);
    if (event.kind === "issue.moved") {
      const source = projects.find((p) => p.id === event.payload.from_project_id);
      if (source) projectKeys.add(source.key);
    }
    switch (event.target_type) {
      case "issue":
        affected.add("milestones");
        if (event.kind === "issue.created") {
          const issue =
            typeof event.payload.key === "string"
              ? client.getQueryData<Issue>(["issue", event.payload.key])
              : undefined;
          if (issue?.id === event.target_id) break;
        }
        affected.add("issues");
        issueIDs.add(event.target_id);
        break;
      case "finding":
      case "review_round":
      case "comment":
        affected.add("issues");
        affected.add("findings");
        affected.add("review-rounds");
        affected.add("comments");
        if (typeof event.payload.issue_id === "string") issueIDs.add(event.payload.issue_id);
        break;
      case "project":
        affected.add("projects");
        affected.add("issues");
        affected.add("labels");
        affected.add("milestones");
        break;
      case "label":
      case "milestone":
        affected.add(event.target_type === "label" ? "labels" : "milestones");
        affected.add("issues");
        break;
      case "actor":
        if (event.kind === "actor.shortcuts_updated") affected.add("keyboard-shortcuts");
        if (event.kind.startsWith("discord.guild_")) affected.add("discord-guilds");
        if (event.kind.startsWith("discord.")) affected.add("discord-links");
        affected.add("actors");
        affected.add("me");
        affected.add("tokens");
        affected.add("sessions");
        break;
    }
  }
  void client.invalidateQueries({
    predicate: (query) => {
      const [resource, key] = query.queryKey;
      if (resource === "subissues") {
        return events.some(
          (event) =>
            event.kind.startsWith("issue.subissue_") &&
            (client.getQueryData<Issue>(["issue", key])?.id === event.target_id ||
              (query.state.data as { issue_id: string }[] | undefined)?.some(
                (item) => item.issue_id === event.target_id,
              )),
        );
      }
      if (resource === "issue") {
        const issue = query.state.data as Issue | undefined;
        return (
          !!issue &&
          (issueIDs.has(issue.id) ||
            events.some(
              (event) =>
                event.project_id === issue.project_id &&
                ["finding", "review_round", "comment"].includes(event.target_type),
            ))
        );
      }
      if (resource === "pull-requests" || resource === "github" || resource === "github-accounts") {
        return githubChanged;
      }
      if (resource === "pull-request") {
        return events.some(
          (event) => event.target_type === "pull_request" && event.target_id === String(key),
        );
      }
      if (resource === "keyboard-shortcuts") return affected.has("keyboard-shortcuts");
      if (resource === "attachments") {
        return typeof key === "string" && attachmentIssues.has(key.toUpperCase());
      }
      if (
        (resource === "review-rounds" ||
          resource === "findings" ||
          resource === "comments" ||
          resource === "activity") &&
        typeof key === "string"
      ) {
        if (!affected.has(resource)) return false;
        const upperKey = key.toUpperCase();
        if (eventIssueKeys.has(upperKey)) return true;
        const issue = client.getQueryData<Issue>(["issue", upperKey]);
        if (issue) {
          if (issueIDs.has(issue.id)) return true;
          if (resource === "activity") {
            return events.some(
              (event) => event.target_id === issue.id || event.payload.issue_id === issue.id,
            );
          }
          return events.some(
            (event) =>
              event.project_id === issue.project_id &&
              ["finding", "review_round", "comment"].includes(event.target_type),
          );
        }
        const prefix = upperKey.split("-")[0];
        return !!prefix && projectKeys.has(prefix);
      }
      if (typeof resource !== "string" || !affected.has(resource)) return false;
      return key === undefined || typeof key !== "string" || projectKeys.has(key);
    },
  });
}
