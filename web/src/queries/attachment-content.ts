import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiErrorFromText } from "../lib/api";
import { attachmentsQuery } from "./attachments";
import type { Attachment } from "../lib/types";

/** The API path of an attachment's bytes. */
function contentPath(attachment: Pick<Attachment, "id">): string {
  return `/api/attachments/${encodeURIComponent(attachment.id)}/content`;
}

/**
 * An attachment's bytes. The revision is part of the key, so a cached copy never goes stale: a
 * save produces a new revision and so a new entry.
 */
export const attachmentContentQuery = (attachment: Pick<Attachment, "id" | "revision">) =>
  queryOptions({
    queryKey: ["attachment-content", attachment.id, attachment.revision],
    staleTime: Infinity,
    queryFn: async ({ signal }): Promise<ArrayBuffer> => {
      const path = contentPath(attachment);
      const response = await fetch(path, { credentials: "same-origin", signal });
      if (!response.ok) {
        throw apiErrorFromText(
          response.status,
          await response.text().catch(() => ""),
          `GET ${path}`,
        );
      }
      return response.arrayBuffer();
    },
  });

/** The edit to store: the attachment as the editor loaded it and its new bytes. */
export type SaveContentInput = { attachment: Attachment; body: Uint8Array<ArrayBuffer> };

/**
 * Saves new bytes for an attachment against the revision the editor started from. The server
 * answers 409 when someone saved first. On success the issue's attachment list and the content
 * cache move to the new revision.
 */
export function useSaveAttachmentContent(issueKey: string) {
  const client = useQueryClient();

  return useMutation<Attachment, Error, SaveContentInput>({
    mutationFn: async ({ attachment, body }) => {
      const path = `${contentPath(attachment)}?revision=${attachment.revision}`;
      const response = await fetch(path, {
        method: "PUT",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/octet-stream" },
        body,
      });
      const text = await response.text().catch(() => "");
      if (!response.ok) throw apiErrorFromText(response.status, text, `PUT ${path}`);
      return (JSON.parse(text) as { attachment: Attachment }).attachment;
    },
    onSuccess: (saved, { body }) => {
      const key = attachmentsQuery({ issueKey }).queryKey;
      client.setQueryData<Attachment[]>(key, (current) =>
        current?.map((item) => (item.id === saved.id ? saved : item)),
      );
      client.setQueryData(attachmentContentQuery(saved).queryKey, body.slice().buffer);
      void client.invalidateQueries({ queryKey: ["attachments", issueKey.toUpperCase()] });
    },
  });
}

/** Returns a function that refreshes an issue's attachments, so a viewer picks up a revision someone else saved. */
export function useReloadAttachments(issueKey: string) {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ["attachments", issueKey.toUpperCase()] });
}
