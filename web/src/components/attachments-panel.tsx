import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Play, Trash2, Upload } from "lucide-react";
import { useFileDrop } from "../hooks/use-file-drop";
import { attachmentKind, formatBytes } from "../lib/attachments";
import { fileFormat } from "../lib/file-formats";
import { formatRelative } from "../lib/format";
import type { Attachment } from "../lib/types";
import {
  attachmentsQuery,
  useAttachmentUploads,
  type AttachmentScope,
  useDeleteAttachment,
  type UploadJob,
} from "../queries/attachments";
import { meQuery, useActor } from "../queries/project";
import { AttachmentButtons, UploadList } from "./attachment-queue";
import { fileExtension, FileTypeIcon, fileTypeStyle } from "./file-type-icon";
import { Modal } from "./modal";

const iconButton =
  "grid place-items-center rounded-md border-0 bg-transparent p-1.5 text-[#9ba9bc] hover:bg-[#1b2027] hover:text-[#d7dfeb]";

/**
 * The files of an issue, a subissue, or a finding. Files are added with the button, or by
 * dropping them on the panel, and upload straight away. With `onOpen`, choosing a file opens it
 * there instead of previewing images in a dialog and downloading everything else. The `dropzone`
 * variant, for a page of its own, leads with a large dashed area to drop files on.
 */
