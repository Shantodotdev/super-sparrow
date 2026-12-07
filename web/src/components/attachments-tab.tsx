import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { issueAttachmentsQuery } from "../queries/attachments";
import { AttachmentsPanel } from "./attachments-panel";
import { AttachmentViewer } from "./file-viewer/attachment-viewer";

/**
 * The issue's Attachments tab: its files, or the one named in the URL opened in the app to read
 * and, for text, Markdown, spreadsheets, and Word documents, edit. `onOpen` changes the opened
 * file; `undefined` goes back to the list.
 */
export function AttachmentsTab({
  issueKey,
  fileId,
  onOpen,
}: {
  issueKey: string;
  fileId?: string;
  onOpen: (fileId: string | undefined) => void;
}) {
  const attachments = useQuery(issueAttachmentsQuery(issueKey));

  if (!fileId) {
    return (
      <AttachmentsPanel
        scope={{ issueKey }}
        className="mt-5 mb-6"
        variant="dropzone"
        onOpen={(attachment) => onOpen(attachment.id)}
      />
    );
  }

  const attachment = attachments.data?.find((item) => item.id === fileId);

  return (
    <div className="flex min-h-0 flex-1 flex-col pt-4 pb-6">
      <button
        type="button"
        className="mb-3 inline-flex items-center gap-1.5 self-start rounded-md border-0 bg-transparent px-1.5 py-1 text-[13px] text-[#9ba9bc] hover:bg-[#1b2027] hover:text-[#d7dfeb]"
        onClick={() => onOpen(undefined)}
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        All files
      </button>
      {attachments.isPending && (
        <p role="status" className="m-0 text-[13px] text-[#a2aec2]">
          Loading file…
        </p>
      )}
      {attachments.error && (
        <p role="alert" className="m-0 text-[13px] text-[#f2a9ae]">
          {attachments.error.message}
        </p>
      )}
      {attachments.data && !attachment && (
        <p className="m-0 text-[13px] text-[#a2aec2]">This file is no longer attached.</p>
      )}
      {attachment && (
        <div className="flex min-h-0 flex-1 flex-col">
          <AttachmentViewer key={attachment.id} attachment={attachment} issueKey={issueKey} />
        </div>
      )}
    </div>
  );
}
