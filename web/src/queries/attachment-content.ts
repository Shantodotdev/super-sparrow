import {
  mutationOptions,
  queryOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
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

/** The original revision and the draft to serialize while the save is pending. */
type SaveContentInput = {
  attachment: Pick<Attachment, "id" | "revision">;
  serialize: () => Promise<Uint8Array<ArrayBuffer>> | Uint8Array<ArrayBuffer>;
};

/**
 * Saves new bytes for an attachment against the revision the editor started from. The server
 * answers 409 when someone saved first. On success the issue's attachment list and the content
 * cache move to the new revision.
 */
export function saveAttachmentOptions(client: QueryClient, issueKey: string) {
  return mutationOptions({
    gcTime: 0,
    mutationFn: async ({ attachment, serialize }: SaveContentInput) => {
      const body = await serialize();
      const path = `${contentPath(attachment)}?revision=${attachment.revision}`;
      const response = await fetch(path, {
        method: "PUT",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/octet-stream" },
        body,
      });
      const text = await response.text().catch(() => "");
      if (!response.ok) throw apiErrorFromText(response.status, text, `PUT ${path}`);
      return { saved: (JSON.parse(text) as { attachment: Attachment }).attachment, body };
    },
    onSuccess: ({ saved, body }) => {
      const key = attachmentsQuery({ issueKey }).queryKey;
      client.setQueryData<Attachment[]>(key, (current) =>
        current?.map((item) => (item.id === saved.id ? saved : item)),
      );
      client.setQueryData(attachmentContentQuery(saved).queryKey, body.slice().buffer);
      void client.invalidateQueries({ queryKey: ["attachments", issueKey.toUpperCase()] });
    },
  });
}

export function useSaveAttachmentContent(issueKey: string) {
  return useMutation(saveAttachmentOptions(useQueryClient(), issueKey));
}

/** Returns a function that refreshes an issue's attachments, so a viewer picks up a revision someone else saved. */
export function useReloadAttachments(issueKey: string) {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ["attachments", issueKey.toUpperCase()] });
}
