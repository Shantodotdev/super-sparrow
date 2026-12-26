import { lazy, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { formatBytes } from "../../lib/attachments";
import { ApiError } from "../../lib/api";
import {
  fileFormat,
  isEditable,
  maxEditableBytes,
  needsContent,
  type FileFormat,
} from "../../lib/file-formats";
import type { Attachment } from "../../lib/types";
import {
  attachmentContentQuery,
  useReloadAttachments,
  useSaveAttachmentContent,
} from "../../queries/attachment-content";
import { MarkdownBody } from "./markdown-body";
import { MediaBody } from "./media-body";
import { TableBody } from "./table-body";
import { TextBody } from "./text-body";
import {
  buttonClass,
  DownloadLink,
  primaryButtonClass,
  ViewerLoading,
  ViewerMessage,
  type BodyProps,
  type Draft,
} from "./viewer-ui";

// The PDF and Word readers are large, so they load only when such a file is opened.
const PdfBody = lazy(() => import("./pdf-body").then((module) => ({ default: module.PdfBody })));
const DocxBody = lazy(() => import("./docx-body").then((module) => ({ default: module.DocxBody })));

const conflictMessage = "Someone saved a newer version. Reload it to see their changes.";

/** Shows the format-specific body for a file whose bytes are loaded. */
function ContentBody({ format, content, editing, onDraft }: BodyProps & { format: FileFormat }) {
  switch (format) {
    case "markdown":
      return <MarkdownBody content={content} editing={editing} onDraft={onDraft} />;
    case "text":
      return <TextBody content={content} editing={editing} onDraft={onDraft} />;
    case "csv":
    case "tsv":
      return <TableBody format={format} content={content} editing={editing} onDraft={onDraft} />;
    case "docx":
      return <DocxBody content={content} editing={editing} onDraft={onDraft} />;
    case "pdf":
      return <PdfBody content={content} />;
    default:
      return null;
  }
}

/**
 * The body of a file that needs its bytes: loads them (cached by revision), then shows them.
 * `session` changes when edits are discarded, which rebuilds the body from the stored bytes.
 */
function LoadedBody({
  attachment,
  format,
  editing,
  session,
  onDraft,
}: {
  attachment: Attachment;
  format: FileFormat;
  editing: boolean;
  session: number;
  onDraft: BodyProps["onDraft"];
}) {
  const content = useQuery(attachmentContentQuery(attachment));

  if (content.isPending) return <ViewerLoading label="Loading file" />;
  if (content.isError) {
    return (
      <ViewerMessage
        action={
          <div className="flex gap-2">
            <button type="button" className={buttonClass} onClick={() => void content.refetch()}>
              Try again
            </button>
            <DownloadLink url={attachment.url} filename={attachment.filename} />
          </div>
        }
      >
        {content.error instanceof ApiError && content.error.status === 413
          ? "Too large to preview."
          : `Could not load this file: ${content.error.message}`}
      </ViewerMessage>
    );
  }

  return (
    <ContentBody
      key={`${attachment.revision}-${session}`}
      format={format}
      content={content.data}
      editing={editing}
      onDraft={onDraft}
    />
  );
}

/**
 * A full-height viewer for an attachment: a header with the filename, size, Download, and, for
 * formats that can be edited, Edit, Save, and Cancel; and a body suited to the file's format.
 * Saving stores a new revision; if someone else saved first, the person is told and can reload.
 */
export function AttachmentViewer({
  attachment,
  issueKey,
}: {
  attachment: Attachment;
  issueKey: string;
}) {
  // An edit keeps the revision it started from, even when a newer one arrives while editing, so
  // saving it over someone else's change is refused instead of silently undoing that change.
  const [editBase, setEditBase] = useState<Attachment | null>(null);
  const editing = editBase !== null;
  const shown = editBase ?? attachment;

  const format = fileFormat(shown);
  const tooLarge = needsContent(format) && shown.byte_size > maxEditableBytes;
  const editable = isEditable(format) && !tooLarge;

  const [draft, setDraft] = useState<Draft | null>(null);
  const [session, setSession] = useState(0);

  const save = useSaveAttachmentContent(issueKey);
  const reload = useReloadAttachments(issueKey);

  const conflict = save.error instanceof ApiError && save.error.status === 409;

  /** Leaves edit mode and drops the unsaved edit, rebuilding the body from the stored file. */
  const stopEditing = () => {
    setEditBase(null);
    setDraft(null);
    setSession((current) => current + 1);
    save.reset();
  };

  const submit = async () => {
    if (!draft || !editBase) return;

    try {
      await save.mutateAsync({ attachment: editBase, serialize: draft.serialize });
      save.reset();
      setEditBase(null);
      setDraft(null);
    } catch {
      // The mutation holds the error, which the header shows.
    }
  };

  const body = (() => {
    if (format === "image" || format === "video" || format === "audio") {
      return <MediaBody attachment={shown} format={format} />;
    }
    if (format === "other") {
      return (
        <ViewerMessage
          action={<DownloadLink url={attachment.url} filename={attachment.filename} />}
        >
          This file type cannot be shown here.
        </ViewerMessage>
      );
    }
    if (tooLarge) {
      return (
        <ViewerMessage
          action={<DownloadLink url={attachment.url} filename={attachment.filename} />}
        >
          Too large to preview ({formatBytes(shown.byte_size)}).
        </ViewerMessage>
      );
    }
    return (
      <Suspense fallback={<ViewerLoading label="Loading viewer" />}>
        <LoadedBody
          attachment={shown}
          format={format}
          editing={editing}
          session={session}
          onDraft={setDraft}
        />
      </Suspense>
    );
  })();

  return (
    <section
      aria-label={attachment.filename}
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-[#222730] bg-[#0d0f12]"
    >
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[#222730] bg-[#12151a] px-3 py-2">
        <h2 className="min-w-0 truncate text-[14px] font-semibold text-[#d7dfeb]">
          {attachment.filename}
        </h2>
        <span className="shrink-0 text-[13px] text-[#9ba9bc]">{formatBytes(shown.byte_size)}</span>
        <div className="ml-auto flex items-center gap-2">
          {save.isError && (
            <span role="alert" className="text-[13px] text-[#ff8a96]">
              {conflict ? conflictMessage : save.error.message}
            </span>
          )}
          {conflict && (
            <button
              type="button"
              className={buttonClass}
              onClick={() => {
                stopEditing();
                void reload();
              }}
            >
              Reload
            </button>
          )}
          {editable && !editing && (
            <button type="button" className={buttonClass} onClick={() => setEditBase(attachment)}>
              <Pencil size={13} aria-hidden="true" />
              Edit
            </button>
          )}
          {editable && editing && (
            <>
              <button
                type="button"
                className={buttonClass}
                disabled={save.isPending}
                onClick={stopEditing}
              >
                Cancel
              </button>
              <button
                type="button"
                className={primaryButtonClass}
                disabled={!draft || save.isPending}
                onClick={() => void submit()}
              >
                {save.isPending ? "Saving" : "Save"}
              </button>
            </>
          )}
          <DownloadLink url={attachment.url} filename={attachment.filename} />
        </div>
      </header>
      <div inert={save.isPending} className="min-h-0 flex-1 overflow-auto">
        {body}
      </div>
    </section>
  );
}
