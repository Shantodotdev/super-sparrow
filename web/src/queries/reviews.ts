import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { apiWrite } from "../lib/api";
import type { Finding, FindingSeverity, ReviewRound } from "../lib/types";
import { findingsQuery } from "./findings";
import { issueEventsQuery, issueFindingsQuery, issueReviewRoundsQuery } from "./issue-resources";
import { issueQuery } from "./issues";
import { reviewRoundsQuery } from "./project";

/** Refreshes derived counts and history for one issue after publishing committed review data. */
function refreshReviews(client: QueryClient, issueKey: string) {
  void client.invalidateQueries({ queryKey: issueReviewRoundsQuery(issueKey).queryKey });
  void client.invalidateQueries({ queryKey: issueFindingsQuery(issueKey).queryKey });
  void client.invalidateQueries({ queryKey: issueQuery(issueKey).queryKey });
  void client.invalidateQueries({ queryKey: issueEventsQuery(issueKey).queryKey });
  void client.invalidateQueries({ queryKey: ["issues"] });
  void client.invalidateQueries({ queryKey: ["activity"], exact: true });
}

/** Starts a review and publishes it before background reads complete. */
export function useStartReview(issueKey: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (coverage: string) =>
      apiWrite<{ round: ReviewRound }>(
        `/api/issues/${encodeURIComponent(issueKey)}/reviews`,
        "POST",
        { plan_coverage: coverage },
      ),
    onSuccess: ({ round }) => {
      const scopedKey = issueReviewRoundsQuery(issueKey).queryKey;
      void client.cancelQueries({ queryKey: scopedKey });
      client.setQueryData<ReviewRound[]>(scopedKey, (current) =>
        current ? [...current.filter((item) => item.id !== round.id), round] : [round],
      );
      client.setQueryData(reviewRoundsQuery.queryKey, (current) =>
        current ? [...current.filter((item) => item.id !== round.id), round] : current,
      );
      refreshReviews(client, issueKey);
    },
  });
}

/** Finishes a round while retaining its findings and their independent lifecycles. */
export function useFinishReview(issueKey: string, round: number) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (summary: string) =>
      apiWrite<{ round: ReviewRound }>(
        `/api/issues/${encodeURIComponent(issueKey)}/reviews/${round}/finish`,
        "POST",
        { summary },
      ),
    onSuccess: ({ round }) => {
      const scopedKey = issueReviewRoundsQuery(issueKey).queryKey;
      void client.cancelQueries({ queryKey: scopedKey });
      client.setQueryData<ReviewRound[]>(scopedKey, (current) =>
        current?.map((item) => (item.id === round.id ? round : item)),
      );
      client.setQueryData(reviewRoundsQuery.queryKey, (current) =>
        current?.map((item) => (item.id === round.id ? round : item)),
      );
      refreshReviews(client, issueKey);
    },
  });
}

/** The creation fields accepted by the finding API, without actor or lifecycle metadata. */
export type NewFinding = {
  severity: FindingSeverity;
  title: string;
  problem: string;
  fix: string;
  evidence: string;
  file_path: string;
  line?: number;
};

/** Adds a finding to the active round; the server derives its author from the session. */
export function useCreateFinding(issueKey: string, round: number) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: NewFinding) =>
      apiWrite<{ finding: Finding }>(
        `/api/issues/${encodeURIComponent(issueKey)}/reviews/${round}/findings`,
        "POST",
        input,
      ),
    onSuccess: ({ finding }) => {
      const scopedKey = issueFindingsQuery(issueKey).queryKey;
      void client.cancelQueries({ queryKey: scopedKey });
      client.setQueryData<Finding[]>(scopedKey, (current) =>
        current ? [...current.filter((item) => item.id !== finding.id), finding] : [finding],
      );
      client.setQueryData(findingsQuery.queryKey, (current) =>
        current ? [...current.filter((item) => item.id !== finding.id), finding] : current,
      );
      refreshReviews(client, issueKey);
    },
  });
}

/** A finding to file from a GitHub review thread, with the round summary used if one is opened. */
export type ThreadFinding = NewFinding & { roundSummary: string };

/**
 * Files a finding from a GitHub review thread and marks it Fix, so agents pick it up. It joins the
 * round in progress when there is one; otherwise it opens a round for it and finishes that round
 * at once, so no review is left in progress.
 */
export function useCreateFindingFromThread(issueKey: string) {
  const client = useQueryClient();
  const issuePath = `/api/issues/${encodeURIComponent(issueKey)}`;

  return useMutation({
    mutationFn: async ({ roundSummary, ...input }: ThreadFinding) => {
      const rounds = await client.fetchQuery({ ...issueReviewRoundsQuery(issueKey), staleTime: 0 });
      const open = rounds.find((round) => round.finished_at === null);
      const round =
        open ?? (await apiWrite<{ round: ReviewRound }>(`${issuePath}/reviews`, "POST", {})).round;

      const { finding } = await apiWrite<{ finding: Finding }>(
        `${issuePath}/reviews/${round.number}/findings`,
        "POST",
        input,
      );
      if (!open) {
        await apiWrite(`${issuePath}/reviews/${round.number}/finish`, "POST", {
          summary: roundSummary,
        });
      }

      return (
        await apiWrite<{ finding: Finding }>(
          `${issuePath}/reviews/${round.number}/findings/${finding.number}/status`,
          "POST",
          { status: "fix" },
        )
      ).finding;
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: findingsQuery.queryKey, exact: true });
      void client.invalidateQueries({ queryKey: reviewRoundsQuery.queryKey });
      refreshReviews(client, issueKey);
    },
  });
}
