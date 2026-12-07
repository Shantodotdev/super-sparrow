import type { ReactNode } from "react";
import { Download, LoaderCircle } from "lucide-react";

/** The bytes an edit would store, produced when the person saves rather than on every keystroke. */
export type Draft = { serialize: () => Promise<Uint8Array<ArrayBuffer>> | Uint8Array<ArrayBuffer> };

/**
 * What every format's body gets. An editable body reports its unsaved edit through `onDraft`,
 * and reports `null` when the content is back to what was stored.
 */
export type BodyProps = {
  content: ArrayBuffer;
  editing: boolean;
  onDraft: (draft: Draft | null) => void;
};

export const buttonClass =
  "inline-flex items-center gap-1.5 rounded-md border border-[#303641] bg-[#14171c] px-2.5 py-1.5 text-[13px] font-[550] text-[#d7dfeb] hover:bg-[#20242b] disabled:cursor-not-allowed disabled:opacity-50";

export const primaryButtonClass =
  "inline-flex items-center gap-1.5 rounded-md border border-[#426fff] bg-[#426fff] px-2.5 py-1.5 text-[13px] font-[550] text-white hover:bg-[#5580ff] disabled:cursor-not-allowed disabled:opacity-50";

export const iconButtonClass =
  "grid place-items-center rounded-md border-0 bg-transparent p-1.5 text-[#9ba9bc] hover:bg-[#1b2027] hover:text-[#d7dfeb] disabled:cursor-not-allowed disabled:opacity-40";

/** A centered status line for loading, errors, and files that cannot be shown. */
export function ViewerMessage({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="grid h-full min-h-40 place-content-center justify-items-center gap-3 p-6 text-center text-[14px] text-[#9ba9bc]">
      <p>{children}</p>
      {action}
    </div>
  );
}

/** The spinner shown while a file's bytes load. */
export function ViewerLoading({ label }: { label: string }) {
  return (
    <ViewerMessage>
      <span className="inline-flex items-center gap-2">
        <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
        {label}
      </span>
    </ViewerMessage>
  );
}

/** A link that downloads the attachment. */
export function DownloadLink({
  url,
  filename,
  className = buttonClass,
}: {
  url: string;
  filename: string;
  className?: string;
}) {
  return (
    <a href={url} download={filename} className={className}>
      <Download size={14} aria-hidden="true" />
      Download
    </a>
  );
}
