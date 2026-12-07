import type { Attachment } from "../../lib/types";

/** An image, video, or audio file, played by the browser straight from the attachment's address. */
export function MediaBody({
  attachment,
  format,
}: {
  attachment: Attachment;
  format: "image" | "video" | "audio";
}) {
  if (format === "image") {
    return (
      <div className="grid min-h-full place-items-center p-4">
        <img
          src={attachment.url}
          alt={attachment.filename}
          className="max-h-full max-w-full rounded-md object-contain"
        />
      </div>
    );
  }

  if (format === "video") {
    return (
      <div className="grid min-h-full place-items-center p-4">
        <video
          src={attachment.url}
          controls
          preload="metadata"
          className="max-h-full max-w-full rounded-md"
        />
      </div>
    );
  }

  return (
    <div className="grid min-h-full place-items-center p-4">
      <audio src={attachment.url} controls preload="metadata" className="w-full max-w-xl" />
    </div>
  );
}
