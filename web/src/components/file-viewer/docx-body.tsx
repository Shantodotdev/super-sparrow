import { useEffect, useState, type ReactNode } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import Image from "@tiptap/extension-image";
import {
  Bold,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Redo2,
  Strikethrough,
  Table as TableIcon,
  Underline as UnderlineIcon,
  Undo2,
} from "lucide-react";
import { docxToHtml } from "./docx-html";
import { docxFromJson } from "./docx-export";
import {
  buttonClass,
  iconButtonClass,
  ViewerLoading,
  ViewerMessage,
  type BodyProps,
} from "./viewer-ui";

const extensions = [
  StarterKit.configure({
    link: {
      openOnClick: false,
      HTMLAttributes: { rel: "noopener noreferrer nofollow", target: "_blank" },
    },
  }),
  TableKit,
  Image.configure({ allowBase64: true }),
];

/** One toolbar button that reflects whether its format is active at the cursor. */
function ToolButton({
  label,
  active = false,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`${iconButtonClass} ${active ? "bg-[#1b2027] text-[#d7dfeb]" : ""}`}
    >
      {children}
    </button>
  );
}

/** Whether a link address is one the document may carry. */
function safeLink(address: string): boolean {
  return /^(?:https?:\/\/|mailto:)/i.test(address);
}

/** The formatting toolbar shown while a Word document is being edited. */
function Toolbar({ editor }: { editor: Editor }) {
  const [linking, setLinking] = useState(false);
  const [address, setAddress] = useState("");

  const heading = editor.isActive("heading") ? String(editor.getAttributes("heading").level) : "0";

  const applyLink = () => {
    const value = address.trim();
    const chain = editor.chain().focus().extendMarkRange("link");

    if (value === "") chain.unsetLink().run();
    else if (safeLink(value)) chain.setLink({ href: value }).run();
    else return;

    setLinking(false);
  };

  return (
    <div className="flex flex-wrap items-center gap-0.5 border-b border-[#222730] px-2 py-1.5">
      <select
        aria-label="Paragraph style"
        value={heading}
        onChange={(event) => {
          const level = Number(event.target.value);
          if (level === 0) editor.chain().focus().setParagraph().run();
          else
            editor
              .chain()
              .focus()
              .setHeading({ level: level as 1 | 2 | 3 | 4 | 5 | 6 })
              .run();
        }}
        className="mr-1 rounded-md border border-[#303641] bg-[#14171c] px-1.5 py-1 text-[13px] text-[#d7dfeb]"
      >
        <option value="0">Paragraph</option>
        {[1, 2, 3, 4, 5, 6].map((level) => (
          <option key={level} value={level}>
            Heading {level}
          </option>
        ))}
      </select>
      <ToolButton
        label="Bold"
        active={editor.isActive("bold")}
        onClick={() => editor.chain().focus().toggleBold().run()}
      >
        <Bold size={15} aria-hidden="true" />
      </ToolButton>
      <ToolButton
        label="Italic"
        active={editor.isActive("italic")}
        onClick={() => editor.chain().focus().toggleItalic().run()}
      >
        <Italic size={15} aria-hidden="true" />
      </ToolButton>
      <ToolButton
        label="Underline"
        active={editor.isActive("underline")}
        onClick={() => editor.chain().focus().toggleUnderline().run()}
      >
        <UnderlineIcon size={15} aria-hidden="true" />
      </ToolButton>
      <ToolButton
        label="Strikethrough"
        active={editor.isActive("strike")}
        onClick={() => editor.chain().focus().toggleStrike().run()}
      >
        <Strikethrough size={15} aria-hidden="true" />
      </ToolButton>
      <ToolButton
        label="Bulleted list"
        active={editor.isActive("bulletList")}
        onClick={() => editor.chain().focus().toggleBulletList().run()}
      >
        <List size={15} aria-hidden="true" />
      </ToolButton>
      <ToolButton
        label="Numbered list"
        active={editor.isActive("orderedList")}
        onClick={() => editor.chain().focus().toggleOrderedList().run()}
      >
        <ListOrdered size={15} aria-hidden="true" />
      </ToolButton>
      <ToolButton
        label="Link"
        active={editor.isActive("link") || linking}
        onClick={() => {
          setAddress(String(editor.getAttributes("link").href ?? ""));
          setLinking((open) => !open);
        }}
      >
        <LinkIcon size={15} aria-hidden="true" />
      </ToolButton>
      <ToolButton
        label="Insert table"
        onClick={() =>
          editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
        }
      >
        <TableIcon size={15} aria-hidden="true" />
      </ToolButton>
      <ToolButton
        label="Undo"
        disabled={!editor.can().undo()}
        onClick={() => editor.chain().focus().undo().run()}
      >
        <Undo2 size={15} aria-hidden="true" />
      </ToolButton>
      <ToolButton
        label="Redo"
        disabled={!editor.can().redo()}
        onClick={() => editor.chain().focus().redo().run()}
      >
        <Redo2 size={15} aria-hidden="true" />
      </ToolButton>
      {linking && (
        <form
          className="ml-2 flex items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            applyLink();
          }}
        >
          <input
            aria-label="Link address"
            placeholder="https://"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            className="w-56 rounded-md border border-[#303641] bg-[#0d0f12] px-2 py-1 text-[13px] text-[#d7dfeb] outline-none focus:border-[#426fff]"
          />
          <button type="submit" className={buttonClass}>
            Apply
          </button>
        </form>
      )}
    </div>
  );
}