export function AttachmentsPanel({
  scope,
  className = "mt-6 max-w-[850px]",
  onOpen,
  variant = "panel",
}: {
  scope: AttachmentScope;
  className?: string;
  onOpen?: (attachment: Attachment) => void;
  variant?: "panel" | "dropzone";
}) {
  const attachments = useQuery(attachmentsQuery(scope));
  const me = useQuery(meQuery);
  const uploads = useAttachmentUploads();
  const deleteAttachment = useDeleteAttachment(scope);
  const actor = useActor();
  const [problems, setProblems] = useState<string[]>([]);
  const [preview, setPreview] = useState<Attachment | null>(null);
  const [deleting, setDeleting] = useState<Attachment | null>(null);
  const keptDeleting = useRef<Attachment | null>(null);
  keptDeleting.current = deleting ?? keptDeleting.current;

  const upload = async (jobs: UploadJob[]) => {
    const failed = await uploads.start(scope, jobs);
    for (const job of jobs) {
      if (!failed.some((item) => item.id === job.id)) uploads.remove(job.id);
    }
  };

  const addFiles = (files: File[]) => {
    if (files.length === 0) return;
    const { added, rejected } = uploads.add(files);
    setProblems(rejected);
    void upload(added);
  };

  const { dragging, handlers } = useFileDrop(addFiles, false, (message) => setProblems([message]));
  const canDelete = me.data?.kind === "human";
  const items = attachments.data ?? [];

  const buttons = (
    <AttachmentButtons onFiles={addFiles} onError={(message) => setProblems([message])} />
  );
  const dropzone = variant === "dropzone";

  return (
    <section
      aria-label="Attachments"
      tabIndex={0}
      className={
        dropzone
          ? `${className} outline-none`
          : `${className} rounded-xl border bg-[#0d0f12] p-3 outline-none focus-visible:border-[#3a4a78] ${dragging ? "border-[#426fff] bg-[#10141c]" : "border-[#222730]"}`
      }
      {...handlers}
    >
      {dropzone ? (
        <div
          className={`flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${dragging ? "border-[#426fff] bg-[#10141c]" : "border-[#2c323d] bg-[#0d0f12]"}`}
        >
          <span
            className={`grid size-12 place-items-center rounded-full ${dragging ? "bg-[#1a2540] text-[#8fa9ff]" : "bg-[#171b21] text-[#9ba9bc]"}`}
          >
            <Upload aria-hidden="true" className="size-5" />
          </span>
          <div>
            <p className="m-0 text-[14px] font-medium text-[#d7dfeb]">
              {dragging ? "Release to upload" : "Drop files here to attach them"}
            </p>
            <p className="m-0 mt-1 text-[12px] text-[#9ba9bc]">
              Or add them from your computer, or take a screenshot.
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">{buttons}</div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="m-0 mr-auto text-[13px] font-semibold text-[#d7dfeb]">
            Attachments
            {items.length > 0 && (
              <span className="ml-2 font-normal text-[#9ba9bc]">{items.length}</span>
            )}
          </h2>
          {buttons}
        </div>
      )}

      {problems.length > 0 && (
        <div role="alert" className="mt-2 text-[12px] text-[#f2a9ae]">
          {problems.map((problem) => (
            <p key={problem} className="m-0">
              {problem}
            </p>
          ))}
        </div>
      )}
      {attachments.error && (
        <p role="alert" className="m-0 mt-2 text-[12px] text-[#f2a9ae]">
          {attachments.error.message}
        </p>
      )}

      <div className={`flex flex-col gap-2 ${items.length || uploads.jobs.length ? "mt-3" : ""}`}>
        <UploadList
          jobs={uploads.jobs}
          onRemove={(job) => uploads.remove(job.id)}
          onRetry={(job) => void upload([job])}
        />
        {dropzone
          ? items.length > 0 && (
              <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4 p-0">
                {items.map((attachment) => (
                  <li key={attachment.id} className="min-w-0">
                    <AttachmentCard
                      attachment={attachment}
                      uploader={actor(attachment.created_by_actor_id)?.display_name ?? "Unknown"}
                      canDelete={canDelete}
                      onOpen={() => (onOpen ? onOpen(attachment) : setPreview(attachment))}
                      onDelete={() => setDeleting(attachment)}
                    />
                  </li>
                ))}
              </ul>
            )
          : items.map((attachment) => (
              <AttachmentRow
                key={attachment.id}
                attachment={attachment}
                uploader={actor(attachment.created_by_actor_id)?.display_name ?? "Unknown"}
                canDelete={canDelete}
                onPreview={() => (onOpen ? onOpen(attachment) : setPreview(attachment))}
                opensInApp={!!onOpen}
                onDelete={() => setDeleting(attachment)}
              />
            ))}
      </div>

      <Modal
        open={preview !== null}
        onClose={() => setPreview(null)}
        className="max-w-[min(94vw,1200px)] rounded-xl border border-[#303641] bg-[#0d0f12] p-2 shadow-[0_20px_70px_#000a]"
        overlayClassName="items-center pt-0"
        label={preview ? `Preview of ${preview.filename}` : "Preview"}
      >
        {preview && (
          <img
            src={preview.url}
            alt={preview.filename}
            className="block max-h-[85dvh] max-w-full rounded-lg object-contain"
          />
        )}
      </Modal>

      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        className="w-[min(100%,460px)] rounded-[10px] border border-[#303641] bg-[#12151a] p-[24px] shadow-[0_20px_70px_#000a] [&_h2]:mb-[12px] [&_p]:mb-[16px]"
        label="Delete attachment"
      >
        <h2>Delete “{keptDeleting.current?.filename}”?</h2>
        <p className="muted text-[#a2aec2]">The file is removed for everyone.</p>
        <div className="mt-[22px] flex justify-end gap-[8px]">
          <button
            autoFocus
            type="button"
            className="rounded-full border border-[#303641] bg-[#14171c] px-[15px] py-[10px] font-[550] hover:bg-[#20242b]"
            onClick={() => setDeleting(null)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="rounded-full border border-[#a33a48] bg-[#7d1f2c] px-[15px] py-[10px] font-[550] text-white hover:bg-[#962636]"
            onClick={() => {
              if (deleting) deleteAttachment.mutate(deleting);
              setDeleting(null);
            }}
          >
            Delete
          </button>
        </div>
      </Modal>
    </section>
  );
}

type AttachmentRowProps = {
  attachment: Attachment;
  uploader: string;
  canDelete: boolean;
  onPreview: () => void;
  opensInApp: boolean;
  onDelete: () => void;
};

function AttachmentRow({
  attachment,
  uploader,
  canDelete,
  onPreview,
  opensInApp,
  onDelete,
}: AttachmentRowProps) {
  const kind = attachmentKind(attachment.content_type);

  return (
    <article className="rounded-lg border border-[#222730] bg-[#12151a] p-2">
      <div className="flex items-center gap-3">
        {kind === "image" ? (
          <button
            type="button"
            aria-label={`Preview ${attachment.filename}`}
            className="size-12 shrink-0 overflow-hidden rounded-md border border-[#222730] bg-[#0d0f12] p-0"
            onClick={onPreview}
          >
            <img src={attachment.url} alt="" loading="lazy" className="size-full object-cover" />
          </button>
        ) : opensInApp ? (
          <button
            type="button"
            aria-label={`Open ${attachment.filename}`}
            className="grid size-12 shrink-0 place-items-center rounded-md border border-[#222730] bg-[#0d0f12] p-0 text-[#9ba9bc] hover:text-[#d7dfeb]"
            onClick={onPreview}
          >
            <FileTypeIcon filename={attachment.filename} contentType={attachment.content_type} />
          </button>
        ) : (
          <a
            href={attachment.url}
            download={attachment.filename}
            aria-label={`Download ${attachment.filename}`}
            className="grid size-12 shrink-0 place-items-center rounded-md border border-[#222730] bg-[#0d0f12] text-[#9ba9bc] hover:text-[#d7dfeb]"
          >
            <FileTypeIcon filename={attachment.filename} contentType={attachment.content_type} />
          </a>
        )}
        <div className="min-w-0 flex-1">
          {opensInApp ? (
            <button
              type="button"
              className="block max-w-full truncate border-0 bg-transparent p-0 text-left text-[13px] text-[#d7dfeb] hover:text-white hover:underline"
              title={attachment.filename}
              onClick={onPreview}
            >
              {attachment.filename}
            </button>
          ) : (
            <p className="m-0 truncate text-[13px] text-[#d7dfeb]" title={attachment.filename}>
              {attachment.filename}
            </p>
          )}
          <p className="m-0 mt-0.5 truncate text-[12px] text-[#9ba9bc]">
            {formatBytes(attachment.byte_size)} · {uploader} ·{" "}
            {formatRelative(attachment.created_at)}
          </p>
        </div>
        <a
          href={attachment.url}
          download={attachment.filename}
          aria-label={`Download ${attachment.filename}`}
          title="Download"
          className={iconButton}
        >
          <Download aria-hidden="true" className="size-4" />
        </a>
        {canDelete && (
          <button
            type="button"
            aria-label={`Delete ${attachment.filename}`}
            title="Delete"
            className={`${iconButton} hover:text-[#f2a9ae]!`}
            onClick={onDelete}
          >
            <Trash2 aria-hidden="true" className="size-4" />
          </button>
        )}
      </div>
      {kind === "video" && !opensInApp && (
        <video
          controls
          preload="metadata"
          src={attachment.url}
          className="mt-2 max-h-[340px] w-full max-w-160 rounded-md bg-black"
        />
      )}
    </article>
  );
}

type AttachmentCardProps = {
  attachment: Attachment;
  uploader: string;
  canDelete: boolean;
  onOpen: () => void;
  onDelete: () => void;
};

/**
 * A large tile for one file: the picture, a video's first frame, or the colored icon of its
 * type, above its name. The whole tile opens the file.
 */
function AttachmentCard({
  attachment,
  uploader,
  canDelete,
  onOpen,
  onDelete,
}: AttachmentCardProps) {
  const format = fileFormat(attachment);
  const style = fileTypeStyle(attachment.filename, attachment.content_type);
  const extension = fileExtension(attachment.filename).toUpperCase() || style.label;

  return (
    <article className="group relative flex h-full flex-col overflow-hidden rounded-2xl border border-[#20252e] bg-[#111419] shadow-[0_1px_0_#ffffff08_inset] transition duration-150 hover:-translate-y-0.5 hover:border-[#343c4a] hover:bg-[#14181e] hover:shadow-[0_10px_30px_#0008] has-[>button:focus-visible]:border-[#426fff]">
      <button
        type="button"
        aria-label={`Open ${attachment.filename}`}
        className="absolute inset-0 z-0 cursor-pointer rounded-2xl border-0 bg-transparent p-0 outline-none"
        onClick={onOpen}
      />

      <div
        className={`pointer-events-none relative m-1.5 mb-0 h-40 overflow-hidden rounded-xl ${format === "image" || format === "video" ? "bg-[#0b0d10]" : style.tint}`}
      >
        {format === "image" ? (
          <img
            src={attachment.url}
            alt=""
            loading="lazy"
            className="absolute inset-0 size-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
        ) : format === "video" ? (
          <>
            <video
              src={`${attachment.url}#t=0.5`}
              muted
              playsInline
              preload="metadata"
              className="absolute inset-0 size-full object-cover"
            />
            <span className="absolute inset-0 grid place-items-center bg-[#0000002e]">
              <span className="grid size-11 place-items-center rounded-full bg-[#0d0f12cc] text-white shadow-lg ring-1 ring-[#ffffff26] transition-transform group-hover:scale-110">
                <Play aria-hidden="true" className="ml-0.5 size-5 fill-current" />
              </span>
            </span>
          </>
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5">
            <span className="grid size-16 place-items-center rounded-2xl bg-[#0d0f12b3] shadow-[0_6px_20px_#0006] ring-1 ring-[#ffffff0f] transition-transform duration-200 group-hover:scale-105">
              <style.Icon aria-hidden="true" strokeWidth={1.6} className={`size-8 ${style.text}`} />
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold tracking-[0.06em] ${style.badge}`}
            >
              {extension}
            </span>
          </div>
        )}
      </div>

      <div className="pointer-events-none flex min-w-0 items-start gap-2.5 px-3.5 pt-3 pb-3.5">
        <FileTypeIcon
          filename={attachment.filename}
          contentType={attachment.content_type}
          className="mt-0.5 size-4 shrink-0"
        />
        <div className="min-w-0 flex-1">
          <p
            className="m-0 truncate text-[13.5px] font-medium text-[#e6ebf2]"
            title={attachment.filename}
          >
            {attachment.filename}
          </p>
          <p className="m-0 mt-1 truncate text-[12px] text-[#8a96a8]">
            {formatBytes(attachment.byte_size)} · {uploader} ·{" "}
            {formatRelative(attachment.created_at)}
          </p>
        </div>
      </div>

      <div className="absolute top-3 right-3 z-10 flex gap-0.5 rounded-lg bg-[#0d0f12e6] p-0.5 opacity-0 shadow-lg ring-1 ring-[#ffffff14] transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <a
          href={attachment.url}
          download={attachment.filename}
          aria-label={`Download ${attachment.filename}`}
          title="Download"
          className={iconButton}
        >
          <Download aria-hidden="true" className="size-4" />
        </a>
        {canDelete && (
          <button
            type="button"
            aria-label={`Delete ${attachment.filename}`}
            title="Delete"
            className={`${iconButton} hover:text-[#f2a9ae]!`}
            onClick={onDelete}
          >
            <Trash2 aria-hidden="true" className="size-4" />
          </button>
        )}
      </div>
    </article>
  );
}
