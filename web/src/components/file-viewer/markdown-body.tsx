import { useDeferredValue, useMemo, useState } from "react";
import { MarkdownView } from "../markdown-view";
import { decodeText, encodeText } from "../../lib/file-formats";
import { insertTab } from "./text-body";
import type { BodyProps } from "./viewer-ui";

/**
 * A Markdown file. Editing is the source text beside a live preview, so the stored text is
 * exactly what the person typed and is never rewritten by a rich-text editor.
 */
export function MarkdownBody({ content, editing, onDraft }: BodyProps) {
  const original = useMemo(() => decodeText(content), [content]);
  const [text, setText] = useState(original.text);
  const preview = useDeferredValue(text);

  if (!editing) {
    return <MarkdownView markdown={original.text} className="mx-auto max-w-[820px] p-6" />;
  }

  return (
    <div className="grid h-full min-h-64 grid-cols-1 md:grid-cols-2">
      <textarea
        aria-label="Markdown source"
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
        className="block h-full min-h-64 w-full resize-none border-0 border-b border-[#222730] bg-transparent p-4 font-mono text-[13px] leading-[1.6] text-[#d7dfeb] outline-none md:border-r md:border-b-0"
      />
      <div className="min-h-0 overflow-auto p-4">
        <MarkdownView markdown={preview} />
      </div>
    </div>
  );
}
