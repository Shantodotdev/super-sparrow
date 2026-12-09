import { useEffect, useRef, useState } from "react";
import { matchesChord } from "../../lib/shortcuts";
import { useKeyboardShortcuts } from "../keyboard-shortcuts-provider";

import { ButtonContent } from "./button-content";
export const buttonClass =
  "inline-flex items-center gap-1.5 rounded-[10px] border border-[#303641] bg-[#171a20] px-3.5 py-1.5 text-[14px] font-[550] text-[#d7dfeb] hover:bg-[#20252d] disabled:cursor-not-allowed disabled:opacity-50";
export const primaryButtonClass =
  "inline-flex items-center gap-1.5 rounded-[10px] border border-[#2f6f4f] bg-[#1d4a35] px-3.5 py-1.5 text-[14px] font-[550] text-white hover:bg-[#245a41] disabled:cursor-not-allowed disabled:opacity-50";

/**
 * A plain Markdown text box with Cancel and a submit button, used for new comments, replies, and
 * edits. `Mod+Enter` submits and Escape cancels. The text is kept in `value` by the caller so
 * drafts survive switching files.
 */
export function CommentBox({
  value,
  onChange,
  onSubmit,
  onCancel,
  submitLabel,
  placeholder,
  pending,
  disabledReason,
  extra,
  autoFocus = true,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  submitLabel: string;
  placeholder: string;
  pending: boolean;
  /** Why posting is unavailable, shown instead of letting the person submit. */
  disabledReason: string | null;
  /** Buttons shown before Cancel, such as "Suggest change". */
  extra?: React.ReactNode;
  autoFocus?: boolean;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const { bindings } = useKeyboardShortcuts();
  const [focused, setFocused] = useState(false);
  const empty = value.trim().length === 0;
  const blocked = pending || empty || disabledReason !== null;

  useEffect(() => {
    if (autoFocus) field.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 420)}px`;
  }, [value]);

  return (
    <div
      className={`rounded-xl border bg-[#0d0f12] ${focused ? "border-[#3a4a78]" : "border-[#2a2f39]"}`}
    >
      <textarea
        ref={field}
        value={value}
        rows={3}
        placeholder={placeholder}
        aria-label={placeholder}
        disabled={pending}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (matchesChord(event.nativeEvent, bindings.submit)) {
            event.preventDefault();
            if (!blocked) onSubmit();
            return;
          }
          if (event.key === "Escape" && onCancel) {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
        className="block max-h-120 min-h-[72px] w-full resize-none border-0 bg-transparent px-3 py-2.5 font-[inherit] text-[14px] leading-[1.55] text-[#e3e9f2] outline-none placeholder:text-[#8e9bae]"
      />
      <div className="flex flex-wrap items-center gap-2 border-t border-[#20242b] px-2.5 py-2 [&_button]:rounded-full [&_button]:px-2.5 [&_button]:py-[5px] [&_button]:text-[13px] [&_button]:font-medium">
        <span className="mr-auto text-[13px] text-[#a7b3c5]">
          {disabledReason ?? "Markdown supported"}
        </span>
        {extra}
        {onCancel && (
          <button type="button" className={buttonClass} onClick={onCancel} disabled={pending}>
            Cancel
          </button>
        )}
        <button type="button" className={primaryButtonClass} disabled={blocked} onClick={onSubmit}>
          <ButtonContent pending={pending}>{submitLabel}</ButtonContent>
        </button>
      </div>
    </div>
  );
}
