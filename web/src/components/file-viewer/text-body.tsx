import { useMemo, useState, type KeyboardEvent } from "react";
import { decodeText, encodeText } from "../../lib/file-formats";
import type { BodyProps } from "./viewer-ui";

/** Inserts a tab at the cursor instead of moving focus, so code and logs can be indented. */
export function insertTab(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (event.key !== "Tab" || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey)
    return;
  event.preventDefault();

  const field = event.currentTarget;
  field.setRangeText("\t", field.selectionStart, field.selectionEnd, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/** A plain-text file: line numbers and monospace to read, a monospace textarea to edit. */
export function TextBody({ content, editing, onDraft }: BodyProps) {
  const original = useMemo(() => decodeText(content), [content]);
  const [text, setText] = useState(original.text);

  const lineCount = useMemo(() => original.text.split("\n").length, [original.text]);
  const numbers = useMemo(
    () => Array.from({ length: lineCount }, (_, index) => index + 1).join("\n"),
    [lineCount],
  );

  if (editing) {
    return (
      <textarea
        aria-label="File contents"
        value={text}
        spellCheck={false}
        onKeyDown={insertTab}
        onChange={(event) => {
          setText(event.target.value);
          onDraft(
            event.target.value === original.text
              ? null
              : { serialize: () => encodeText(event.target.value, original.bom) },
          );
        }}
        className="block h-full min-h-64 w-full resize-none border-0 bg-transparent p-4 font-mono text-[13px] leading-[1.6] text-[#d7dfeb] outline-none"
      />
    );
  }

  return (
    <div className="flex min-h-full font-mono text-[13px] leading-[1.6]">
      <pre
        aria-hidden="true"
        className="sticky left-0 border-r border-[#222730] bg-[#0d0f12] px-3 py-4 text-right text-[#5f6c80] select-none"
      >
        {numbers}
      </pre>
      <pre className="flex-1 px-4 py-4 whitespace-pre text-[#d7dfeb]">{original.text}</pre>
    </div>
  );
}