/** The editor itself, created once the document's HTML is ready. */
function DocxEditor({
  html,
  editing,
  onDraft,
}: {
  html: string;
  editing: boolean;
  onDraft: BodyProps["onDraft"];
}) {
  const editor = useEditor({
    injectCSS: false,
    extensions,
    content: html,
    editable: editing,
    // Re-renders the toolbar as the selection and history change.
    shouldRerenderOnTransaction: true,
    editorProps: {
      attributes: { "aria-label": "Document", role: "textbox", "aria-multiline": "true" },
    },
  });

  const [baseline, setBaseline] = useState("");

  useEffect(() => {
    if (!editor) return;
    // The editor normalizes the HTML it loads, so the unchanged state is whatever it settled on.
    setBaseline(editor.getHTML());
  }, [editor]);

  useEffect(() => {
    editor?.setEditable(editing);
  }, [editor, editing]);

  useEffect(() => {
    if (!editor || baseline === "") return;

    const report = () =>
      onDraft(
        editor.getHTML() === baseline ? null : { serialize: () => docxFromJson(editor.getJSON()) },
      );
    editor.on("update", report);

    return () => {
      editor.off("update", report);
    };
  }, [editor, baseline, onDraft]);

  if (!editor) return <ViewerLoading label="Loading document" />;

  return (
    <div className="flex min-h-full flex-col">
      {editing && (
        <>
          <Toolbar editor={editor} />
          <p className="border-b border-[#222730] px-4 py-1.5 text-[12px] text-[#9ba9bc]">
            Saving rewrites the document; complex formatting may be simplified.
          </p>
        </>
      )}
      <EditorContent
        editor={editor}
        className="issue-plan-editor mx-auto w-full max-w-[820px] flex-1 p-6"
      />
    </div>
  );
}

type Conversion =
  { status: "loading" } | { status: "ready"; html: string } | { status: "failed"; message: string };

/** A Word document: converted to sanitized HTML to read, edited with a rich-text editor, and saved as a new .docx. */
export function DocxBody({ content, editing, onDraft }: BodyProps) {
  const [conversion, setConversion] = useState<Conversion>({ status: "loading" });

  useEffect(() => {
    let canceled = false;

    docxToHtml(content).then(
      (html) => {
        if (!canceled) setConversion({ status: "ready", html });
      },
      (failure: unknown) => {
        if (!canceled) {
          setConversion({
            status: "failed",
            message:
              failure instanceof Error ? failure.message : "The file is not a valid document.",
          });
        }
      },
    );

    return () => {
      canceled = true;
    };
  }, [content]);

  if (conversion.status === "loading") return <ViewerLoading label="Converting document" />;
  if (conversion.status === "failed") {
    return <ViewerMessage>Could not read this document: {conversion.message}</ViewerMessage>;
  }

  return <DocxEditor html={conversion.html} editing={editing} onDraft={onDraft} />;
}
